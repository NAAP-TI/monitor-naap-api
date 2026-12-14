-- Migração 0022: canal de sugestões (melhorias e novas ferramentas) dos contadores e líderes para a Gestão.
-- O autor descreve a necessidade num formulário guiado (problema, como faz hoje, resultado esperado, exemplos,
-- regras, frequência, alcance e impacto) e anexa prints ou modelos. A administração geral acompanha tudo num
-- quadro (kanban) com prioridade e complexidade, conversa com o autor e muda o status; cada resposta ou mudança
-- de status chega ao sino do autor. Cada sugestão só é vista pelo autor e pela administração.

CREATE TABLE naap_auth.suggestion (
    suggestion_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    number integer NOT NULL UNIQUE CHECK (number > 0),
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('nova_ferramenta', 'melhoria', 'problema', 'outro')),
    area text NOT NULL CHECK (char_length(area) BETWEEN 1 AND 60),
    title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
    problem text NOT NULL CHECK (char_length(problem) BETWEEN 20 AND 4000),
    current_process text NOT NULL CHECK (char_length(current_process) BETWEEN 3 AND 4000),
    expected text NOT NULL CHECK (char_length(expected) BETWEEN 10 AND 4000),
    examples text NOT NULL DEFAULT '' CHECK (char_length(examples) <= 4000),
    rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 4000),
    frequency text NOT NULL CHECK (frequency IN ('diaria', 'semanal', 'mensal', 'eventual')),
    reach text NOT NULL CHECK (reach IN ('so_eu', 'meu_grupo', 'todos')),
    impact text NOT NULL CHECK (impact IN ('baixo', 'medio', 'alto')),
    status text NOT NULL DEFAULT 'nova'
        CHECK (status IN ('nova', 'em_analise', 'planejada', 'em_desenvolvimento', 'entregue', 'recusada')),
    priority text CHECK (priority IN ('baixa', 'media', 'alta', 'urgente')),
    complexity text CHECK (complexity IN ('pequena', 'media', 'grande')),
    admin_note text NOT NULL DEFAULT '' CHECK (char_length(admin_note) <= 4000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    status_changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    author_activity_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    admin_activity_at timestamptz,
    author_seen_at timestamptz,
    admin_seen_at timestamptz,
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE
);
CREATE INDEX suggestion_author ON naap_auth.suggestion (tenant_id, account_id, created_at DESC);
CREATE INDEX suggestion_board ON naap_auth.suggestion (status, created_at);

CREATE TABLE naap_auth.suggestion_file (
    file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    suggestion_id uuid NOT NULL REFERENCES naap_auth.suggestion ON DELETE CASCADE,
    file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
    media_type text NOT NULL CHECK (media_type IN ('png', 'jpeg', 'webp', 'pdf', 'xlsx', 'docx', 'csv')),
    size_bytes integer NOT NULL CHECK (size_bytes > 0),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    content bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (suggestion_id, sha256)
);

-- Histórico visível ao autor: criação, mudanças de status (com recado opcional) e conversa.
CREATE TABLE naap_auth.suggestion_event (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    suggestion_id uuid NOT NULL REFERENCES naap_auth.suggestion ON DELETE CASCADE,
    side text NOT NULL CHECK (side IN ('autor', 'gestao')),
    actor_name text NOT NULL CHECK (char_length(actor_name) BETWEEN 1 AND 200),
    kind text NOT NULL CHECK (kind IN ('criada', 'status', 'comentario')),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
    from_status text,
    to_status text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (kind <> 'comentario' OR char_length(btrim(body)) > 0),
    CHECK (kind <> 'status' OR (from_status IS NOT NULL AND to_status IS NOT NULL))
);
CREATE INDEX suggestion_event_feed ON naap_auth.suggestion_event (suggestion_id, created_at);

-- O sino ganha o tópico das sugestões. Fica só no sino (não entra nos canais de e-mail/Telegram).
DO $topic$
DECLARE
    constraint_name text;
BEGIN
    SELECT k.conname INTO constraint_name FROM pg_constraint AS k
    WHERE k.conrelid = 'naap_auth.alert'::regclass AND k.contype = 'c'
      AND pg_get_constraintdef(k.oid) LIKE '%topic%';
    EXECUTE format('ALTER TABLE naap_auth.alert DROP CONSTRAINT %I', constraint_name);
