-- Migração 0010: avisos, solicitações entre contadores, carteira gerida pelo contador,
-- relatório da liderança, catálogo de ferramentas e visão geral da administração.

CREATE TABLE naap_auth.notice (
    notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid REFERENCES naap_portfolio.tenant,
    author_username text NOT NULL REFERENCES naap_auth.credential,
    kind text NOT NULL CHECK (kind IN ('licitacao', 'prazo', 'servico', 'geral')),
    severity text NOT NULL CHECK (severity IN ('info', 'atencao', 'critico')),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 140),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
    client text CHECK (char_length(client) <= 140),
    link text CHECK (char_length(link) <= 500 AND link ~ '^https://\S+$'),
    due_on date,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    archived_at timestamptz
);
CREATE INDEX notice_feed ON naap_auth.notice (tenant_id, created_at DESC) WHERE archived_at IS NULL;

CREATE TABLE naap_auth.access_request (
    request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_username text NOT NULL REFERENCES naap_auth.credential,
    target_username text NOT NULL REFERENCES naap_auth.credential,
    client text CHECK (char_length(client) <= 140),
    subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 140),
    message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 2000),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'declined')),
    reply text CHECK (char_length(reply) <= 2000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    answered_at timestamptz,
    CHECK (requester_username <> target_username),
    CHECK ((status = 'pending') = (answered_at IS NULL))
);
CREATE INDEX access_request_target ON naap_auth.access_request (target_username, status);
CREATE INDEX access_request_requester ON naap_auth.access_request (requester_username, created_at DESC);

CREATE TABLE naap_auth.tool_setting (
    tool_key text PRIMARY KEY CHECK (tool_key ~ '^[a-z0-9-]{3,40}$'),
    enabled boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by text REFERENCES naap_auth.credential
);
INSERT INTO naap_auth.tool_setting (tool_key) VALUES
    ('consulta-pncp'), ('prazos-licitacao'), ('limites-dispensa'), ('indices-constitucionais'),
    ('validador-cnpj'), ('reajuste-contratual');

-- Conta operacional ativa (contador ou líder) a partir da sessão.
CREATE FUNCTION naap_auth.require_member(session_digest text)
    RETURNS naap_auth.credential
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor
    FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled
      AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    FOR SHARE OF c, s;
    IF actor.username IS NULL THEN
        RAISE EXCEPTION 'Active member session required' USING ERRCODE = '42501';
    END IF;
    RETURN actor;
END;
$function$;

CREATE FUNCTION naap_auth.notice_json(n naap_auth.notice, viewer text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', n.notice_id, 'kind', n.kind, 'severity', n.severity, 'title', n.title, 'body', n.body,
        'client', n.client, 'link', n.link, 'due_on', n.due_on, 'created_at', n.created_at,
        'author', a.display_name, 'author_role',
            CASE WHEN c.general_admin THEN 'admin' WHEN c.team_lead THEN 'lider' ELSE 'contador' END,
        'scope', coalesce(t.name, 'Todos os grupos'), 'mine', n.author_username = viewer)
    FROM naap_auth.credential AS c
    JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
    LEFT JOIN naap_portfolio.tenant AS t ON t.tenant_id = n.tenant_id
    WHERE c.username = n.author_username;
$function$;

CREATE FUNCTION naap_auth.validated_notice(data jsonb)
    RETURNS naap_auth.notice LANGUAGE plpgsql SET search_path = pg_catalog
AS $function$
DECLARE
    result naap_auth.notice;
BEGIN
    result.kind := data->>'kind';
    result.severity := coalesce(data->>'severity', 'info');
    result.title := btrim(data->>'title');
    result.body := btrim(coalesce(data->>'body', ''));
    result.client := nullif(btrim(coalesce(data->>'client', '')), '');
    result.link := nullif(btrim(coalesce(data->>'link', '')), '');
    result.due_on := nullif(data->>'due_on', '')::date;
    RETURN result;
END;
$function$;

