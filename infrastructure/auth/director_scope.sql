-- Área do diretor financeiro (migração 0031). O diretor não tem carteira: acompanha as licitações e os
-- contratos de todos os clientes atendidos pela empresa, ou seja, de todas as carteiras ativas de todos
-- os grupos. Quem decide o que é "cliente da empresa" continua sendo o cadastro dos contadores e líderes:
-- cliente novo em qualquer carteira entra no monitor e nos alertas do diretor; cliente arquivado sai.

-- Clientes ativos da empresa (todas as carteiras, todos os grupos).
CREATE FUNCTION naap_auth.company_clients()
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
      AND m.archived_at IS NULL AND o.archived_at IS NULL;
$function$;

CREATE FUNCTION naap_auth.company_directors()
    RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT username FROM naap_auth.credential
    WHERE staff_profile = 'diretor-financeiro' AND enabled AND NOT general_admin AND temporary_admin_until IS NULL;
$function$;

-- Quem recebe o alerta de um registro do PNCP: as carteiras que atendem o órgão e, se algum grupo
-- atende, também o diretor financeiro. raise_alert ainda confere a função e as preferências de cada um.
CREATE OR REPLACE FUNCTION naap_auth.portfolio_watchers(entity_cnpj text, city_code text, entity_name text)
    RETURNS TABLE (username text, client text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH matches AS (
        SELECT c.username, s.cnpj IS NULL AS whole_city,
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
    )
    SELECT DISTINCT ON (username) username, client FROM everyone ORDER BY username, whole_city, client;
$function$;

-- O que o monitor consulta no PNCP: carteiras ativas segundo as preferências de quem as atende e,
-- para cada diretor com alertas de licitação, todos os clientes da empresa segundo as preferências dele.
CREATE OR REPLACE FUNCTION naap_auth.notifier_targets()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH active AS (
        SELECT s.tenant_id, s.municipality_code, s.cnpj, naap_auth.effective_preferences(c.username) AS p
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
        UNION ALL
        SELECT k.tenant_id, k.municipality_code, k.cnpj, naap_auth.effective_preferences(d.username)
        FROM naap_auth.company_directors() AS d(username), naap_auth.company_clients() AS k
        WHERE naap_auth.feature_allowed(d.username, 'alertas-licitacoes')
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

-- Panorama de licitações da empresa para o painel do diretor, só com o que o monitor gravou.
-- item_limit: tamanho das listas (12 no painel; até 200 na página Prazos e contratos).
CREATE FUNCTION naap_auth.member_bid_panorama(session_digest text, item_limit integer)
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
            SELECT * FROM naap_auth.company_clients()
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
                'groups', (SELECT count(DISTINCT tenant_id) FROM scope),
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

REVOKE ALL ON FUNCTION naap_auth.company_clients(), naap_auth.company_directors(),
    naap_auth.member_bid_panorama(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_bid_panorama(text, integer) TO naap_portfolio_api;
