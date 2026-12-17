-- Painel do cliente da carteira (migração 0042). Ao abrir uma prefeitura ou entidade da carteira, a pessoa
-- vê as licitações e contratos que o monitor do PNCP gravou para ela; a consulta ao vivo fica na API.
-- Quem pode abrir: quem tem o cliente na própria carteira (município inteiro cobre as entidades dele), o
-- líder para clientes do próprio grupo e o diretor para os clientes da empresa e a carteira própria.
-- Aberto pelo município, mostra o município inteiro ou só as entidades que a pessoa acompanha nele.

-- O que a pessoa acompanha no município: o município inteiro (whole) ou só algumas entidades (cnpjs).
-- NULL quando nada daquele município está ao alcance dela.
CREATE FUNCTION naap_auth.member_client_reach(actor naap_auth.credential, city_code text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH reach AS (
        SELECT s.cnpj
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
        LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
        WHERE s.revoked_at IS NULL AND c.enabled AND m.archived_at IS NULL AND o.archived_at IS NULL
          AND s.municipality_code = city_code AND s.tenant_id = actor.tenant_id
          AND (s.account_id = actor.account_id OR actor.team_lead)
        UNION ALL
        SELECT k.cnpj FROM naap_auth.director_clients(actor.username) AS k
        WHERE k.municipality_code = city_code AND naap_auth.access_profile_of(actor) = 'diretor-financeiro'
    )
    SELECT CASE WHEN EXISTS (SELECT 1 FROM reach) THEN jsonb_build_object(
        'whole', EXISTS (SELECT 1 FROM reach WHERE cnpj IS NULL),
        'cnpjs', coalesce((SELECT jsonb_agg(DISTINCT cnpj) FROM reach WHERE cnpj IS NOT NULL), '[]'::jsonb)) END;
$function$;

CREATE FUNCTION naap_auth.member_client_panel(session_digest text, city_code text, entity_cnpj text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    now_ts timestamptz := clock_timestamp();
    targets jsonb;
    reach jsonb;
BEGIN
    IF city_code !~ '^[0-9]{7}$' OR (entity_cnpj IS NOT NULL AND entity_cnpj !~ '^[A-Z0-9]{12}[0-9]{2}$') THEN
        RAISE EXCEPTION 'Invalid client' USING ERRCODE = '22023';
    END IF;
    IF actor.temporary_admin_until IS NOT NULL OR NOT naap_auth.feature_allowed(actor.username, 'consulta-pncp') THEN
        RAISE EXCEPTION 'As licitações não estão liberadas para o seu perfil.' USING ERRCODE = '42501';
    END IF;
    reach := naap_auth.member_client_reach(actor, city_code);
    IF reach IS NULL OR (entity_cnpj IS NOT NULL AND NOT (reach->>'whole')::boolean AND NOT reach->'cnpjs' ? entity_cnpj) THEN
        RAISE EXCEPTION 'Este cliente não está na sua carteira.' USING ERRCODE = '42501';
    END IF;
    targets := naap_auth.notifier_targets();
    RETURN jsonb_build_object(
        'client', jsonb_build_object(
            'ibge', city_code,
            'city', (SELECT name FROM naap_portfolio.municipality WHERE ibge_code = city_code
                     ORDER BY tenant_id = actor.tenant_id DESC LIMIT 1),
            'cnpj', entity_cnpj,
            'entity', (SELECT name FROM naap_portfolio.organization WHERE cnpj = entity_cnpj
                       ORDER BY tenant_id = actor.tenant_id DESC LIMIT 1),
            'whole', entity_cnpj IS NULL AND (reach->>'whole')::boolean,
            'entities', coalesce((SELECT jsonb_agg(jsonb_build_object('cnpj', e.cnpj, 'name', e.name) ORDER BY e.name)
                                  FROM (SELECT DISTINCT ON (o.cnpj) o.cnpj, o.name FROM naap_portfolio.organization AS o
                                        WHERE o.municipality_code = city_code AND o.archived_at IS NULL
                                          AND ((reach->>'whole')::boolean OR reach->'cnpjs' ? o.cnpj)
                                          AND (o.tenant_id = actor.tenant_id OR naap_auth.access_profile_of(actor) = 'diretor-financeiro')
                                        ORDER BY o.cnpj, o.tenant_id = actor.tenant_id DESC) AS e), '[]'::jsonb)),
        -- O monitor consulta o cliente quando alguém que o acompanha tem notificações de licitação ligadas.
        'monitored', targets->'cities' ? city_code OR targets->'entities' ?| ARRAY(
                         SELECT jsonb_array_elements_text(CASE WHEN entity_cnpj IS NOT NULL THEN jsonb_build_array(entity_cnpj)
                                                               ELSE reach->'cnpjs' END)),
        'last_seen_at', (SELECT max(last_seen_at) FROM naap_auth.pncp_record),
        'records', coalesce((SELECT jsonb_agg(card ORDER BY stamp DESC) FROM (
            SELECT coalesce(r.updated_at, r.published_at, r.first_seen_at) AS stamp, jsonb_build_object(
                'kind', r.kind, 'control', r.control, 'cnpj', r.cnpj, 'title', left(r.title, 400),
                'organization', r.snapshot->>'organization', 'status', r.status,
                'modality', r.snapshot->>'modality', 'supplier', r.snapshot->>'supplier',
                'value', CASE WHEN r.snapshot->>'value' ~ '^-?[0-9]{1,15}(\.[0-9]{1,6})?$'
                              THEN (r.snapshot->>'value')::numeric END,
                'published_at', r.published_at, 'updated_at', r.updated_at, 'deadline_at', r.deadline_at,
                'link', CASE WHEN r.snapshot->>'link' ~ '^https://\S+$' THEN r.snapshot->>'link' END) AS card
            FROM naap_auth.pncp_record AS r
            WHERE (CASE WHEN entity_cnpj IS NOT NULL THEN r.cnpj = entity_cnpj
                        WHEN (reach->>'whole')::boolean THEN r.ibge = city_code
                        ELSE reach->'cnpjs' ? r.cnpj END)
              AND (coalesce(r.updated_at, r.published_at, r.first_seen_at) > now_ts - interval '120 days'
                   OR r.deadline_at > now_ts)
            ORDER BY stamp DESC LIMIT 300) AS x), '[]'::jsonb),
        'generated_at', now_ts);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.member_client_reach(naap_auth.credential, text),
    naap_auth.member_client_panel(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_client_panel(text, text, text) TO naap_portfolio_api;