CREATE FUNCTION naap_auth.member_notices(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(naap_auth.notice_json(n, actor.username) ORDER BY n.created_at DESC)
        FROM (SELECT * FROM naap_auth.notice
              WHERE archived_at IS NULL AND (tenant_id IS NULL OR tenant_id = actor.tenant_id)
              ORDER BY created_at DESC LIMIT 200) AS n
    ), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.member_notice_create(session_digest text, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    draft naap_auth.notice := naap_auth.validated_notice(data);
    created naap_auth.notice;
BEGIN
    INSERT INTO naap_auth.notice (tenant_id, author_username, kind, severity, title, body, client, link, due_on)
    VALUES (actor.tenant_id, actor.username, draft.kind, draft.severity, draft.title, draft.body,
            draft.client, draft.link, draft.due_on)
    RETURNING * INTO created;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notice.created', 'notice', created.notice_id::text, 'success');
    RETURN naap_auth.notice_json(created, actor.username);
END;
$function$;

CREATE FUNCTION naap_auth.member_notice_archive(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    UPDATE naap_auth.notice SET archived_at = clock_timestamp()
    WHERE notice_id = target AND archived_at IS NULL
      AND (author_username = actor.username OR (actor.team_lead AND tenant_id = actor.tenant_id));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Notice outside scope' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notice.archived', 'notice', target::text, 'success');
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_notices(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(naap_auth.notice_json(n, actor.username) ORDER BY n.created_at DESC)
        FROM (SELECT * FROM naap_auth.notice WHERE archived_at IS NULL
              ORDER BY created_at DESC LIMIT 300) AS n
    ), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_notice_create(session_digest text, target_tenant uuid, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    draft naap_auth.notice := naap_auth.validated_notice(data);
    created naap_auth.notice;
BEGIN
    IF target_tenant IS NOT NULL AND NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    INSERT INTO naap_auth.notice (tenant_id, author_username, kind, severity, title, body, client, link, due_on)
    VALUES (target_tenant, actor.username, draft.kind, draft.severity, draft.title, draft.body,
            draft.client, draft.link, draft.due_on)
    RETURNING * INTO created;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notice.created', 'notice', created.notice_id::text, 'success');
    RETURN naap_auth.notice_json(created, actor.username);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_notice_archive(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    UPDATE naap_auth.notice SET archived_at = clock_timestamp() WHERE notice_id = target AND archived_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Notice not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notice.archived', 'notice', target::text, 'success');
END;
$function$;

-- Pessoas que podem receber uma solicitação: contas operacionais ativas, apenas nome, grupo e papel.
CREATE FUNCTION naap_auth.member_people(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', a.display_name,
                                            'group', t.name, 'lead', c.team_lead,
                                            'same_group', c.tenant_id = actor.tenant_id)
                         ORDER BY c.tenant_id <> actor.tenant_id, a.display_name)
        FROM naap_auth.credential AS c
        JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
        JOIN naap_portfolio.tenant AS t USING (tenant_id)
        WHERE c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND c.username <> actor.username
          AND naap_auth.operational_group(c.tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)
    ), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.request_json(r naap_auth.access_request)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', r.request_id, 'client', r.client, 'subject', r.subject, 'message', r.message,
        'status', r.status, 'reply', r.reply, 'created_at', r.created_at, 'answered_at', r.answered_at,
        'requester', jsonb_build_object('username', rc.username, 'name', ra.display_name, 'group', rt.name),
        'target', jsonb_build_object('username', tc.username, 'name', ta.display_name, 'group', tt.name))
    FROM naap_auth.credential AS rc
    JOIN naap_portfolio.account AS ra ON ra.tenant_id = rc.tenant_id AND ra.account_id = rc.account_id
    JOIN naap_portfolio.tenant AS rt ON rt.tenant_id = rc.tenant_id
    CROSS JOIN naap_auth.credential AS tc
    JOIN naap_portfolio.account AS ta ON ta.tenant_id = tc.tenant_id AND ta.account_id = tc.account_id
    JOIN naap_portfolio.tenant AS tt ON tt.tenant_id = tc.tenant_id
    WHERE rc.username = r.requester_username AND tc.username = r.target_username;
$function$;

