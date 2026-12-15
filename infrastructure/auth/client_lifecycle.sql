-- Migração 0024: arquivar, reativar e excluir clientes (municípios e entidades) pela Gestão.
-- Arquivar tira o cliente das carteiras e do monitor PNCP e guarda o histórico; reativar devolve às carteiras
-- de quem atendia no momento do arquivamento. Excluir é definitivo, só para cliente já arquivado: apaga o
-- cliente, as atribuições (inclusive o histórico), as anotações, as análises de balanço e os alertas do sino
-- ligados a ele. A senha do administrador e o nome digitado são conferidos pela API antes da exclusão.

ALTER TABLE naap_portfolio.municipality ADD COLUMN archived_at timestamptz;
ALTER TABLE naap_portfolio.organization ADD COLUMN archived_at timestamptz;

-- Nenhum caminho (Gestão, carteira do contador, importação) volta a usar um cliente arquivado.
CREATE FUNCTION naap_auth.reject_archived_client()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    IF TG_TABLE_NAME = 'municipality' THEN
        IF EXISTS (SELECT 1 FROM naap_portfolio.municipality
                   WHERE tenant_id = NEW.tenant_id AND ibge_code = NEW.ibge_code AND archived_at IS NOT NULL) THEN
            RAISE EXCEPTION 'Client archived' USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM naap_portfolio.municipality
               WHERE tenant_id = NEW.tenant_id AND ibge_code = NEW.municipality_code AND archived_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Client archived' USING ERRCODE = '55000';
    END IF;
    IF NEW.cnpj IS NOT NULL AND EXISTS (
        SELECT 1 FROM naap_portfolio.organization
        WHERE tenant_id = NEW.tenant_id AND cnpj = NEW.cnpj AND archived_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Client archived' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION naap_auth.reject_archived_client() FROM PUBLIC;

CREATE TRIGGER reject_archived_client BEFORE INSERT ON naap_portfolio.municipality
    FOR EACH ROW EXECUTE FUNCTION naap_auth.reject_archived_client();
CREATE TRIGGER reject_archived_client BEFORE INSERT ON naap_portfolio.organization
    FOR EACH ROW EXECUTE FUNCTION naap_auth.reject_archived_client();
CREATE TRIGGER reject_archived_client BEFORE INSERT ON naap_portfolio.assignment
    FOR EACH ROW EXECUTE FUNCTION naap_auth.reject_archived_client();

-- Alertas do sino que falam do cliente (o rótulo vem de portfolio_watchers: entidade, "entidade · município" ou município).
CREATE FUNCTION naap_auth.client_alert_match(label text, target_tenant uuid, city_code text, entity_cnpj text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT label IS NOT NULL AND EXISTS (
        SELECT 1 FROM naap_portfolio.municipality AS m
        LEFT JOIN naap_portfolio.organization AS o
          ON o.tenant_id = m.tenant_id AND o.municipality_code = m.ibge_code
         AND (entity_cnpj IS NULL OR o.cnpj = entity_cnpj)
        WHERE m.tenant_id = target_tenant AND m.ibge_code = city_code
          AND (CASE WHEN entity_cnpj IS NULL
                    THEN label = m.name OR label LIKE '% · ' || m.name OR label = o.name
                    ELSE label = o.name OR label = o.name || ' · ' || m.name END));
$function$;
REVOKE ALL ON FUNCTION naap_auth.client_alert_match(text, uuid, text, text) FROM PUBLIC;

-- O que muda se o cliente for arquivado ou excluído (mostrado antes de confirmar).
CREATE FUNCTION naap_auth.general_admin_client_impact(session_digest text, target_tenant uuid, city_code text,
                                                     entity_cnpj text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    city naap_portfolio.municipality;
    entity naap_portfolio.organization;
    archived timestamptz;
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO city FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND ibge_code = city_code;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
    END IF;
    IF entity_cnpj IS NOT NULL THEN
        SELECT * INTO entity FROM naap_portfolio.organization
        WHERE tenant_id = target_tenant AND municipality_code = city_code AND cnpj = entity_cnpj;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
        END IF;
    END IF;
    archived := CASE WHEN entity_cnpj IS NULL THEN city.archived_at ELSE entity.archived_at END;
    RETURN jsonb_build_object(
        'kind', CASE WHEN entity_cnpj IS NULL THEN 'municipality' ELSE 'entity' END,
        'ibge', city.ibge_code, 'cnpj', entity_cnpj, 'city', city.name,
        'name', CASE WHEN entity_cnpj IS NULL THEN city.name ELSE entity.name END,
        'archived_at', archived, 'city_archived', city.archived_at IS NOT NULL,
        'entities', CASE WHEN entity_cnpj IS NULL THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('cnpj', o.cnpj, 'name', o.name, 'archived_at', o.archived_at)
                             ORDER BY o.name, o.cnpj)
            FROM naap_portfolio.organization AS o
            WHERE o.tenant_id = target_tenant AND o.municipality_code = city_code), '[]'::jsonb) END,
        -- Ativo: quem tem o cliente na carteira agora. Arquivado: quem tinha quando foi arquivado (volta ao reativar).
        'people', coalesce((
            SELECT jsonb_agg(DISTINCT jsonb_build_object(
                       'name', a.display_name, 'username', c.username, 'enabled', c.enabled,
                       'scope', CASE WHEN s.cnpj IS NULL THEN 'municipality' ELSE 'entity' END))
            FROM naap_portfolio.assignment AS s
            JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
            JOIN naap_portfolio.account AS a ON a.tenant_id = s.tenant_id AND a.account_id = s.account_id
            WHERE s.tenant_id = target_tenant AND s.municipality_code = city_code
              AND (entity_cnpj IS NULL OR s.cnpj = entity_cnpj OR (archived IS NULL AND s.cnpj IS NULL))
              AND CASE WHEN archived IS NULL THEN s.revoked_at IS NULL ELSE s.revoked_at = archived END
        ), '[]'::jsonb),
        'assignment_history', (SELECT count(*) FROM naap_portfolio.assignment AS s
                               WHERE s.tenant_id = target_tenant AND s.municipality_code = city_code
                                 AND (entity_cnpj IS NULL OR s.cnpj = entity_cnpj)),
        'notes', (SELECT count(*) FROM naap_auth.portfolio_note AS n
                  WHERE n.tenant_id = target_tenant AND n.municipality_code = city_code
                    AND (entity_cnpj IS NULL OR n.cnpj = entity_cnpj)),
        'balances', (SELECT count(*) FROM naap_auth.balance_analysis AS b
                     WHERE b.tenant_id = target_tenant AND b.municipality_code = city_code
                       AND (entity_cnpj IS NULL OR b.cnpj = entity_cnpj)),
        'alerts', (SELECT count(*) FROM naap_auth.alert AS al
                   JOIN naap_auth.credential AS c ON c.username = al.username AND c.tenant_id = target_tenant
                   WHERE naap_auth.client_alert_match(al.client, target_tenant, city_code, entity_cnpj)),
        'backups', (SELECT count(*) FROM naap_auth.backup),
        'last_backup_at', (SELECT max(created_at) FROM naap_auth.backup));