END;
$topic$;
ALTER TABLE naap_auth.alert ADD CONSTRAINT alert_topic_check CHECK (topic IN (
    'publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests', 'suggestions', 'test'));

-- ---------- Funções comuns ----------

CREATE FUNCTION naap_auth.suggestion_json(item naap_auth.suggestion, full_detail boolean, for_admin boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.suggestion_id, 'number', item.number, 'kind', item.kind, 'area', item.area, 'title', item.title,
        'frequency', item.frequency, 'reach', item.reach, 'impact', item.impact, 'status', item.status,
        'created_at', item.created_at, 'updated_at', item.updated_at, 'status_changed_at', item.status_changed_at,
        'files', (SELECT count(*) FROM naap_auth.suggestion_file AS f WHERE f.suggestion_id = item.suggestion_id),
        'comments', (SELECT count(*) FROM naap_auth.suggestion_event AS e
                     WHERE e.suggestion_id = item.suggestion_id AND e.kind = 'comentario'),
        'unread', CASE WHEN for_admin
                       THEN item.admin_seen_at IS NULL OR item.author_activity_at > item.admin_seen_at
                       ELSE item.admin_activity_at IS NOT NULL
                            AND (item.author_seen_at IS NULL OR item.admin_activity_at > item.author_seen_at) END)
    || CASE WHEN for_admin THEN (
        SELECT jsonb_build_object('priority', item.priority, 'complexity', item.complexity,
                                  'author', a.display_name, 'username', c.username, 'group', t.name,
                                  'role', CASE WHEN c.team_lead THEN 'lider' ELSE 'contador' END)
        FROM naap_portfolio.account AS a
        JOIN naap_portfolio.tenant AS t ON t.tenant_id = a.tenant_id
        LEFT JOIN naap_auth.credential AS c ON c.tenant_id = a.tenant_id AND c.account_id = a.account_id
        WHERE a.tenant_id = item.tenant_id AND a.account_id = item.account_id) ELSE '{}'::jsonb END
    || CASE WHEN full_detail THEN jsonb_build_object(
        'problem', item.problem, 'current_process', item.current_process, 'expected', item.expected,
        'examples', item.examples, 'rules', item.rules,
        'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', f.file_id, 'name', f.file_name, 'type', f.media_type, 'size', f.size_bytes,
                'created_at', f.created_at) ORDER BY f.created_at)
            FROM naap_auth.suggestion_file AS f WHERE f.suggestion_id = item.suggestion_id), '[]'::jsonb),
        'events', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', e.event_id, 'side', e.side, 'actor', e.actor_name, 'kind', e.kind, 'body', e.body,
                'from', e.from_status, 'to', e.to_status, 'created_at', e.created_at) ORDER BY e.created_at)
            FROM naap_auth.suggestion_event AS e WHERE e.suggestion_id = item.suggestion_id), '[]'::jsonb))
        || CASE WHEN for_admin THEN jsonb_build_object('admin_note', item.admin_note) ELSE '{}'::jsonb END
    ELSE '{}'::jsonb END;
$function$;

CREATE FUNCTION naap_auth.suggestion_actor_name(actor naap_auth.credential)
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT left(coalesce(btrim(split_part(a.display_name, '·', 1)), actor.username), 200)
    FROM naap_portfolio.account AS a WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id;
$function$;

-- Aviso no sino do autor (sem canais externos). A chave única evita repetir o mesmo evento.
CREATE FUNCTION naap_auth.suggestion_notify(item naap_auth.suggestion, event uuid, headline text, detail text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, link)
    SELECT c.username, 'suggestions', 'sugestao:' || event, left(headline, 200), left(coalesce(detail, ''), 1000),
           '/sugestoes'
    FROM naap_auth.credential AS c
    WHERE c.tenant_id = item.tenant_id AND c.account_id = item.account_id AND c.enabled
    ON CONFLICT (username, dedupe_key) DO NOTHING;
$function$;

CREATE FUNCTION naap_auth.suggestion_status_label(status text)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT CASE status WHEN 'nova' THEN 'Recebida' WHEN 'em_analise' THEN 'Em análise'
        WHEN 'planejada' THEN 'Planejada' WHEN 'em_desenvolvimento' THEN 'Em desenvolvimento'
        WHEN 'entregue' THEN 'Entregue' WHEN 'recusada' THEN 'Não será feita' END;
$function$;

-- ---------- Autor (contador ou líder) ----------