CREATE FUNCTION naap_auth.member_requests(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'received', coalesce((SELECT jsonb_agg(naap_auth.request_json(r) ORDER BY r.status <> 'pending', r.created_at DESC)
                              FROM naap_auth.access_request AS r WHERE r.target_username = actor.username), '[]'::jsonb),
        'sent', coalesce((SELECT jsonb_agg(naap_auth.request_json(r) ORDER BY r.created_at DESC)
                          FROM naap_auth.access_request AS r WHERE r.requester_username = actor.username), '[]'::jsonb));
END;
$function$;

CREATE FUNCTION naap_auth.member_request_create(session_digest text, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    target naap_auth.credential;
    created naap_auth.access_request;
BEGIN
    SELECT c.* INTO target FROM naap_auth.credential AS c
    WHERE c.username = data->>'target' AND c.enabled AND NOT c.general_admin
      AND c.temporary_admin_until IS NULL AND c.username <> actor.username;
    IF target.username IS NULL THEN
        RAISE EXCEPTION 'Target unavailable' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_auth.access_request (requester_username, target_username, client, subject, message)
    VALUES (actor.username, target.username, nullif(btrim(coalesce(data->>'client', '')), ''),
            btrim(data->>'subject'), btrim(data->>'message'))
    RETURNING * INTO created;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'request.created', 'access_request', created.request_id::text, 'success');
    RETURN naap_auth.request_json(created);
END;
$function$;

CREATE FUNCTION naap_auth.member_request_answer(session_digest text, target uuid, decision text, answer text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    updated naap_auth.access_request;
BEGIN
    IF decision NOT IN ('answered', 'declined') THEN
        RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023';
    END IF;
    UPDATE naap_auth.access_request
    SET status = decision, reply = nullif(btrim(coalesce(answer, '')), ''), answered_at = clock_timestamp()
    WHERE request_id = target AND target_username = actor.username AND status = 'pending'
    RETURNING * INTO updated;
    IF updated.request_id IS NULL THEN
        RAISE EXCEPTION 'Request unavailable' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'request.' || decision, 'access_request', target::text, 'success');
    RETURN naap_auth.request_json(updated);
END;
$function$;

-- O contador inclui um cliente (prefeitura ou entidade) na própria carteira.
CREATE FUNCTION naap_auth.member_add_client(session_digest text, data jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    city_code text := data->>'ibge';
    city_name text := btrim(coalesce(data->>'city', ''));
    entity_cnpj text := nullif(data->>'cnpj', '');
    entity_name text := btrim(coalesce(data->>'entity', ''));
BEGIN
    IF city_code !~ '^[0-9]{7}$' THEN
        RAISE EXCEPTION 'Invalid IBGE code' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM naap_portfolio.municipality WHERE tenant_id = actor.tenant_id AND ibge_code = city_code) THEN
        IF city_name = '' THEN
            RAISE EXCEPTION 'Municipality name required' USING ERRCODE = '22023';
        END IF;
        INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name) VALUES (actor.tenant_id, city_code, city_name);
    END IF;
    IF entity_cnpj IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM naap_portfolio.organization WHERE tenant_id = actor.tenant_id AND cnpj = entity_cnpj) THEN
            IF entity_name = '' THEN
                RAISE EXCEPTION 'Entity name required' USING ERRCODE = '22023';
            END IF;
            INSERT INTO naap_portfolio.organization (tenant_id, cnpj, municipality_code, name)
            VALUES (actor.tenant_id, entity_cnpj, city_code, entity_name);
        ELSIF NOT EXISTS (SELECT 1 FROM naap_portfolio.organization
                          WHERE tenant_id = actor.tenant_id AND cnpj = entity_cnpj AND municipality_code = city_code) THEN
            RAISE EXCEPTION 'Entity belongs to another municipality' USING ERRCODE = '23505';
        END IF;
    END IF;
    -- Quem já atende o município inteiro passa a ver a entidade nova sem outra atribuição.
    IF entity_cnpj IS NOT NULL AND EXISTS (
        SELECT 1 FROM naap_portfolio.assignment
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND municipality_code = city_code
          AND revoked_at IS NULL AND cnpj IS NULL) THEN
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM naap_portfolio.assignment
               WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND municipality_code = city_code
                 AND revoked_at IS NULL AND cnpj IS NOT DISTINCT FROM entity_cnpj) THEN
        RAISE EXCEPTION 'Client already in portfolio' USING ERRCODE = '23505';
    END IF;
    INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
    VALUES (actor.tenant_id, actor.account_id, city_code, entity_cnpj);
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'portfolio.self_assigned', 'municipality',
            city_code || coalesce(':' || entity_cnpj, ''), 'success');