END;
$function$;

-- Arquiva (archive = true) ou reativa (archive = false) um município inteiro ou uma entidade.
CREATE FUNCTION naap_auth.general_admin_client_status(session_digest text, target_tenant uuid, city_code text,
                                                     entity_cnpj text, archive boolean)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    city naap_portfolio.municipality;
    entity naap_portfolio.organization;
    stamp timestamptz := clock_timestamp();
    previous timestamptz;
    changed integer := 0;
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO city FROM naap_portfolio.municipality
    WHERE tenant_id = target_tenant AND ibge_code = city_code FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
    END IF;
    IF entity_cnpj IS NOT NULL THEN
        SELECT * INTO entity FROM naap_portfolio.organization
        WHERE tenant_id = target_tenant AND municipality_code = city_code AND cnpj = entity_cnpj FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
        END IF;
        IF city.archived_at IS NOT NULL THEN
            RAISE EXCEPTION 'Municipality archived' USING ERRCODE = '55000';
        END IF;
    END IF;
    previous := CASE WHEN entity_cnpj IS NULL THEN city.archived_at ELSE entity.archived_at END;
    IF archive = (previous IS NOT NULL) THEN
        RAISE EXCEPTION 'Client status unchanged' USING ERRCODE = '55000';
    END IF;

    IF archive THEN
        IF entity_cnpj IS NULL THEN
            UPDATE naap_portfolio.municipality SET archived_at = stamp
            WHERE tenant_id = target_tenant AND ibge_code = city_code;
            UPDATE naap_portfolio.organization SET archived_at = stamp, monitoring_enabled = false
            WHERE tenant_id = target_tenant AND municipality_code = city_code AND archived_at IS NULL;
        ELSE
            UPDATE naap_portfolio.organization SET archived_at = stamp, monitoring_enabled = false
            WHERE tenant_id = target_tenant AND cnpj = entity_cnpj;
        END IF;
        UPDATE naap_portfolio.assignment SET revoked_at = stamp
        WHERE tenant_id = target_tenant AND municipality_code = city_code AND revoked_at IS NULL
          AND (entity_cnpj IS NULL OR cnpj = entity_cnpj);
        GET DIAGNOSTICS changed = ROW_COUNT;
    ELSE
        IF entity_cnpj IS NULL THEN
            UPDATE naap_portfolio.municipality SET archived_at = NULL
            WHERE tenant_id = target_tenant AND ibge_code = city_code;
            -- Só voltam as entidades arquivadas junto com o município.
            UPDATE naap_portfolio.organization SET archived_at = NULL
            WHERE tenant_id = target_tenant AND municipality_code = city_code AND archived_at = previous;
        ELSE
            UPDATE naap_portfolio.organization SET archived_at = NULL
            WHERE tenant_id = target_tenant AND cnpj = entity_cnpj;
        END IF;
        -- Devolve às carteiras de quem atendia quando o cliente foi arquivado (novas atribuições; o histórico fica).
        INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
        SELECT DISTINCT s.tenant_id, s.account_id, s.municipality_code, s.cnpj
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
        WHERE s.tenant_id = target_tenant AND s.municipality_code = city_code AND s.revoked_at = previous
          AND (entity_cnpj IS NULL OR s.cnpj = entity_cnpj)
          AND (s.cnpj IS NULL OR o.archived_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM naap_portfolio.assignment AS x
                          WHERE x.tenant_id = s.tenant_id AND x.account_id = s.account_id
                            AND x.municipality_code = s.municipality_code AND x.cnpj IS NOT DISTINCT FROM s.cnpj
                            AND x.revoked_at IS NULL);
        GET DIAGNOSTICS changed = ROW_COUNT;
    END IF;

    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id,
            CASE WHEN archive THEN 'client.archived' ELSE 'client.restored' END, 'municipality',
            city_code || coalesce(':' || entity_cnpj, ''), 'success');
    RETURN jsonb_build_object('assignments', changed);
