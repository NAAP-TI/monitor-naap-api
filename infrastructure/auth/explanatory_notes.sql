-- Migração 0028: Notas explicativas como ferramenta própria (/notas), separada da Análise de balanços.
-- A análise de balanços cuida dos números (valores, indicadores, conferências); as notas cuidam do contexto, dos
-- critérios e das informações qualitativas. Um documento de notas por contador, cliente e exercício. Os valores vêm da
-- análise de balanços do mesmo cliente e exercício, quando existe, ou são digitados no próprio documento.
-- As notas da análise (0026) passam para o documento; o histórico de versões passa a ser do documento.

CREATE TABLE naap_auth.note_document (
    document_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    municipality_code text NOT NULL,
    cnpj text CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    client_name text NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 300),
    fiscal_year integer NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
    profile jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(profile) = 'object'),
    amounts jsonb CHECK (jsonb_typeof(amounts) = 'object'),
    amounts_source text CHECK (amounts_source IN ('manual', 'analise')),
    source_analysis uuid REFERENCES naap_auth.balance_analysis ON DELETE SET NULL,
    amounts_imported_at timestamptz,
    notes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(notes) = 'array'),
    notes_revision integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, municipality_code)
        REFERENCES naap_portfolio.municipality (tenant_id, ibge_code) ON DELETE CASCADE,
    -- Entidade excluída leva junto as notas dela (cnpj nulo = município inteiro, coberto pela chave acima).
    FOREIGN KEY (tenant_id, municipality_code, cnpj)
        REFERENCES naap_portfolio.organization (tenant_id, municipality_code, cnpj) ON DELETE CASCADE
);
CREATE UNIQUE INDEX note_document_client_year
    ON naap_auth.note_document (tenant_id, account_id, municipality_code, coalesce(cnpj, ''), fiscal_year);

