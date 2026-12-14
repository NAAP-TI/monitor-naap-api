-- Migração 0021: análise de balanços do setor público com IA e rascunho de notas explicativas.
-- O contador envia os demonstrativos (BO, BF, BP, DVP, DFC) de um cliente da própria carteira; um worker da API
-- extrai os valores com a Claude, calcula indicadores e conferências no Python e redige as notas, que o contador
-- revisa e edita. Cada análise é particular do contador que a criou.
-- Os arquivos enviados ficam fora das cópias de segurança (podem ser grandes e são reenviáveis); o resultado entra.

CREATE TABLE naap_auth.balance_analysis (
    analysis_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    municipality_code text NOT NULL,
    cnpj text CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    client_name text NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 300),
    fiscal_year integer NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
    context text NOT NULL DEFAULT '' CHECK (char_length(context) <= 4000),
    status text NOT NULL DEFAULT 'rascunho'
        CHECK (status IN ('rascunho', 'na_fila', 'processando', 'concluida', 'falhou')),
    stage text CHECK (stage IN ('lendo', 'conferindo', 'redigindo')),
    attempts integer NOT NULL DEFAULT 0,
    error text CHECK (char_length(error) <= 500),
    summary text,
    extraction jsonb,
    indicators jsonb,
    checks jsonb,
    findings jsonb,
    notes jsonb,
    pending jsonb,
    notes_revision integer NOT NULL DEFAULT 0,
    model text,
    usage jsonb,
    feedback text CHECK (feedback IN ('util', 'ajustes', 'nao_util')),
    feedback_comment text CHECK (char_length(feedback_comment) <= 1000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    queued_at timestamptz,
    started_at timestamptz,
    finished_at timestamptz,
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, municipality_code)
        REFERENCES naap_portfolio.municipality (tenant_id, ibge_code) ON DELETE CASCADE
);
CREATE INDEX balance_analysis_owner ON naap_auth.balance_analysis (tenant_id, account_id, created_at DESC);
CREATE INDEX balance_analysis_queue ON naap_auth.balance_analysis (status, queued_at);

CREATE TABLE naap_auth.balance_file (
    file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    analysis_id uuid NOT NULL REFERENCES naap_auth.balance_analysis ON DELETE CASCADE,
    file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
    media_type text NOT NULL CHECK (media_type IN ('pdf', 'xlsx', 'csv')),
    statement text NOT NULL CHECK (statement IN ('completo', 'bo', 'bf', 'bp', 'dvp', 'dfc', 'outro')),
    size_bytes integer NOT NULL CHECK (size_bytes > 0),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    content bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (analysis_id, sha256)
);

INSERT INTO naap_auth.tool_setting (tool_key) VALUES ('analise-balancos') ON CONFLICT DO NOTHING;

-- Cópias de segurança: tudo de 0018, menos os arquivos enviados para análise.
CREATE OR REPLACE FUNCTION naap_auth.backup_tables()
    RETURNS regclass[] LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE
    pending regclass[];
    ordered regclass[] := '{}';
    ready regclass[];
BEGIN
    SELECT array_agg(c.oid::regclass ORDER BY c.oid::regclass::text) INTO pending
    FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('naap_portfolio', 'naap_auth') AND c.relkind = 'r'
      AND format('%I.%I', n.nspname, c.relname) <> ALL (ARRAY[
          'naap_portfolio.schema_migration', 'naap_auth.session', 'naap_auth.general_session',
          'naap_auth.alert_delivery', 'naap_auth.backup', 'naap_auth.backup_setting', 'naap_auth.balance_file']);
    WHILE cardinality(pending) > 0 LOOP
        SELECT array_agg(t ORDER BY t::text) INTO ready
        FROM unnest(pending) AS t
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_constraint AS k
            WHERE k.contype = 'f' AND k.conrelid = t AND k.confrelid <> t AND k.confrelid = ANY (pending)
        );
        IF ready IS NULL THEN
            RAISE EXCEPTION 'Circular dependency between backup tables';
        END IF;
        ordered := ordered || ready;
        pending := ARRAY(SELECT t FROM unnest(pending) AS t WHERE t <> ALL (ready));
    END LOOP;
    RETURN ordered;
END;
$function$;

-- ---------- Acesso do contador ----------

CREATE FUNCTION naap_auth.balance_actor(session_digest text)
    RETURNS naap_auth.credential LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT coalesce((SELECT enabled FROM naap_auth.tool_setting WHERE tool_key = 'analise-balancos'), false) THEN
        RAISE EXCEPTION 'Tool disabled' USING ERRCODE = '55P03';
    END IF;
    RETURN actor;
END;
$function$;

-- Análise do próprio contador, bloqueada para alteração.
CREATE FUNCTION naap_auth.balance_owned(actor naap_auth.credential, target uuid)
    RETURNS naap_auth.balance_analysis LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.balance_analysis;