END;
$function$;

-- Exclusão definitiva de cliente arquivado. A API confere antes a senha do administrador.
CREATE FUNCTION naap_auth.general_admin_delete_client(session_digest text, target_tenant uuid, city_code text,
                                                     entity_cnpj text, typed_name text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    city naap_portfolio.municipality;
    entity naap_portfolio.organization;
    label text;
    cnpjs text[];
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO city FROM naap_portfolio.municipality
    WHERE tenant_id = target_tenant AND ibge_code = city_code FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
    END IF;
    IF entity_cnpj IS NULL THEN
        IF city.archived_at IS NULL THEN
            RAISE EXCEPTION 'Archive the client before deleting it' USING ERRCODE = '55000';
        END IF;
        label := city.name;
        SELECT coalesce(array_agg(cnpj), '{}') INTO cnpjs FROM naap_portfolio.organization
        WHERE tenant_id = target_tenant AND municipality_code = city_code;
    ELSE
        SELECT * INTO entity FROM naap_portfolio.organization
        WHERE tenant_id = target_tenant AND municipality_code = city_code AND cnpj = entity_cnpj FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
        END IF;
        IF entity.archived_at IS NULL THEN
            RAISE EXCEPTION 'Archive the client before deleting it' USING ERRCODE = '55000';
        END IF;
        label := entity.name;
        cnpjs := ARRAY[entity_cnpj];
    END IF;
    IF lower(regexp_replace(btrim(coalesce(typed_name, '')), '\s+', ' ', 'g'))
       <> lower(regexp_replace(btrim(label), '\s+', ' ', 'g')) THEN
        RAISE EXCEPTION 'Confirmation name mismatch' USING ERRCODE = '22023';
    END IF;

    DELETE FROM naap_auth.alert AS al
    USING naap_auth.credential AS c
    WHERE c.username = al.username AND c.tenant_id = target_tenant
      AND naap_auth.client_alert_match(al.client, target_tenant, city_code, entity_cnpj);
    DELETE FROM naap_auth.portfolio_note
    WHERE tenant_id = target_tenant AND municipality_code = city_code AND (entity_cnpj IS NULL OR cnpj = entity_cnpj);
    DELETE FROM naap_auth.balance_analysis
    WHERE tenant_id = target_tenant AND municipality_code = city_code AND (entity_cnpj IS NULL OR cnpj = entity_cnpj);
    DELETE FROM naap_portfolio.assignment
    WHERE tenant_id = target_tenant AND municipality_code = city_code AND (entity_cnpj IS NULL OR cnpj = entity_cnpj);
    DELETE FROM naap_portfolio.procurement_event AS e
    USING naap_portfolio.procurement AS p
    WHERE p.tenant_id = e.tenant_id AND p.pncp_control = e.pncp_control
      AND p.tenant_id = target_tenant AND p.organization_cnpj = ANY (cnpjs);
    DELETE FROM naap_portfolio.procurement WHERE tenant_id = target_tenant AND organization_cnpj = ANY (cnpjs);
    DELETE FROM naap_portfolio.collection_checkpoint WHERE tenant_id = target_tenant AND cnpj = ANY (cnpjs);
    DELETE FROM naap_portfolio.organization WHERE tenant_id = target_tenant AND cnpj = ANY (cnpjs);
    IF entity_cnpj IS NULL THEN
        DELETE FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND ibge_code = city_code;
    END IF;

    -- O cliente some do cadastro; o nome fica no próprio registro de auditoria.
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, 'client.deleted', 'deleted_client',
            left(city_code || coalesce(':' || entity_cnpj, '') || ' ' || label, 300), 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_client_impact(text, uuid, text, text),
    naap_auth.general_admin_client_status(text, uuid, text, text, boolean),
    naap_auth.general_admin_delete_client(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_client_impact(text, uuid, text, text),
    naap_auth.general_admin_client_status(text, uuid, text, text, boolean),
    naap_auth.general_admin_delete_client(text, uuid, text, text, text) TO naap_general_admin_api;

-- Diretório da Gestão: ativos como antes (as outras telas não mudam) e os arquivados à parte.
CREATE OR REPLACE FUNCTION naap_auth.operational_directory(session_digest text, target_tenant uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    IF target_tenant IS NULL THEN
        RETURN coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', t.tenant_id, 'name', t.name) ORDER BY t.name, t.tenant_id)
            FROM naap_portfolio.tenant AS t
            WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
        ), '[]');
    END IF;
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) OR NOT EXISTS (
        SELECT 1 FROM naap_portfolio.tenant WHERE tenant_id = target_tenant
    ) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'users', coalesce((
            SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', a.display_name,
                       'enabled', c.enabled) ORDER BY c.username)
            FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            WHERE c.tenant_id = target_tenant
        ), '[]'),
        'municipalities', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', name, 'ibge', ibge_code) ORDER BY name, ibge_code)
            FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND archived_at IS NULL
        ), '[]'),
        'entities', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', name, 'cnpj', cnpj,
                       'ibge', municipality_code) ORDER BY name, cnpj)
            FROM naap_portfolio.organization WHERE tenant_id = target_tenant AND archived_at IS NULL
        ), '[]'),
        'archived', jsonb_build_object(
            'municipalities', coalesce((
                SELECT jsonb_agg(jsonb_build_object('name', name, 'ibge', ibge_code, 'archived_at', archived_at)
                                 ORDER BY name, ibge_code)
                FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND archived_at IS NOT NULL
            ), '[]'),
            'entities', coalesce((
                SELECT jsonb_agg(jsonb_build_object('name', o.name, 'cnpj', o.cnpj, 'ibge', o.municipality_code,
                                                    'city', m.name, 'archived_at', o.archived_at)
                                 ORDER BY m.name, o.name, o.cnpj)
                FROM naap_portfolio.organization AS o
                JOIN naap_portfolio.municipality AS m ON m.tenant_id = o.tenant_id AND m.ibge_code = o.municipality_code
                WHERE o.tenant_id = target_tenant AND o.archived_at IS NOT NULL AND m.archived_at IS NULL
            ), '[]')),
        'assignments', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', a.assignment_id, 'username', c.username,
                       'ibge', a.municipality_code, 'cnpj', a.cnpj) ORDER BY c.username, a.municipality_code, a.cnpj)
            FROM naap_portfolio.assignment AS a JOIN naap_auth.credential AS c USING (tenant_id, account_id)
            WHERE a.tenant_id = target_tenant AND a.revoked_at IS NULL
        ), '[]')
    );