END;
$function$;

CREATE FUNCTION naap_auth.member_release_client(session_digest text, city_code text, entity_cnpj text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
    WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND municipality_code = city_code
      AND cnpj IS NOT DISTINCT FROM entity_cnpj AND revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Client outside portfolio' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'portfolio.self_released', 'municipality',
            city_code || coalesce(':' || entity_cnpj, ''), 'success');
END;
$function$;

-- Relatório da liderança: indicadores por pessoa do próprio grupo.
CREATE FUNCTION naap_auth.team_report(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT actor.team_lead THEN
        RAISE EXCEPTION 'Active team lead required' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'group', (SELECT name FROM naap_portfolio.tenant WHERE tenant_id = actor.tenant_id),
        'generated_at', clock_timestamp(),
        'members', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'username', c.username, 'name', a.display_name, 'lead', c.team_lead,
                'municipalities', (SELECT count(DISTINCT s.municipality_code) FROM naap_portfolio.assignment AS s
                                   WHERE s.tenant_id = c.tenant_id AND s.account_id = c.account_id AND s.revoked_at IS NULL),
                'entities', (SELECT count(*) FROM naap_portfolio.assignment AS s
                             JOIN naap_portfolio.organization AS o
                               ON o.tenant_id = s.tenant_id AND o.municipality_code = s.municipality_code
                              AND (s.cnpj IS NULL OR o.cnpj = s.cnpj)
                             WHERE s.tenant_id = c.tenant_id AND s.account_id = c.account_id AND s.revoked_at IS NULL),
                'notes', (SELECT count(*) FROM naap_auth.portfolio_note AS n
                          WHERE n.tenant_id = c.tenant_id AND n.account_id = c.account_id AND n.content <> ''),
                'notices_30d', (SELECT count(*) FROM naap_auth.notice AS n
                                WHERE n.author_username = c.username AND n.created_at > clock_timestamp() - interval '30 days'),
                'requests_pending', (SELECT count(*) FROM naap_auth.access_request AS r
                                     WHERE r.target_username = c.username AND r.status = 'pending'),
                'requests_answered_30d', (SELECT count(*) FROM naap_auth.access_request AS r
                                          WHERE r.target_username = c.username AND r.status <> 'pending'
                                            AND r.answered_at > clock_timestamp() - interval '30 days'),
                'clients', coalesce((
                    SELECT jsonb_agg(jsonb_build_object('city', m.name, 'ibge', m.ibge_code, 'entity', o.name, 'cnpj', o.cnpj)
                                     ORDER BY m.name, o.name)
                    FROM naap_portfolio.assignment AS s
                    JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
                    LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
                    WHERE s.tenant_id = c.tenant_id AND s.account_id = c.account_id AND s.revoked_at IS NULL), '[]'::jsonb))
                ORDER BY c.team_lead DESC, a.display_name)
            FROM naap_auth.credential AS c
            JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            WHERE c.tenant_id = actor.tenant_id AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
        ), '[]'::jsonb));
END;
$function$;

