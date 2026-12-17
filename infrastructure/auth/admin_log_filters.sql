-- Migração 0040: filtros e resumo nos Logs técnicos do administrador geral.
-- Com muitos acessos a lista crescia sem fim. A consulta passa a aceitar filtros (texto, resultado, área, canal e
-- período) e devolve, na primeira página, o total por resultado no recorte escolhido, para a tela mostrar contagens
-- e agrupar por dia. Só leitura, só administrador geral (require_general_admin, com a regra da senha provisória).

DROP FUNCTION naap_auth.general_admin_console_log(text, text, timestamptz, integer);

CREATE FUNCTION naap_auth.general_admin_console_log(session_digest text, kind text, before timestamptz,
                                                    max_rows integer, filters jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    cutoff timestamptz := coalesce(before, 'infinity');
    size integer := least(greatest(coalesce(max_rows, 50), 1), 201);
    f jsonb := coalesce(filters, '{}');
    since timestamptz := coalesce((f->>'since')::timestamptz, '-infinity');
    -- Texto da busca tratado como literal (sem curingas do usuário).
    pattern text := CASE WHEN nullif(btrim(f->>'q'), '') IS NULL THEN NULL
                         ELSE '%' || replace(replace(replace(lower(btrim(f->>'q')), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
    wanted text := nullif(f->>'result', '');
    area_wanted text := nullif(f->>'area', '');
    channel_wanted text := nullif(f->>'channel', '');
    items jsonb;
    summary jsonb;
BEGIN
    IF jsonb_typeof(f) <> 'object' OR char_length(coalesce(f->>'q', '')) > 100 THEN
        RAISE EXCEPTION 'Invalid filters' USING ERRCODE = '22023';
    END IF;

    IF kind = 'acessos' THEN
        CREATE TEMP TABLE log_rows ON COMMIT DROP AS
            SELECT e.event_id AS id, e.occurred_at AS at, e.username, a.display_name AS name, e.area,
                   e.outcome AS result, e.via, e.client_ip AS ip
            FROM naap_auth.login_event AS e
            LEFT JOIN naap_auth.credential AS c ON c.username = e.username
            LEFT JOIN naap_portfolio.account AS a ON (a.tenant_id, a.account_id) = (c.tenant_id, c.account_id)
            WHERE e.occurred_at >= since
              AND (area_wanted IS NULL OR e.area = area_wanted)
              AND (pattern IS NULL OR lower(coalesce(e.username, '')) LIKE pattern
                   OR lower(coalesce(a.display_name, '')) LIKE pattern OR lower(coalesce(e.client_ip, '')) LIKE pattern);
        items := (SELECT jsonb_agg(jsonb_build_object('id', id, 'at', at, 'username', username, 'name', name, 'area', area,
                                                      'outcome', result, 'via', via, 'ip', ip) ORDER BY at DESC)
                  FROM (SELECT * FROM log_rows WHERE at < cutoff AND (wanted IS NULL OR result = wanted)
                        ORDER BY at DESC LIMIT size) AS page);
    ELSIF kind = 'envios' THEN
        CREATE TEMP TABLE log_rows ON COMMIT DROP AS
            SELECT d.alert_id::text || ':' || d.channel AS id, coalesce(d.sent_at, d.next_attempt_at) AS at,
                   a.created_at, d.channel, d.status AS result, d.attempts, d.error, a.topic, a.title, a.username,
                   p.display_name AS name
            FROM naap_auth.alert_delivery AS d JOIN naap_auth.alert AS a USING (alert_id)
            LEFT JOIN naap_auth.credential AS c ON c.username = a.username
            LEFT JOIN naap_portfolio.account AS p ON (p.tenant_id, p.account_id) = (c.tenant_id, c.account_id)
            WHERE coalesce(d.sent_at, d.next_attempt_at) >= since
              AND (channel_wanted IS NULL OR d.channel = channel_wanted)
              AND (pattern IS NULL OR lower(a.title) LIKE pattern OR lower(a.username) LIKE pattern
                   OR lower(coalesce(p.display_name, '')) LIKE pattern OR lower(coalesce(d.error, '')) LIKE pattern);
        items := (SELECT jsonb_agg(jsonb_build_object('id', id, 'at', at, 'created_at', created_at, 'channel', channel,
                                                      'status', result, 'attempts', attempts, 'error', error, 'topic', topic,
                                                      'title', title, 'username', username, 'name', name) ORDER BY at DESC)
                  FROM (SELECT * FROM log_rows WHERE at < cutoff AND (wanted IS NULL OR result = wanted)
                        ORDER BY at DESC LIMIT size) AS page);
    ELSIF kind = 'administracao' THEN
        CREATE TEMP TABLE log_rows ON COMMIT DROP AS
            SELECT e.audit_id::text AS id, e.occurred_at AS at, e.action, e.outcome AS result, e.resource_type,
                   coalesce(who.display_name, CASE WHEN e.actor_service LIKE 'general-admin:%'
                                                   THEN 'Administração' ELSE e.actor_service END) AS actor_name,
                   target.display_name AS target, t.name AS group_name
            FROM naap_portfolio.audit_event AS e
            LEFT JOIN naap_portfolio.tenant AS t ON t.tenant_id = e.tenant_id
            LEFT JOIN naap_portfolio.account AS who ON who.account_id = coalesce(e.actor_account_id,
                CASE WHEN e.actor_service ~ '^general-admin:[0-9a-f-]{36}$' THEN substr(e.actor_service, 15)::uuid END)
            LEFT JOIN naap_portfolio.account AS target ON e.resource_type = 'account'
                 AND target.account_id = CASE WHEN e.resource_key ~ '^[0-9a-f-]{36}$' THEN e.resource_key::uuid END
            WHERE e.occurred_at >= since
              AND (e.tenant_id = actor.tenant_id OR e.actor_service LIKE 'general-admin:%' OR e.outcome <> 'success');
        IF pattern IS NOT NULL THEN
            DELETE FROM log_rows WHERE NOT (lower(action) LIKE pattern OR lower(coalesce(actor_name, '')) LIKE pattern
                                            OR lower(coalesce(target, '')) LIKE pattern
                                            OR lower(coalesce(group_name, '')) LIKE pattern);
        END IF;
        -- Resultado na tela: success = concluída, denied = negada, o resto = falhou.
        UPDATE log_rows SET result = 'failure' WHERE result NOT IN ('success', 'denied');
        items := (SELECT jsonb_agg(jsonb_build_object('id', id, 'at', at, 'action', action, 'outcome', result,
                                                      'resource_type', resource_type, 'actor', actor_name, 'target', target,
                                                      'group', group_name) ORDER BY at DESC)
                  FROM (SELECT * FROM log_rows WHERE at < cutoff AND (wanted IS NULL OR result = wanted)
                        ORDER BY at DESC LIMIT size) AS page);
    ELSE
        RAISE EXCEPTION 'Unknown log' USING ERRCODE = '22023';
    END IF;

    -- Resumo do recorte (sem o filtro de resultado, para as contagens servirem de atalho): total e por resultado.
    IF before IS NULL THEN
        summary := jsonb_build_object(
            'total', (SELECT count(*) FROM log_rows),
            'by_result', coalesce((SELECT jsonb_object_agg(result, n) FROM (
                SELECT result, count(*) AS n FROM log_rows GROUP BY result) AS r), '{}'));
    END IF;
    DROP TABLE log_rows;
    RETURN jsonb_build_object('items', coalesce(items, '[]'), 'summary', summary);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_console_log(text, text, timestamptz, integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_console_log(text, text, timestamptz, integer, jsonb)
    TO naap_general_admin_api;