END;
$function$;

-- Monitor e alertas: entidade arquivada não gera alerta nem para quem atende o município inteiro.
CREATE OR REPLACE FUNCTION naap_auth.portfolio_watchers(entity_cnpj text, city_code text, entity_name text)
    RETURNS TABLE (username text, client text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT DISTINCT ON (c.username) c.username,
           coalesce(o.name, oc.name, nullif(btrim(entity_name), '') || ' · ' || m.name, m.name)
    FROM naap_portfolio.assignment AS s
    JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
    JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
    LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
    LEFT JOIN naap_portfolio.organization AS oc ON oc.tenant_id = s.tenant_id AND oc.cnpj = entity_cnpj
    WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
      AND (s.cnpj = entity_cnpj OR (s.cnpj IS NULL AND s.municipality_code = city_code))
      AND m.archived_at IS NULL AND oc.archived_at IS NULL
    ORDER BY c.username, s.cnpj IS NULL;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notifier_targets()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH active AS (
        SELECT s.tenant_id, s.municipality_code, s.cnpj, naap_auth.effective_preferences(c.username) AS p
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    ), purchases AS (
        SELECT * FROM active WHERE (p).publications OR (p).changes OR (p).deadlines
    ), cities AS (
        SELECT DISTINCT municipality_code AS code FROM purchases WHERE cnpj IS NULL
    )
    SELECT jsonb_build_object(
        'cities', coalesce((SELECT jsonb_agg(code ORDER BY code) FROM cities), '[]'::jsonb),
        'entities', coalesce((SELECT jsonb_agg(DISTINCT cnpj) FROM purchases
                              WHERE cnpj IS NOT NULL AND municipality_code NOT IN (SELECT code FROM cities)), '[]'::jsonb),
        'contracts', coalesce((
            SELECT jsonb_agg(DISTINCT coalesce(a.cnpj, o.cnpj))
            FROM active AS a
            LEFT JOIN naap_portfolio.organization AS o
              ON a.cnpj IS NULL AND o.tenant_id = a.tenant_id AND o.municipality_code = a.municipality_code
             AND o.archived_at IS NULL
            WHERE (a.p).contracts AND coalesce(a.cnpj, o.cnpj) IS NOT NULL), '[]'::jsonb));
$function$;

-- Contagens da visão geral e do Mapa de grupos só com clientes ativos.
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
                'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m
                                   WHERE m.tenant_id = t.tenant_id AND m.archived_at IS NULL),
                'entities', (SELECT count(*) FROM naap_portfolio.organization AS o
                             WHERE o.tenant_id = t.tenant_id AND o.archived_at IS NULL),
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

