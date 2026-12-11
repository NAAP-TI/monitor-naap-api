-- Migração 0016: log de atividade das equipes para a Gestão e avisos do sistema.
-- 1. A atividade mostrada ao administrador geral passa a conter só ações de contadores e líderes,
--    com o cliente/aviso/solicitação envolvido, e ganha consulta paginada (log completo).
-- 2. Avisos do sistema (manutenção, novidade, atualização): só a administração geral publica,
--    sempre para todos os grupos, e chegam ao sino de todos mesmo com o tópico "avisos" desligado.

-- ---------- Log de atividade ----------

CREATE FUNCTION naap_auth.audit_target(e naap_portfolio.audit_event)
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT CASE e.resource_type
        WHEN 'municipality' THEN (
            SELECT coalesce(o.name || ' · ' || m.name, m.name, k.ibge)
            FROM (SELECT split_part(e.resource_key, ':', 1) AS ibge,
                         nullif(split_part(e.resource_key, ':', 2), '') AS cnpj) AS k
            LEFT JOIN naap_portfolio.municipality AS m ON m.tenant_id = e.tenant_id AND m.ibge_code = k.ibge
            LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = e.tenant_id AND o.cnpj = k.cnpj)
        WHEN 'portfolio_note' THEN (
            SELECT coalesce(o.name, m.name)
            FROM naap_auth.portfolio_note AS n
            LEFT JOIN naap_portfolio.municipality AS m ON m.tenant_id = n.tenant_id AND m.ibge_code = n.municipality_code
            LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = n.tenant_id AND o.cnpj = n.cnpj
            WHERE n.note_id::text = e.resource_key)
        WHEN 'notice' THEN (SELECT title FROM naap_auth.notice WHERE notice_id::text = e.resource_key)
        WHEN 'access_request' THEN (SELECT subject FROM naap_auth.access_request WHERE request_id::text = e.resource_key)
    END;
$function$;

