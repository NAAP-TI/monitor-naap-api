-- Carteira própria do diretor financeiro (migração 0041). Além dos clientes da empresa (carteiras dos
-- grupos), o diretor pode acompanhar outras prefeituras e entidades. Elas ficam na Diretoria, atribuídas só
-- a ele: entram no painel, nos prazos, na situação fiscal e nos alertas dele, mas não viram "clientes da
-- empresa" para os outros diretores, nem aparecem nos grupos.

-- A Diretoria passa a ter clientes, mas só pelo próprio diretor (Minha carteira). A administração geral
-- continua sem cadastrar nem atribuir clientes ali.
CREATE OR REPLACE FUNCTION naap_auth.reject_directorate_client()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    IF NEW.tenant_id = naap_auth.directorate_tenant() AND session_user = 'naap_general_admin_api' THEN
        RAISE EXCEPTION 'The directorate has no clients' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;

-- Clientes da empresa: carteiras dos grupos de trabalho (a carteira própria dos diretores fica fora).
CREATE OR REPLACE FUNCTION naap_auth.company_clients()
    RETURNS TABLE (tenant_id uuid, group_name text, municipality_code text, city text, cnpj text, entity text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT DISTINCT s.tenant_id, t.name, s.municipality_code, m.name, s.cnpj, o.name
    FROM naap_portfolio.assignment AS s
    JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
    JOIN naap_portfolio.tenant AS t ON t.tenant_id = s.tenant_id
    JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
    LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
    WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
      AND NOT t.directorate AND m.archived_at IS NULL AND o.archived_at IS NULL;
$function$;

-- Carteiras próprias dos diretores (uma linha por cliente e diretor).
CREATE FUNCTION naap_auth.directorate_clients()
    RETURNS TABLE (username text, municipality_code text, city text, cnpj text, entity text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT c.username, s.municipality_code, m.name, s.cnpj, o.name
    FROM naap_portfolio.assignment AS s
    JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
    JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
    LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
    WHERE s.tenant_id = naap_auth.directorate_tenant() AND s.revoked_at IS NULL
      AND c.enabled AND c.staff_profile = 'diretor-financeiro'
      AND m.archived_at IS NULL AND o.archived_at IS NULL;
$function$;

-- O que um diretor acompanha: clientes da empresa + a carteira dele ("Minha carteira").
CREATE FUNCTION naap_auth.director_clients(target text)
    RETURNS TABLE (tenant_id uuid, group_name text, municipality_code text, city text, cnpj text, entity text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT * FROM naap_auth.company_clients()
    UNION
    SELECT naap_auth.directorate_tenant(), 'Minha carteira', k.municipality_code, k.city, k.cnpj, k.entity
    FROM naap_auth.directorate_clients() AS k WHERE k.username = target;
$function$;

-- Alertas: quem tem o cliente na carteira recebe (inclusive o diretor, pela carteira própria); os diretores
-- recebem também os clientes dos grupos, mas não a carteira própria de outro diretor.
CREATE OR REPLACE FUNCTION naap_auth.portfolio_watchers(entity_cnpj text, city_code text, entity_name text)
    RETURNS TABLE (username text, client text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH matches AS (
        SELECT c.username, s.cnpj IS NULL AS whole_city, s.tenant_id = naap_auth.directorate_tenant() AS own,
               coalesce(o.name, oc.name, nullif(btrim(entity_name), '') || ' · ' || m.name, m.name) AS client
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
        LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
        LEFT JOIN naap_portfolio.organization AS oc ON oc.tenant_id = s.tenant_id AND oc.cnpj = entity_cnpj
        WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND (s.cnpj = entity_cnpj OR (s.cnpj IS NULL AND s.municipality_code = city_code))
          AND m.archived_at IS NULL AND oc.archived_at IS NULL
    ), everyone AS (
        SELECT username, whole_city, client FROM matches
        UNION ALL
        SELECT d.username, m.whole_city, m.client
        FROM naap_auth.company_directors() AS d(username), matches AS m
        WHERE NOT m.own
    )
    SELECT DISTINCT ON (username) username, client FROM everyone ORDER BY username, whole_city, client;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.member_bid_panorama(session_digest text, item_limit integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    now_ts timestamptz := clock_timestamp();
    cap integer := least(greatest(coalesce(item_limit, 12), 1), 200);
BEGIN
    IF naap_auth.access_profile_of(actor) <> 'diretor-financeiro' THEN
        RAISE EXCEPTION 'O panorama da empresa é do perfil de diretor financeiro.' USING ERRCODE = '42501';
    END IF;
    RETURN (
        WITH scope AS (
            SELECT * FROM naap_auth.director_clients(actor.username)
        ), hits AS (
            SELECT r.kind, r.control, r.cnpj, r.ibge, r.title, r.status, r.published_at, r.deadline_at, r.snapshot,
                   coalesce(r.published_at, r.first_seen_at) AS seen_at,
                   min(sc.city) AS city, min(sc.municipality_code) AS city_code,
                   array_agg(DISTINCT sc.group_name ORDER BY sc.group_name) AS groups
            FROM naap_auth.pncp_record AS r
            JOIN scope AS sc ON sc.cnpj = r.cnpj OR (sc.cnpj IS NULL AND sc.municipality_code = r.ibge)
            WHERE coalesce(r.published_at, r.first_seen_at) > now_ts - interval '90 days' OR r.deadline_at > now_ts
            GROUP BY r.kind, r.control
        ), cards AS (
            SELECT h.*, jsonb_build_object(
                       'kind', h.kind, 'control', h.control, 'title', left(h.title, 240),
                       'organization', h.snapshot->>'organization', 'city', h.city, 'groups', to_jsonb(h.groups),
                       'status', h.status, 'modality', h.snapshot->>'modality', 'supplier', h.snapshot->>'supplier',
                       'value', CASE WHEN h.snapshot->>'value' ~ '^-?[0-9]{1,15}(\.[0-9]{1,6})?$'
                                     THEN (h.snapshot->>'value')::numeric END,
                       'published_at', h.published_at, 'deadline_at', h.deadline_at,
                       'link', CASE WHEN h.snapshot->>'link' ~ '^https://\S+$' THEN h.snapshot->>'link' END) AS card
            FROM hits AS h
        ), cities AS (
            SELECT sc.municipality_code AS code, min(sc.city) AS name,
                   array_agg(DISTINCT sc.group_name ORDER BY sc.group_name) AS groups,
                   count(DISTINCT sc.cnpj) AS entities, bool_or(sc.cnpj IS NULL) AS whole_city
            FROM scope AS sc GROUP BY sc.municipality_code
        )
        SELECT jsonb_build_object(
            'scope', jsonb_build_object(
                'groups', (SELECT count(DISTINCT tenant_id) FROM scope WHERE tenant_id <> naap_auth.directorate_tenant()),
                'own', (SELECT count(*) FROM scope WHERE tenant_id = naap_auth.directorate_tenant()),
                'municipalities', (SELECT count(*) FROM cities),
                'entities', (SELECT count(DISTINCT cnpj) FROM scope)),
            'kpis', jsonb_build_object(
                'closing_7d', (SELECT count(*) FROM hits WHERE kind = 'compra'
                               AND deadline_at > now_ts AND deadline_at <= now_ts + interval '7 days'),
                'open', (SELECT count(*) FROM hits WHERE kind = 'compra' AND deadline_at > now_ts),
                'published_7d', (SELECT count(*) FROM hits WHERE kind = 'compra' AND seen_at > now_ts - interval '7 days'),
                'contracts_30d', (SELECT count(*) FROM hits WHERE kind = 'contrato' AND seen_at > now_ts - interval '30 days')),
            'closing', coalesce((SELECT jsonb_agg(card ORDER BY deadline_at) FROM (
                SELECT card, deadline_at FROM cards WHERE kind = 'compra' AND deadline_at > now_ts
                ORDER BY deadline_at LIMIT cap) AS x), '[]'::jsonb),
            'recent', coalesce((SELECT jsonb_agg(card ORDER BY seen_at DESC) FROM (
                SELECT card, seen_at FROM cards WHERE kind = 'compra' AND seen_at > now_ts - interval '30 days'
                ORDER BY seen_at DESC LIMIT cap) AS x), '[]'::jsonb),
            'contracts', coalesce((SELECT jsonb_agg(card ORDER BY seen_at DESC) FROM (
                SELECT card, seen_at FROM cards WHERE kind = 'contrato' AND seen_at > now_ts - interval '30 days'
                ORDER BY seen_at DESC LIMIT cap) AS x), '[]'::jsonb),
            'cities', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'code', c.code, 'name', c.name, 'groups', to_jsonb(c.groups), 'whole_city', c.whole_city,
                    'entities', c.entities, 'open', c.open, 'purchases_30d', c.purchases, 'contracts_30d', c.contracts)
                    ORDER BY c.open DESC, c.purchases DESC, c.name)
                FROM (SELECT ci.*,
                             (SELECT count(*) FROM hits WHERE city_code = ci.code AND kind = 'compra' AND deadline_at > now_ts) AS open,
                             (SELECT count(*) FROM hits WHERE city_code = ci.code AND kind = 'compra'
                              AND seen_at > now_ts - interval '30 days') AS purchases,
                             (SELECT count(*) FROM hits WHERE city_code = ci.code AND kind = 'contrato'
                              AND seen_at > now_ts - interval '30 days') AS contracts
                      FROM cities AS ci) AS c), '[]'::jsonb),
            'monitor', jsonb_build_object('last_seen_at', (SELECT max(last_seen_at) FROM naap_auth.pncp_record)),
            'generated_at', now_ts));
END;
$function$;

-- Situação fiscal: o monitor também consulta os municípios das carteiras próprias dos diretores.
CREATE OR REPLACE FUNCTION naap_auth.fiscal_targets()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(DISTINCT code), '[]'::jsonb)
    FROM (SELECT municipality_code AS code FROM naap_auth.company_clients()
          UNION SELECT municipality_code FROM naap_auth.directorate_clients()) AS x;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.fiscal_housekeeping()
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    DELETE FROM naap_fiscal.cauc_change WHERE created_at < clock_timestamp() - interval '400 days';
    DELETE FROM naap_fiscal.siconfi_extract AS e
    WHERE NOT EXISTS (SELECT 1 FROM naap_auth.company_clients() AS k WHERE k.municipality_code = e.ibge)
      AND NOT EXISTS (SELECT 1 FROM naap_auth.directorate_clients() AS k WHERE k.municipality_code = e.ibge)
      AND e.fetched_at < clock_timestamp() - interval '30 days';