CREATE TABLE naap_auth.note_document_version (
    version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES naap_auth.note_document ON DELETE CASCADE,
    revision integer NOT NULL,
    notes jsonb NOT NULL CHECK (jsonb_typeof(notes) = 'array'),
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX note_document_version_document ON naap_auth.note_document_version (document_id, saved_at DESC);

CREATE FUNCTION naap_auth.note_document_history()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    INSERT INTO naap_auth.note_document_version (document_id, revision, notes)
    VALUES (OLD.document_id, OLD.notes_revision, OLD.notes);
    DELETE FROM naap_auth.note_document_version
    WHERE document_id = OLD.document_id AND version_id NOT IN (
        SELECT version_id FROM naap_auth.note_document_version
        WHERE document_id = OLD.document_id ORDER BY saved_at DESC LIMIT 30);
    RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION naap_auth.note_document_history() FROM PUBLIC;

CREATE TRIGGER note_document_history
    AFTER UPDATE OF notes ON naap_auth.note_document
    FOR EACH ROW
    WHEN (OLD.notes IS DISTINCT FROM NEW.notes AND jsonb_array_length(OLD.notes) > 0)
    EXECUTE FUNCTION naap_auth.note_document_history();

-- Notas montadas na análise de balanços (0026) viram documentos, com o histórico.
INSERT INTO naap_auth.note_document (tenant_id, account_id, municipality_code, cnpj, client_name, fiscal_year, amounts,
                                     amounts_source, source_analysis, amounts_imported_at, notes, notes_revision,
                                     created_at, updated_at)
SELECT DISTINCT ON (a.tenant_id, a.account_id, a.municipality_code, coalesce(a.cnpj, ''), a.fiscal_year)
       a.tenant_id, a.account_id, a.municipality_code, a.cnpj, a.client_name, a.fiscal_year,
       jsonb_build_object('valores', a.extraction -> 'valores', 'anteriores', a.extraction -> 'anteriores'),
       'analise', a.analysis_id, a.updated_at, a.notes, a.notes_revision, a.created_at, a.updated_at
FROM naap_auth.balance_analysis AS a
WHERE a.model = 'regras' AND jsonb_typeof(a.notes) = 'array' AND jsonb_array_length(a.notes) > 0
ORDER BY a.tenant_id, a.account_id, a.municipality_code, coalesce(a.cnpj, ''), a.fiscal_year, a.updated_at DESC;
INSERT INTO naap_auth.note_document_version (document_id, revision, notes, saved_at)
SELECT d.document_id, v.revision, v.notes, v.saved_at
FROM naap_auth.balance_note_version AS v JOIN naap_auth.note_document AS d ON d.source_analysis = v.analysis_id;

DROP TRIGGER balance_note_history ON naap_auth.balance_analysis;
DROP FUNCTION naap_auth.balance_note_history();
DROP FUNCTION naap_auth.balance_note_versions(text, uuid);
DROP FUNCTION naap_auth.balance_note_version(text, uuid, uuid);
DROP TABLE naap_auth.balance_note_version;

INSERT INTO naap_auth.tool_setting (tool_key) VALUES ('notas-explicativas') ON CONFLICT DO NOTHING;

-- ---------- Acesso do contador ----------

CREATE FUNCTION naap_auth.notes_actor(session_digest text)
    RETURNS naap_auth.credential LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT coalesce((SELECT enabled FROM naap_auth.tool_setting WHERE tool_key = 'notas-explicativas'), false) THEN
        RAISE EXCEPTION 'Tool disabled' USING ERRCODE = '55P03';
    END IF;
    RETURN actor;
END;
$function$;

CREATE FUNCTION naap_auth.notes_owned(actor naap_auth.credential, target uuid)
    RETURNS naap_auth.note_document LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.note_document;
BEGIN
    SELECT * INTO item FROM naap_auth.note_document
    WHERE document_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.notes_json(item naap_auth.note_document, full_detail boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.document_id, 'municipality', item.municipality_code, 'cnpj', item.cnpj,
        'client', item.client_name, 'year', item.fiscal_year, 'count', jsonb_array_length(item.notes),
        'amounts_source', item.amounts_source, 'source_analysis', item.source_analysis,
        'created_at', item.created_at, 'updated_at', item.updated_at)
    || CASE WHEN full_detail THEN jsonb_build_object(
        'profile', item.profile, 'amounts', item.amounts, 'amounts_imported_at', item.amounts_imported_at,
        'notes', item.notes, 'notes_revision', item.notes_revision) ELSE '{}'::jsonb END;
$function$;

CREATE FUNCTION naap_auth.notes_list(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.notes_json(d, false) ORDER BY d.updated_at DESC)
                     FROM naap_auth.note_document AS d
                     WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.notes_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document;
BEGIN
    SELECT * INTO item FROM naap_auth.note_document
    WHERE document_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN naap_auth.notes_json(item, true);
END;
$function$;

-- Abre o documento do cliente e exercício, criando se ainda não existe. A ficha da entidade vem do documento do
-- exercício anterior (as informações qualitativas mudam pouco de um ano para outro).
CREATE FUNCTION naap_auth.notes_open(session_digest text, p_municipality text, p_cnpj text, p_year integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    name text;
    item naap_auth.note_document;
BEGIN
    SELECT * INTO item FROM naap_auth.note_document
    WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND municipality_code = p_municipality
      AND cnpj IS NOT DISTINCT FROM p_cnpj AND fiscal_year = p_year;
    IF FOUND THEN
        RETURN naap_auth.notes_json(item, true) || jsonb_build_object('created', false);
    END IF;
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
    IF (SELECT count(*) FROM naap_auth.note_document
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id) >= 200 THEN
        RAISE EXCEPTION 'Too many documents' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.note_document (tenant_id, account_id, municipality_code, cnpj, client_name, fiscal_year,
                                         profile)
    VALUES (actor.tenant_id, actor.account_id, p_municipality, p_cnpj, left(name, 300), p_year,
            coalesce((SELECT d.profile FROM naap_auth.note_document AS d
                      WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id
                        AND d.municipality_code = p_municipality AND d.cnpj IS NOT DISTINCT FROM p_cnpj
                        AND d.fiscal_year < p_year
                      ORDER BY d.fiscal_year DESC LIMIT 1), '{}'::jsonb))
    RETURNING * INTO item;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notes.created', 'municipality',
            p_municipality || CASE WHEN p_cnpj IS NULL THEN '' ELSE ':' || p_cnpj END, 'success');
    RETURN naap_auth.notes_json(item, true) || jsonb_build_object('created', true);
END;
$function$;

CREATE FUNCTION naap_auth.notes_save(session_digest text, target uuid, p_notes jsonb, p_revision integer)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    IF item.notes_revision <> p_revision THEN
        RAISE EXCEPTION 'Notes revision changed' USING ERRCODE = '40001';
    END IF;
    UPDATE naap_auth.note_document
    SET notes = p_notes, notes_revision = notes_revision + 1, updated_at = clock_timestamp()
    WHERE document_id = target;
    RETURN item.notes_revision + 1;
END;
$function$;

CREATE FUNCTION naap_auth.notes_profile(session_digest text, target uuid, p_profile jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    UPDATE naap_auth.note_document SET profile = p_profile, updated_at = clock_timestamp() WHERE document_id = target;
END;
$function$;

-- Valores digitados (source 'manual') ou importados da análise de balanços do contador (source 'analise').
CREATE FUNCTION naap_auth.notes_amounts(session_digest text, target uuid, p_amounts jsonb, p_source text,
                                       p_analysis uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    IF p_analysis IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM naap_auth.balance_analysis
        WHERE analysis_id = p_analysis AND tenant_id = actor.tenant_id AND account_id = actor.account_id) THEN
        RAISE EXCEPTION 'Analysis not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE naap_auth.note_document
    SET amounts = p_amounts, amounts_source = p_source, source_analysis = p_analysis,
        amounts_imported_at = CASE WHEN p_source = 'analise' THEN clock_timestamp() END, updated_at = clock_timestamp()
    WHERE document_id = target;
END;
$function$;

-- De onde o documento pode puxar: a análise de balanços concluída do mesmo cliente e exercício e o documento de
-- notas do exercício anterior. Só entre os do próprio contador.
CREATE FUNCTION naap_auth.notes_sources(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document;
    analysis naap_auth.balance_analysis;
    prior naap_auth.note_document;
BEGIN
    SELECT * INTO item FROM naap_auth.note_document
    WHERE document_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO analysis FROM naap_auth.balance_analysis AS a
    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id AND a.status = 'concluida'
      AND a.municipality_code = item.municipality_code AND a.cnpj IS NOT DISTINCT FROM item.cnpj
      AND a.fiscal_year = item.fiscal_year
    ORDER BY (a.analysis_id = item.source_analysis) DESC, a.updated_at DESC LIMIT 1;
    SELECT * INTO prior FROM naap_auth.note_document AS d
    WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id
      AND d.municipality_code = item.municipality_code AND d.cnpj IS NOT DISTINCT FROM item.cnpj
      AND d.fiscal_year = item.fiscal_year - 1;
    RETURN jsonb_build_object(
        'analysis', CASE WHEN analysis.analysis_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', analysis.analysis_id, 'updated_at', analysis.updated_at, 'model', analysis.model,
            'extraction', analysis.extraction, 'notes', coalesce(analysis.notes, '[]'::jsonb)) END,
        'previous', CASE WHEN prior.document_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', prior.document_id, 'year', prior.fiscal_year, 'notes', prior.notes, 'amounts', prior.amounts) END);
END;
$function$;

CREATE FUNCTION naap_auth.notes_versions(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
BEGIN
    PERFORM 1 FROM naap_auth.note_document
    WHERE document_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
                         'id', v.version_id, 'revision', v.revision, 'saved_at', v.saved_at,
                         'count', jsonb_array_length(v.notes),
                         'titles', (SELECT coalesce(jsonb_agg(n ->> 'title'), '[]'::jsonb)
                                    FROM jsonb_array_elements(v.notes) AS n))
                         ORDER BY v.saved_at DESC)
                     FROM naap_auth.note_document_version AS v WHERE v.document_id = target), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.notes_version(session_digest text, target uuid, p_version uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    result jsonb;
BEGIN
    SELECT jsonb_build_object('id', v.version_id, 'revision', v.revision, 'saved_at', v.saved_at, 'notes', v.notes)
    INTO result
    FROM naap_auth.note_document_version AS v
    JOIN naap_auth.note_document AS d USING (document_id)
    WHERE v.version_id = p_version AND v.document_id = target
      AND d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id;
    IF result IS NULL THEN
        RAISE EXCEPTION 'Version not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN result;
END;
$function$;

CREATE FUNCTION naap_auth.notes_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    DELETE FROM naap_auth.note_document WHERE document_id = target;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notes.deleted', 'municipality',
            item.municipality_code || CASE WHEN item.cnpj IS NULL THEN '' ELSE ':' || item.cnpj END, 'success');
END;
$function$;

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'notes_actor(text)', 'notes_owned(naap_auth.credential, uuid)',
        'notes_json(naap_auth.note_document, boolean)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY[
        'notes_list(text)', 'notes_get(text, uuid)', 'notes_open(text, text, text, integer)',
        'notes_save(text, uuid, jsonb, integer)', 'notes_profile(text, uuid, jsonb)',
        'notes_amounts(text, uuid, jsonb, text, uuid)', 'notes_sources(text, uuid)', 'notes_versions(text, uuid)',
        'notes_version(text, uuid, uuid)', 'notes_delete(text, uuid)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
END;
$grants$;