BEGIN
    SELECT * INTO item FROM naap_auth.balance_analysis
    WHERE analysis_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Analysis not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.balance_audit(actor naap_auth.credential, item naap_auth.balance_analysis, act text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    -- resource 'municipality' (ibge:cnpj): o log de atividade mostra o nome do cliente.
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, act, 'municipality',
            item.municipality_code || CASE WHEN item.cnpj IS NULL THEN '' ELSE ':' || item.cnpj END, 'success');
$function$;

CREATE FUNCTION naap_auth.balance_json(item naap_auth.balance_analysis, full_detail boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.analysis_id, 'municipality', item.municipality_code, 'cnpj', item.cnpj,
        'client', item.client_name, 'year', item.fiscal_year, 'status', item.status, 'stage', item.stage,
        'error', item.error, 'created_at', item.created_at, 'updated_at', item.updated_at,
        'queued_at', item.queued_at, 'started_at', item.started_at, 'finished_at', item.finished_at,
        'feedback', item.feedback,
        'files', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id', f.file_id, 'name', f.file_name, 'type', f.media_type, 'statement', f.statement,
                    'size', f.size_bytes, 'created_at', f.created_at) ORDER BY f.created_at)
                FROM naap_auth.balance_file AS f WHERE f.analysis_id = item.analysis_id), '[]'::jsonb))
    || CASE WHEN full_detail THEN jsonb_build_object(
        'context', item.context, 'summary', item.summary, 'extraction', item.extraction,
        'indicators', item.indicators, 'checks', item.checks, 'findings', item.findings,
        'notes', item.notes, 'pending', item.pending, 'notes_revision', item.notes_revision,
        'model', item.model, 'feedback_comment', item.feedback_comment) ELSE '{}'::jsonb END;
$function$;

CREATE FUNCTION naap_auth.balance_list(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.balance_json(a, false) ORDER BY a.created_at DESC)
                     FROM naap_auth.balance_analysis AS a
                     WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.balance_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis;
BEGIN
    SELECT * INTO item FROM naap_auth.balance_analysis
    WHERE analysis_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Analysis not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN naap_auth.balance_json(item, true);
END;
$function$;