$function$;

CREATE OR REPLACE FUNCTION naap_auth.member_fiscal_overview(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    scope jsonb;
    company boolean := actor.temporary_admin_until IS NOT NULL
                       OR naap_auth.access_profile_of(actor) = 'diretor-financeiro';
BEGIN
    IF actor.temporary_admin_until IS NULL AND NOT naap_auth.feature_allowed(actor.username, 'situacao-fiscal') THEN
        RAISE EXCEPTION 'A situação fiscal não está liberada para o seu perfil.' USING ERRCODE = '42501';
    END IF;
    IF company AND actor.temporary_admin_until IS NULL THEN
        -- Diretor: clientes da empresa e a carteira própria (migração 0041).
        SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'groups', groups)), '[]'::jsonb)
        INTO scope
        FROM (SELECT municipality_code AS code, min(city) AS name,
                     to_jsonb(array_agg(DISTINCT group_name ORDER BY group_name)) AS groups
              FROM naap_auth.director_clients(actor.username) GROUP BY municipality_code) AS x;
    ELSIF company THEN
        scope := naap_auth.fiscal_company_scope();
    ELSE
        SELECT coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'groups', jsonb_build_array(x.grp))),
                        '[]'::jsonb)
        INTO scope
        FROM (SELECT DISTINCT s.municipality_code AS code, m.name, t.name AS grp
              FROM naap_portfolio.assignment AS s
              JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
              JOIN naap_portfolio.tenant AS t ON t.tenant_id = s.tenant_id
              LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
              WHERE s.tenant_id = actor.tenant_id AND s.account_id = actor.account_id AND s.revoked_at IS NULL
                AND m.archived_at IS NULL AND o.archived_at IS NULL) AS x;
    END IF;
    RETURN naap_auth.fiscal_overview(scope) || jsonb_build_object('scope', CASE WHEN company THEN 'empresa' ELSE 'carteira' END);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.directorate_clients(), naap_auth.director_clients(text) FROM PUBLIC;