CREATE OR REPLACE FUNCTION naap_auth.general_admin_group_map(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'id', t.tenant_id,
            'name', t.name,
            'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m
                               WHERE m.tenant_id = t.tenant_id AND m.archived_at IS NULL),
            'entities', (SELECT count(*) FROM naap_portfolio.organization AS o
                         WHERE o.tenant_id = t.tenant_id AND o.archived_at IS NULL),
            'members', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'username', c.username, 'name', a.display_name, 'lead', c.team_lead,
                    'clients', coalesce((
                        SELECT jsonb_agg(jsonb_build_object('city', m.name, 'entity', o.name)
                                         ORDER BY m.name, o.name NULLS FIRST, g.assignment_id)
                        FROM naap_portfolio.assignment AS g
                        JOIN naap_portfolio.municipality AS m
                          ON (m.tenant_id, m.ibge_code) = (g.tenant_id, g.municipality_code)
                        LEFT JOIN naap_portfolio.organization AS o ON (o.tenant_id, o.cnpj) = (g.tenant_id, g.cnpj)
                        WHERE (g.tenant_id, g.account_id) = (c.tenant_id, c.account_id) AND g.revoked_at IS NULL
                    ), '[]'::jsonb)
                ) ORDER BY c.team_lead DESC, a.display_name, c.username)
                FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
                WHERE c.tenant_id = t.tenant_id AND c.enabled
                  AND NOT c.general_admin AND c.temporary_admin_until IS NULL
            ), '[]'::jsonb)
        ) ORDER BY t.name, t.tenant_id)
        FROM naap_portfolio.tenant AS t
        WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
    ), '[]'::jsonb);
END;
$function$;