-- Ferramentas: o administrador liga e desliga; todos leem.
CREATE FUNCTION naap_auth.member_tools(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN (SELECT jsonb_object_agg(tool_key, enabled) FROM naap_auth.tool_setting);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_tools(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN (SELECT jsonb_object_agg(tool_key, enabled) FROM naap_auth.tool_setting);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_tool_set(session_digest text, target text, state boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    UPDATE naap_auth.tool_setting SET enabled = state, updated_at = clock_timestamp(), updated_by = actor.username
    WHERE tool_key = target;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Tool not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, CASE WHEN state THEN 'tool.enabled' ELSE 'tool.disabled' END,
            'tool', target, 'success');
END;
$function$;

-- Visão geral da administração.
CREATE FUNCTION naap_auth.general_admin_overview(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'groups', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', t.tenant_id, 'name', t.name,
                'members', (SELECT count(*) FROM naap_auth.credential AS c
                            WHERE c.tenant_id = t.tenant_id AND c.enabled AND NOT c.general_admin),
                'leads', (SELECT count(*) FROM naap_auth.credential AS c
                          WHERE c.tenant_id = t.tenant_id AND c.enabled AND c.team_lead),
                'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m WHERE m.tenant_id = t.tenant_id),
                'entities', (SELECT count(*) FROM naap_portfolio.organization AS o WHERE o.tenant_id = t.tenant_id),
                'monitored', (SELECT count(*) FROM naap_portfolio.organization AS o
                              WHERE o.tenant_id = t.tenant_id AND o.monitoring_enabled),
                'unassigned_people', (SELECT count(*) FROM naap_auth.credential AS c
                    WHERE c.tenant_id = t.tenant_id AND c.enabled AND NOT c.general_admin AND NOT EXISTS (
                        SELECT 1 FROM naap_portfolio.assignment AS s
                        WHERE s.tenant_id = c.tenant_id AND s.account_id = c.account_id AND s.revoked_at IS NULL)))
                ORDER BY t.name)
            FROM naap_portfolio.tenant AS t WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
        ), '[]'::jsonb),
        'notices_7d', (SELECT count(*) FROM naap_auth.notice WHERE created_at > clock_timestamp() - interval '7 days'
                         AND archived_at IS NULL),
        'requests_pending', (SELECT count(*) FROM naap_auth.access_request WHERE status = 'pending'),
        'recent_activity', coalesce((
            SELECT jsonb_agg(jsonb_build_object('action', e.action, 'at', e.occurred_at, 'group', t.name,
                                                'actor', coalesce(a.display_name, e.actor_service)) ORDER BY e.occurred_at DESC)
            FROM (SELECT * FROM naap_portfolio.audit_event ORDER BY occurred_at DESC LIMIT 12) AS e
            JOIN naap_portfolio.tenant AS t ON t.tenant_id = e.tenant_id
            LEFT JOIN naap_portfolio.account AS a ON a.tenant_id = e.tenant_id AND a.account_id = e.actor_account_id
        ), '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION
    naap_auth.require_member(text), naap_auth.notice_json(naap_auth.notice, text),
    naap_auth.validated_notice(jsonb), naap_auth.member_notices(text),
    naap_auth.member_notice_create(text, jsonb), naap_auth.member_notice_archive(text, uuid),
    naap_auth.general_admin_notices(text), naap_auth.general_admin_notice_create(text, uuid, jsonb),
    naap_auth.general_admin_notice_archive(text, uuid), naap_auth.member_people(text),
    naap_auth.request_json(naap_auth.access_request), naap_auth.member_requests(text),
    naap_auth.member_request_create(text, jsonb), naap_auth.member_request_answer(text, uuid, text, text),
    naap_auth.member_add_client(text, jsonb), naap_auth.member_release_client(text, text, text),
    naap_auth.team_report(text), naap_auth.member_tools(text), naap_auth.general_admin_tools(text),
    naap_auth.general_admin_tool_set(text, text, boolean), naap_auth.general_admin_overview(text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
    naap_auth.member_notices(text), naap_auth.member_notice_create(text, jsonb),
    naap_auth.member_notice_archive(text, uuid), naap_auth.member_people(text),
    naap_auth.member_requests(text), naap_auth.member_request_create(text, jsonb),
    naap_auth.member_request_answer(text, uuid, text, text), naap_auth.member_add_client(text, jsonb),
    naap_auth.member_release_client(text, text, text), naap_auth.team_report(text), naap_auth.member_tools(text)
TO naap_portfolio_api;

GRANT EXECUTE ON FUNCTION
    naap_auth.general_admin_notices(text), naap_auth.general_admin_notice_create(text, uuid, jsonb),
    naap_auth.general_admin_notice_archive(text, uuid), naap_auth.general_admin_tools(text),
    naap_auth.general_admin_tool_set(text, text, boolean), naap_auth.general_admin_overview(text)
TO naap_general_admin_api;