CREATE FUNCTION naap_auth.suggestion_owned(actor naap_auth.credential, target uuid)
    RETURNS naap_auth.suggestion LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.suggestion;
BEGIN
    SELECT * INTO item FROM naap_auth.suggestion
    WHERE suggestion_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Suggestion not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.member_suggestions(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.suggestion_json(s, false, false) ORDER BY s.created_at DESC)
                     FROM naap_auth.suggestion AS s
                     WHERE s.tenant_id = actor.tenant_id AND s.account_id = actor.account_id), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.member_suggestion_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion := naap_auth.suggestion_owned(actor, target);
    result jsonb := naap_auth.suggestion_json(item, true, false);
BEGIN
    UPDATE naap_auth.suggestion SET author_seen_at = clock_timestamp() WHERE suggestion_id = target;
    -- Abrir a sugestão também dá como lidos os avisos dela no sino.
    UPDATE naap_auth.alert SET read_at = clock_timestamp()
    WHERE username = actor.username AND topic = 'suggestions' AND read_at IS NULL
      AND dedupe_key IN (SELECT 'sugestao:' || event_id FROM naap_auth.suggestion_event WHERE suggestion_id = target);
    RETURN result;
END;
$function$;

-- Até 10 sugestões por conta em 24 h.
CREATE FUNCTION naap_auth.member_suggestion_create(session_digest text, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion;
BEGIN
    IF (SELECT count(*) FROM naap_auth.suggestion
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id
          AND created_at > clock_timestamp() - interval '24 hours') >= 10 THEN
        RAISE EXCEPTION 'Daily limit reached' USING ERRCODE = '54000';
    END IF;
    PERFORM pg_advisory_xact_lock(737773730022::bigint);
    INSERT INTO naap_auth.suggestion (number, tenant_id, account_id, kind, area, title, problem, current_process,
                                      expected, examples, rules, frequency, reach, impact)
    VALUES ((SELECT coalesce(max(number), 0) + 1 FROM naap_auth.suggestion), actor.tenant_id, actor.account_id,
            data->>'kind', data->>'area', data->>'title', data->>'problem', data->>'current_process',
            data->>'expected', coalesce(data->>'examples', ''), coalesce(data->>'rules', ''),
            data->>'frequency', data->>'reach', data->>'impact')
    RETURNING * INTO item;
    INSERT INTO naap_auth.suggestion_event (suggestion_id, side, actor_name, kind)
    VALUES (item.suggestion_id, 'autor', naap_auth.suggestion_actor_name(actor), 'criada');
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'suggestion.created', 'suggestion', item.suggestion_id::text, 'success');
    RETURN naap_auth.suggestion_json(item, true, false);
END;
$function$;