CREATE FUNCTION naap_auth.general_admin_activity(session_digest text, before timestamptz,
                                                 target_group uuid, page_size integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    size integer := least(greatest(coalesce(page_size, 50), 1), 200);
    rows jsonb;
    more boolean := false;
BEGIN
    IF target_group IS NOT NULL AND NOT naap_auth.operational_group(target_group, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(jsonb_agg(sub.item ORDER BY sub.at DESC), '[]'::jsonb) INTO rows
    FROM (
        SELECT e.occurred_at AS at, jsonb_build_object(
            'id', e.audit_id, 'at', e.occurred_at, 'action', e.action, 'outcome', e.outcome,
            'group', t.name, 'group_id', t.tenant_id, 'actor', a.display_name, 'username', c.username,
            'role', CASE WHEN c.team_lead THEN 'lider' ELSE 'contador' END,
            'target', naap_auth.audit_target(e)) AS item
        FROM naap_portfolio.audit_event AS e
        JOIN naap_auth.credential AS c ON c.tenant_id = e.tenant_id AND c.account_id = e.actor_account_id
        JOIN naap_portfolio.account AS a ON a.tenant_id = e.tenant_id AND a.account_id = e.actor_account_id
        JOIN naap_portfolio.tenant AS t ON t.tenant_id = e.tenant_id
        WHERE NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND naap_auth.operational_group(e.tenant_id, actor.tenant_id)
          AND (target_group IS NULL OR e.tenant_id = target_group)
          AND (before IS NULL OR e.occurred_at < before)
        ORDER BY e.occurred_at DESC
        LIMIT size + 1
    ) AS sub;
    IF jsonb_array_length(rows) > size THEN
        rows := rows - size;
        more := true;
    END IF;
    RETURN jsonb_build_object('items', rows, 'more', more);
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_overview(session_digest text)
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
        'recent_activity', naap_auth.general_admin_activity(session_digest, NULL, NULL, 8)->'items');
END;
$function$;

-- ---------- Avisos do sistema ----------

ALTER TABLE naap_auth.notice DROP CONSTRAINT notice_kind_check;
ALTER TABLE naap_auth.notice ADD CONSTRAINT notice_kind_check
    CHECK (kind IN ('licitacao', 'prazo', 'servico', 'geral', 'manutencao', 'novidade', 'atualizacao'));

CREATE FUNCTION naap_auth.system_notice_kind(kind text)
    RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT kind IN ('manutencao', 'novidade', 'atualizacao');
$function$;

CREATE OR REPLACE FUNCTION naap_auth.member_notice_create(session_digest text, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    draft naap_auth.notice := naap_auth.validated_notice(data);
    created naap_auth.notice;
BEGIN
    IF naap_auth.system_notice_kind(draft.kind) THEN
        RAISE EXCEPTION 'Only the general administration publishes system notices' USING ERRCODE = '42501';
    END IF;
    INSERT INTO naap_auth.notice (tenant_id, author_username, kind, severity, title, body, client, link, due_on)
    VALUES (actor.tenant_id, actor.username, draft.kind, draft.severity, draft.title, draft.body,
            draft.client, draft.link, draft.due_on)
    RETURNING * INTO created;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notice.created', 'notice', created.notice_id::text, 'success');
    RETURN naap_auth.notice_json(created, actor.username);
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_notice_create(session_digest text, target_tenant uuid, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    draft naap_auth.notice := naap_auth.validated_notice(data);
    created naap_auth.notice;
BEGIN
    IF naap_auth.system_notice_kind(draft.kind) THEN
        target_tenant := NULL;  -- avisos do sistema valem para todos os grupos
    END IF;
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

CREATE OR REPLACE FUNCTION naap_auth.notice_alert()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    member record;
    system boolean := naap_auth.system_notice_kind(NEW.kind);
    heading text;
    created uuid;
BEGIN
    heading := CASE
        WHEN NEW.kind = 'manutencao' THEN 'Manutenção programada · '
        WHEN NEW.kind = 'novidade' THEN 'Novidade no sistema · '
        WHEN NEW.kind = 'atualizacao' THEN 'Atualização do sistema · '
        WHEN NEW.severity = 'critico' THEN 'Aviso crítico · '
        WHEN NEW.severity = 'atencao' THEN 'Atenção · '
        ELSE 'Aviso · ' END || NEW.title;
    FOR member IN
        SELECT c.username FROM naap_auth.credential AS c
        WHERE c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND c.username <> NEW.author_username AND (NEW.tenant_id IS NULL OR c.tenant_id = NEW.tenant_id)
    LOOP
        IF NOT system THEN
            PERFORM naap_auth.raise_alert(member.username, 'notices', 'aviso:' || NEW.notice_id,
                heading, NEW.body, NEW.client, coalesce(NEW.link, '/avisos'));
            CONTINUE;
        END IF;
        -- Aviso do sistema: sempre no sino; nos canais externos segue a escolha de tópicos da pessoa.
        created := NULL;
        INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, client, link)
        VALUES (member.username, 'notices', 'aviso:' || NEW.notice_id, left(heading, 200),
                left(NEW.body, 1000), NULL, '/avisos')
        ON CONFLICT (username, dedupe_key) DO NOTHING
        RETURNING alert_id INTO created;
        IF created IS NOT NULL AND NOT (naap_auth.effective_preferences(member.username)).paused THEN
            INSERT INTO naap_auth.alert_delivery (alert_id, channel)
            SELECT created, ch.channel FROM naap_auth.notification_channel AS ch
            WHERE ch.username = member.username AND ch.enabled AND ch.address IS NOT NULL
              AND 'notices' = ANY (ch.topics);
        END IF;
    END LOOP;
    RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION
    naap_auth.audit_target(naap_portfolio.audit_event),
    naap_auth.general_admin_activity(text, timestamptz, uuid, integer),
    naap_auth.system_notice_kind(text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION naap_auth.general_admin_activity(text, timestamptz, uuid, integer) TO naap_general_admin_api;