CREATE FUNCTION naap_auth.balance_create(session_digest text, p_municipality text, p_cnpj text,
                                        p_year integer, p_context text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    name text;
    item naap_auth.balance_analysis;
BEGIN
    PERFORM 1 FROM naap_portfolio.assignment AS a
    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id
      AND a.municipality_code = p_municipality AND a.revoked_at IS NULL
      AND (a.cnpj IS NULL OR a.cnpj = p_cnpj);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Portfolio item outside scope' USING ERRCODE = 'P0002';
    END IF;
    IF p_cnpj IS NULL THEN
        SELECT m.name INTO name FROM naap_portfolio.municipality AS m
        WHERE m.tenant_id = actor.tenant_id AND m.ibge_code = p_municipality;
    ELSE
        SELECT o.name || ' · ' || m.name INTO name
        FROM naap_portfolio.organization AS o
        JOIN naap_portfolio.municipality AS m ON m.tenant_id = o.tenant_id AND m.ibge_code = o.municipality_code
        WHERE o.tenant_id = actor.tenant_id AND o.municipality_code = p_municipality AND o.cnpj = p_cnpj;
    END IF;
    IF name IS NULL THEN
        RAISE EXCEPTION 'Portfolio item outside scope' USING ERRCODE = 'P0002';
    END IF;
    IF (SELECT count(*) FROM naap_auth.balance_analysis
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND status = 'rascunho') >= 10 THEN
        RAISE EXCEPTION 'Too many drafts' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.balance_analysis (tenant_id, account_id, municipality_code, cnpj, client_name,
                                            fiscal_year, context)
    VALUES (actor.tenant_id, actor.account_id, p_municipality, p_cnpj, left(name, 300), p_year,
            coalesce(p_context, ''))
    RETURNING * INTO item;
    PERFORM naap_auth.balance_audit(actor, item, 'balance.created');
    RETURN naap_auth.balance_json(item, true);
END;
$function$;

CREATE FUNCTION naap_auth.balance_context(session_digest text, target uuid, p_context text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    UPDATE naap_auth.balance_analysis SET context = p_context, updated_at = clock_timestamp()
    WHERE analysis_id = target;
END;
$function$;

CREATE FUNCTION naap_auth.balance_file_add(session_digest text, target uuid, p_name text, p_type text,
                                          p_statement text, p_sha256 text, p_content bytea)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
    stored bigint;
    file_count bigint;
    added naap_auth.balance_file;
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    SELECT count(*), coalesce(sum(size_bytes), 0) INTO file_count, stored
    FROM naap_auth.balance_file WHERE analysis_id = target;
    IF file_count >= 8 OR stored + octet_length(p_content) > 24 * 1024 * 1024 THEN
        RAISE EXCEPTION 'File limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.balance_file (analysis_id, file_name, media_type, statement, size_bytes, sha256, content)
    VALUES (target, p_name, p_type, p_statement, octet_length(p_content), p_sha256, p_content)
    RETURNING * INTO added;
    UPDATE naap_auth.balance_analysis SET updated_at = clock_timestamp() WHERE analysis_id = target;
    RETURN jsonb_build_object('id', added.file_id, 'name', added.file_name, 'type', added.media_type,
                              'statement', added.statement, 'size', added.size_bytes, 'created_at', added.created_at);
END;
$function$;

CREATE FUNCTION naap_auth.balance_file_remove(session_digest text, target uuid, p_file uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    DELETE FROM naap_auth.balance_file WHERE analysis_id = target AND file_id = p_file;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

-- Coloca na fila. Limite de 15 envios por conta em 24 h (custo da API).
CREATE FUNCTION naap_auth.balance_submit(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM naap_auth.balance_file WHERE analysis_id = target) THEN
        RAISE EXCEPTION 'No files' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM naap_portfolio.audit_event
        WHERE tenant_id = actor.tenant_id AND actor_account_id = actor.account_id
          AND action = 'balance.submitted' AND occurred_at > clock_timestamp() - interval '24 hours') >= 15 THEN
        RAISE EXCEPTION 'Daily limit reached' USING ERRCODE = '54000';
    END IF;
    UPDATE naap_auth.balance_analysis
    SET status = 'na_fila', stage = NULL, error = NULL, attempts = 0, queued_at = clock_timestamp(),
        started_at = NULL, finished_at = NULL, updated_at = clock_timestamp()
    WHERE analysis_id = target
    RETURNING * INTO item;
    PERFORM naap_auth.balance_audit(actor, item, 'balance.submitted');
    RETURN naap_auth.balance_json(item, false);
END;
$function$;

-- Valores corrigidos pelo contador: a API recalcula indicadores e conferências e grava tudo junto.
CREATE FUNCTION naap_auth.balance_values(session_digest text, target uuid, p_extraction jsonb,
                                        p_indicators jsonb, p_checks jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status <> 'concluida' THEN
        RAISE EXCEPTION 'Analysis not finished' USING ERRCODE = '55000';
    END IF;
    UPDATE naap_auth.balance_analysis
    SET extraction = p_extraction, indicators = p_indicators, checks = p_checks, updated_at = clock_timestamp()
    WHERE analysis_id = target;
END;
$function$;

CREATE FUNCTION naap_auth.balance_notes(session_digest text, target uuid, p_notes jsonb, p_revision integer)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status <> 'concluida' THEN
        RAISE EXCEPTION 'Analysis not finished' USING ERRCODE = '55000';
    END IF;
    IF item.notes_revision <> p_revision THEN
        RAISE EXCEPTION 'Notes revision changed' USING ERRCODE = '40001';
    END IF;
    UPDATE naap_auth.balance_analysis
    SET notes = p_notes, notes_revision = notes_revision + 1, updated_at = clock_timestamp()
    WHERE analysis_id = target;
    IF item.notes_revision = 0 OR item.notes_revision % 20 = 0 THEN
        PERFORM naap_auth.balance_audit(actor, item, 'balance.notes_edited');
    END IF;
    RETURN item.notes_revision + 1;
END;
$function$;

CREATE FUNCTION naap_auth.balance_feedback(session_digest text, target uuid, p_feedback text, p_comment text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    UPDATE naap_auth.balance_analysis
    SET feedback = p_feedback, feedback_comment = nullif(btrim(p_comment), ''), updated_at = clock_timestamp()
    WHERE analysis_id = target;
END;
$function$;

CREATE FUNCTION naap_auth.balance_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status = 'processando' THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    DELETE FROM naap_auth.balance_analysis WHERE analysis_id = target;
    PERFORM naap_auth.balance_audit(actor, item, 'balance.deleted');
END;
$function$;

-- ---------- Worker (tarefa da API, sem sessão) ----------

-- Pega a próxima análise da fila. Análises presas em 'processando' por mais de 20 minutos (API reiniciada)
-- voltam para a fila; depois de 2 tentativas, falham.
CREATE FUNCTION naap_auth.balance_worker_claim()
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.balance_analysis;
    claimed_at timestamptz := clock_timestamp();
BEGIN
    UPDATE naap_auth.balance_analysis
    SET status = CASE WHEN attempts >= 2 THEN 'falhou' ELSE 'na_fila' END,
        error = CASE WHEN attempts >= 2 THEN 'A análise foi interrompida duas vezes. Tente de novo.' END,
        stage = NULL, finished_at = CASE WHEN attempts >= 2 THEN clock_timestamp() END, updated_at = clock_timestamp()
    WHERE status = 'processando' AND started_at < clock_timestamp() - interval '20 minutes';

    SELECT * INTO item FROM naap_auth.balance_analysis
    WHERE status = 'na_fila' ORDER BY queued_at
    LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE naap_auth.balance_analysis
    SET status = 'processando', stage = 'lendo', attempts = attempts + 1, started_at = claimed_at, updated_at = claimed_at
    WHERE analysis_id = item.analysis_id;
    RETURN jsonb_build_object('id', item.analysis_id, 'client', item.client_name, 'cnpj', item.cnpj,
                              'municipality', item.municipality_code, 'year', item.fiscal_year,
                              'context', item.context, 'started_at', claimed_at);
END;
$function$;

CREATE FUNCTION naap_auth.balance_worker_files(target uuid)
    RETURNS TABLE (file_name text, media_type text, statement text, content bytea)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT f.file_name, f.media_type, f.statement, f.content
    FROM naap_auth.balance_file AS f JOIN naap_auth.balance_analysis AS a USING (analysis_id)
    WHERE f.analysis_id = target AND a.status = 'processando'
    ORDER BY f.created_at;
$function$;

-- Os demais passos só valem enquanto a análise segue na mesma execução (started_at confere).
CREATE FUNCTION naap_auth.balance_worker_stage(target uuid, run_started timestamptz, p_stage text)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    UPDATE naap_auth.balance_analysis SET stage = p_stage, updated_at = clock_timestamp()
    WHERE analysis_id = target AND status = 'processando' AND started_at = run_started
    RETURNING true;
$function$;

CREATE FUNCTION naap_auth.balance_worker_finish(target uuid, run_started timestamptz, result jsonb)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    UPDATE naap_auth.balance_analysis
    SET status = 'concluida', stage = NULL, error = NULL, finished_at = clock_timestamp(), updated_at = clock_timestamp(),
        summary = result ->> 'summary', extraction = result -> 'extraction', indicators = result -> 'indicators',
        checks = result -> 'checks', findings = result -> 'findings', notes = result -> 'notes',
        pending = result -> 'pending', notes_revision = 0, model = result ->> 'model', usage = result -> 'usage'
    WHERE analysis_id = target AND status = 'processando' AND started_at = run_started
    RETURNING true;
$function$;

CREATE FUNCTION naap_auth.balance_worker_fail(target uuid, run_started timestamptz, message text)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    UPDATE naap_auth.balance_analysis
    SET status = 'falhou', stage = NULL, error = left(message, 500), finished_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE analysis_id = target AND status = 'processando' AND started_at = run_started
    RETURNING true;
$function$;

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'balance_actor(text)', 'balance_owned(naap_auth.credential, uuid)',
        'balance_audit(naap_auth.credential, naap_auth.balance_analysis, text)',
        'balance_json(naap_auth.balance_analysis, boolean)', 'balance_list(text)', 'balance_get(text, uuid)',
        'balance_create(text, text, text, integer, text)', 'balance_context(text, uuid, text)',
        'balance_file_add(text, uuid, text, text, text, text, bytea)', 'balance_file_remove(text, uuid, uuid)',
        'balance_submit(text, uuid)', 'balance_values(text, uuid, jsonb, jsonb, jsonb)',
        'balance_notes(text, uuid, jsonb, integer)', 'balance_feedback(text, uuid, text, text)',
        'balance_delete(text, uuid)', 'balance_worker_claim()', 'balance_worker_files(uuid)',
        'balance_worker_stage(uuid, timestamptz, text)', 'balance_worker_finish(uuid, timestamptz, jsonb)',
        'balance_worker_fail(uuid, timestamptz, text)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
    END LOOP;
    -- Funções auxiliares ficam só para uso interno das demais (SECURITY DEFINER).
    FOREACH signature IN ARRAY ARRAY[
        'balance_list(text)', 'balance_get(text, uuid)', 'balance_create(text, text, text, integer, text)',
        'balance_context(text, uuid, text)', 'balance_file_add(text, uuid, text, text, text, text, bytea)',
        'balance_file_remove(text, uuid, uuid)', 'balance_submit(text, uuid)',
        'balance_values(text, uuid, jsonb, jsonb, jsonb)', 'balance_notes(text, uuid, jsonb, integer)',
        'balance_feedback(text, uuid, text, text)', 'balance_delete(text, uuid)', 'balance_worker_claim()',
        'balance_worker_files(uuid)', 'balance_worker_stage(uuid, timestamptz, text)',
        'balance_worker_finish(uuid, timestamptz, jsonb)', 'balance_worker_fail(uuid, timestamptz, text)']
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
END;
$grants$;