CREATE FUNCTION naap_auth.member_suggestion_comment(session_digest text, target uuid, message text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion := naap_auth.suggestion_owned(actor, target);
BEGIN
    IF (SELECT count(*) FROM naap_auth.suggestion_event WHERE suggestion_id = target) >= 200 THEN
        RAISE EXCEPTION 'Too many messages' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.suggestion_event (suggestion_id, side, actor_name, kind, body)
    VALUES (target, 'autor', naap_auth.suggestion_actor_name(actor), 'comentario', btrim(message));
    UPDATE naap_auth.suggestion
    SET author_activity_at = clock_timestamp(), author_seen_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE suggestion_id = target
    RETURNING * INTO item;
    RETURN naap_auth.suggestion_json(item, true, false);
END;
$function$;

-- Anexos: até 6 arquivos e 15 MB por sugestão, enquanto ela não foi encerrada.
CREATE FUNCTION naap_auth.member_suggestion_file_add(session_digest text, target uuid, p_name text, p_type text,
                                                     p_sha256 text, p_content bytea)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion := naap_auth.suggestion_owned(actor, target);
    stored bigint;
    file_count bigint;
    added naap_auth.suggestion_file;
BEGIN
    IF item.status IN ('entregue', 'recusada') THEN
        RAISE EXCEPTION 'Suggestion closed' USING ERRCODE = '55000';
    END IF;
    SELECT count(*), coalesce(sum(size_bytes), 0) INTO file_count, stored
    FROM naap_auth.suggestion_file WHERE suggestion_id = target;
    IF file_count >= 6 OR stored + octet_length(p_content) > 15 * 1024 * 1024 THEN
        RAISE EXCEPTION 'File limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.suggestion_file (suggestion_id, file_name, media_type, size_bytes, sha256, content)
    VALUES (target, p_name, p_type, octet_length(p_content), p_sha256, p_content)
    RETURNING * INTO added;
    UPDATE naap_auth.suggestion SET updated_at = clock_timestamp(), author_activity_at = clock_timestamp()
    WHERE suggestion_id = target;
    RETURN jsonb_build_object('id', added.file_id, 'name', added.file_name, 'type', added.media_type,
                              'size', added.size_bytes, 'created_at', added.created_at);
END;
$function$;

CREATE FUNCTION naap_auth.member_suggestion_file_remove(session_digest text, target uuid, p_file uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion := naap_auth.suggestion_owned(actor, target);
BEGIN
    IF item.status IN ('entregue', 'recusada') THEN
        RAISE EXCEPTION 'Suggestion closed' USING ERRCODE = '55000';
    END IF;
    DELETE FROM naap_auth.suggestion_file WHERE suggestion_id = target AND file_id = p_file;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

CREATE FUNCTION naap_auth.member_suggestion_file(session_digest text, target uuid, p_file uuid)
    RETURNS TABLE (file_name text, media_type text, content bytea)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN QUERY
    SELECT f.file_name, f.media_type, f.content
    FROM naap_auth.suggestion_file AS f JOIN naap_auth.suggestion AS s USING (suggestion_id)
    WHERE f.file_id = p_file AND s.suggestion_id = target
      AND s.tenant_id = actor.tenant_id AND s.account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

-- O autor pode desistir enquanto ninguém começou a olhar (status 'nova').
CREATE FUNCTION naap_auth.member_suggestion_withdraw(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.suggestion := naap_auth.suggestion_owned(actor, target);
BEGIN
    IF item.status <> 'nova' THEN
        RAISE EXCEPTION 'Suggestion already under review' USING ERRCODE = '55000';
    END IF;
    DELETE FROM naap_auth.suggestion WHERE suggestion_id = target;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'suggestion.withdrawn', 'suggestion', target::text, 'success');
END;
$function$;

-- ---------- Gestão (administração geral) ----------

CREATE FUNCTION naap_auth.general_admin_suggestions(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.suggestion_json(s, false, true) ORDER BY s.created_at)
                     FROM naap_auth.suggestion AS s
                     WHERE naap_auth.operational_group(s.tenant_id, actor.tenant_id)), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_suggestion_locked(actor naap_auth.credential, target uuid)
    RETURNS naap_auth.suggestion LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.suggestion;
BEGIN
    SELECT * INTO item FROM naap_auth.suggestion WHERE suggestion_id = target FOR UPDATE;
    IF NOT FOUND OR NOT naap_auth.operational_group(item.tenant_id, actor.tenant_id) THEN
        RAISE EXCEPTION 'Suggestion not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_suggestion_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    item naap_auth.suggestion := naap_auth.general_admin_suggestion_locked(actor, target);
    result jsonb := naap_auth.suggestion_json(item, true, true);
BEGIN
    UPDATE naap_auth.suggestion SET admin_seen_at = clock_timestamp() WHERE suggestion_id = target;
    RETURN result;
END;
$function$;

-- data: status, priority, complexity, admin_note e message (recado ao autor junto da mudança de status).
-- Só as chaves presentes mudam; "priority"/"complexity" nulos limpam o campo.
CREATE FUNCTION naap_auth.general_admin_suggestion_update(session_digest text, target uuid, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    item naap_auth.suggestion := naap_auth.general_admin_suggestion_locked(actor, target);
    new_status text := coalesce(data->>'status', item.status);
    message text := btrim(coalesce(data->>'message', ''));
    event uuid;
BEGIN
    UPDATE naap_auth.suggestion SET
        priority = CASE WHEN data ? 'priority' THEN data->>'priority' ELSE priority END,
        complexity = CASE WHEN data ? 'complexity' THEN data->>'complexity' ELSE complexity END,
        admin_note = CASE WHEN data ? 'admin_note' THEN coalesce(data->>'admin_note', '') ELSE admin_note END,
        updated_at = clock_timestamp(), admin_seen_at = clock_timestamp()
    WHERE suggestion_id = target;

    IF new_status <> item.status THEN
        INSERT INTO naap_auth.suggestion_event (suggestion_id, side, actor_name, kind, body, from_status, to_status)
        VALUES (target, 'gestao', naap_auth.suggestion_actor_name(actor), 'status', message, item.status, new_status)
        RETURNING event_id INTO event;
        UPDATE naap_auth.suggestion
        SET status = new_status, status_changed_at = clock_timestamp(), admin_activity_at = clock_timestamp()
        WHERE suggestion_id = target;
        PERFORM naap_auth.suggestion_notify(item, event,
            'Sugestão #' || item.number || ' · ' || naap_auth.suggestion_status_label(new_status),
            CASE WHEN message <> '' THEN message ELSE item.title END);
    ELSIF message <> '' THEN
        RAISE EXCEPTION 'Message without status change' USING ERRCODE = '22023';
    END IF;

    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (item.tenant_id, 'general-admin:' || actor.account_id,
            CASE WHEN new_status <> item.status THEN 'suggestion.status_changed' ELSE 'suggestion.triaged' END,
            'suggestion', target::text, 'success');
    SELECT * INTO item FROM naap_auth.suggestion WHERE suggestion_id = target;
    RETURN naap_auth.suggestion_json(item, true, true);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_suggestion_comment(session_digest text, target uuid, message text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    item naap_auth.suggestion := naap_auth.general_admin_suggestion_locked(actor, target);
    event uuid;
BEGIN
    IF (SELECT count(*) FROM naap_auth.suggestion_event WHERE suggestion_id = target) >= 200 THEN
        RAISE EXCEPTION 'Too many messages' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.suggestion_event (suggestion_id, side, actor_name, kind, body)
    VALUES (target, 'gestao', naap_auth.suggestion_actor_name(actor), 'comentario', btrim(message))
    RETURNING event_id INTO event;
    UPDATE naap_auth.suggestion
    SET admin_activity_at = clock_timestamp(), admin_seen_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE suggestion_id = target
    RETURNING * INTO item;
    PERFORM naap_auth.suggestion_notify(item, event, 'Resposta sobre a sugestão #' || item.number, btrim(message));
    RETURN naap_auth.suggestion_json(item, true, true);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_suggestion_file(session_digest text, target uuid, p_file uuid)
    RETURNS TABLE (file_name text, media_type text, content bytea)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN QUERY
    SELECT f.file_name, f.media_type, f.content
    FROM naap_auth.suggestion_file AS f JOIN naap_auth.suggestion AS s USING (suggestion_id)
    WHERE f.file_id = p_file AND s.suggestion_id = target
      AND naap_auth.operational_group(s.tenant_id, actor.tenant_id);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

-- Conta excluída pela Gestão (0019): as sugestões dela saem junto (FK com ON DELETE CASCADE na conta).

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'suggestion_json(naap_auth.suggestion, boolean, boolean)', 'suggestion_actor_name(naap_auth.credential)',
        'suggestion_notify(naap_auth.suggestion, uuid, text, text)', 'suggestion_status_label(text)',
        'suggestion_owned(naap_auth.credential, uuid)', 'member_suggestions(text)',
        'member_suggestion_get(text, uuid)', 'member_suggestion_create(text, jsonb)',
        'member_suggestion_comment(text, uuid, text)',
        'member_suggestion_file_add(text, uuid, text, text, text, bytea)',
        'member_suggestion_file_remove(text, uuid, uuid)', 'member_suggestion_file(text, uuid, uuid)',
        'member_suggestion_withdraw(text, uuid)', 'general_admin_suggestions(text)',
        'general_admin_suggestion_locked(naap_auth.credential, uuid)', 'general_admin_suggestion_get(text, uuid)',
        'general_admin_suggestion_update(text, uuid, jsonb)', 'general_admin_suggestion_comment(text, uuid, text)',
        'general_admin_suggestion_file(text, uuid, uuid)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY[
        'member_suggestions(text)', 'member_suggestion_get(text, uuid)', 'member_suggestion_create(text, jsonb)',
        'member_suggestion_comment(text, uuid, text)',
        'member_suggestion_file_add(text, uuid, text, text, text, bytea)',
        'member_suggestion_file_remove(text, uuid, uuid)', 'member_suggestion_file(text, uuid, uuid)',
        'member_suggestion_withdraw(text, uuid)']
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY[
        'general_admin_suggestions(text)', 'general_admin_suggestion_get(text, uuid)',
        'general_admin_suggestion_update(text, uuid, jsonb)', 'general_admin_suggestion_comment(text, uuid, text)',
        'general_admin_suggestion_file(text, uuid, uuid)']
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_general_admin_api', signature);
    END LOOP;
END;
$grants$;
