-- Migração 0045: Atividade das equipes com filtros e separação por pessoa.
-- 1. general_admin_activity (usada também na visão da operação) passa a marcar o diretor financeiro como
--    'diretor' (antes aparecia como contador).
-- 2. general_admin_activity_search: mesma origem (ações de contadores, líderes e diretores, sem a administração),
--    com filtros de grupo, pessoa, assunto, busca e período. A primeira página traz o resumo do recorte: pessoas
--    com a quantidade de ações e a última ação, e a contagem por assunto, para a tela separar por pessoa.

CREATE OR REPLACE FUNCTION naap_auth.activity_role(c naap_auth.credential)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT CASE WHEN c.staff_profile = 'diretor-financeiro' THEN 'diretor' WHEN c.team_lead THEN 'lider' ELSE 'contador' END;
$function$;

-- Assunto da ação, pelo prefixo (portfolio.self_assigned -> carteira).
CREATE OR REPLACE FUNCTION naap_auth.activity_area(action text)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT CASE split_part(action, '.', 1)
        WHEN 'portfolio' THEN 'carteira' WHEN 'portfolio_note' THEN 'carteira' WHEN 'client_alerts' THEN 'carteira'
        WHEN 'balance' THEN 'balancos'
        WHEN 'notes' THEN 'notas' WHEN 'note_template' THEN 'notas'
        WHEN 'notice' THEN 'avisos'
        WHEN 'request' THEN 'solicitacoes'
        WHEN 'routine' THEN 'rotinas'
        WHEN 'suggestion' THEN 'sugestoes'
        WHEN 'account' THEN 'conta' WHEN 'notification_settings' THEN 'conta' WHEN 'notification_preferences' THEN 'conta'
        ELSE 'outros' END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_activity(session_digest text, before timestamptz,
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
            'role', naap_auth.activity_role(c),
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

CREATE FUNCTION naap_auth.general_admin_activity_search(session_digest text, before timestamptz, page_size integer,
                                                        filters jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    size integer := least(greatest(coalesce(page_size, 50), 1), 200);
    f jsonb := coalesce(filters, '{}');
    target_group uuid := nullif(f->>'group', '')::uuid;
    person text := nullif(f->>'user', '');
    area_wanted text := nullif(f->>'area', '');
    since timestamptz := coalesce((f->>'since')::timestamptz, '-infinity');
    pattern text := CASE WHEN nullif(btrim(f->>'q'), '') IS NULL THEN NULL
                         ELSE '%' || replace(replace(replace(lower(btrim(f->>'q')), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
    rows jsonb;
    more boolean := false;
    summary jsonb;
BEGIN
    IF jsonb_typeof(f) <> 'object' OR char_length(coalesce(f->>'q', '')) > 100 THEN
        RAISE EXCEPTION 'Invalid filters' USING ERRCODE = '22023';
    END IF;
    IF target_group IS NOT NULL AND NOT naap_auth.operational_group(target_group, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;

    CREATE TEMP TABLE activity_rows ON COMMIT DROP AS
        SELECT e.audit_id AS id, e.occurred_at AS at, e.action, e.outcome, t.name AS group_name, t.tenant_id AS group_id,
               a.display_name AS actor_name, c.username, naap_auth.activity_role(c) AS role,
               naap_auth.audit_target(e) AS target, naap_auth.activity_area(e.action) AS area
        FROM naap_portfolio.audit_event AS e
        JOIN naap_auth.credential AS c ON c.tenant_id = e.tenant_id AND c.account_id = e.actor_account_id
        JOIN naap_portfolio.account AS a ON a.tenant_id = e.tenant_id AND a.account_id = e.actor_account_id
        JOIN naap_portfolio.tenant AS t ON t.tenant_id = e.tenant_id
        WHERE NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND naap_auth.operational_group(e.tenant_id, actor.tenant_id)
          AND (target_group IS NULL OR e.tenant_id = target_group)
          AND e.occurred_at >= since;
    IF pattern IS NOT NULL THEN
        DELETE FROM activity_rows WHERE NOT (lower(coalesce(actor_name, '')) LIKE pattern OR lower(username) LIKE pattern
                                             OR lower(coalesce(target, '')) LIKE pattern
                                             OR lower(action) LIKE pattern OR lower(group_name) LIKE pattern);
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', id, 'at', at, 'action', action, 'outcome', outcome, 'group', group_name, 'group_id', group_id,
               'actor', actor_name, 'username', username, 'role', role, 'target', target, 'area', area) ORDER BY at DESC), '[]')
    INTO rows
    FROM (SELECT * FROM activity_rows
          WHERE (person IS NULL OR username = person) AND (area_wanted IS NULL OR area = area_wanted)
            AND (before IS NULL OR at < before)
          ORDER BY at DESC LIMIT size + 1) AS page;
    IF jsonb_array_length(rows) > size THEN
        rows := rows - size;
        more := true;
    END IF;

    -- Resumo na primeira página: pessoas (respeitam o assunto escolhido) e assuntos (respeitam a pessoa escolhida).
    IF before IS NULL THEN
        summary := jsonb_build_object(
            'people', coalesce((SELECT jsonb_agg(p ORDER BY (p->>'last_at')::timestamptz DESC) FROM (
                SELECT jsonb_build_object('username', username, 'name', max(actor_name), 'role', max(role),
                                          'group', max(group_name), 'count', count(*), 'last_at', max(at)) AS p
                FROM activity_rows WHERE area_wanted IS NULL OR area = area_wanted
                GROUP BY username) AS people), '[]'),
            'areas', coalesce((SELECT jsonb_object_agg(area, n) FROM (
                SELECT area, count(*) AS n FROM activity_rows WHERE person IS NULL OR username = person
                GROUP BY area) AS areas), '{}'),
            'total', (SELECT count(*) FROM activity_rows
                      WHERE (person IS NULL OR username = person) AND (area_wanted IS NULL OR area = area_wanted)));
    END IF;
    DROP TABLE activity_rows;
    RETURN jsonb_build_object('items', rows, 'more', more, 'summary', summary);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.activity_role(naap_auth.credential), naap_auth.activity_area(text),
    naap_auth.general_admin_activity_search(text, timestamptz, integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_activity_search(text, timestamptz, integer, jsonb)
    TO naap_general_admin_api;
