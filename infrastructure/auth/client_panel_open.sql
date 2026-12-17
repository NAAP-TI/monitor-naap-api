-- Painel do cliente para todos os perfis (migração 0044). Clicar no cliente da carteira abre o painel
-- mesmo sem Licitações liberada: a tela mostra o que a pessoa tem (situação fiscal/CAUC, licitações) e,
-- no futuro, outras fontes por município (e-CAC). As licitações só vêm com a função consulta-pncp.

CREATE OR REPLACE FUNCTION naap_auth.member_client_panel(session_digest text, city_code text, entity_cnpj text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    now_ts timestamptz := clock_timestamp();
    targets jsonb;
    reach jsonb;
    bids boolean;
BEGIN
    IF city_code !~ '^[0-9]{7}$' OR (entity_cnpj IS NOT NULL AND entity_cnpj !~ '^[A-Z0-9]{12}[0-9]{2}$') THEN
        RAISE EXCEPTION 'Invalid client' USING ERRCODE = '22023';
    END IF;
    IF actor.temporary_admin_until IS NOT NULL THEN
        RAISE EXCEPTION 'Este cliente não está na sua carteira.' USING ERRCODE = '42501';
    END IF;
    bids := naap_auth.feature_allowed(actor.username, 'consulta-pncp');
    reach := naap_auth.member_client_reach(actor, city_code);
    IF reach IS NULL OR (entity_cnpj IS NOT NULL AND NOT (reach->>'whole')::boolean AND NOT reach->'cnpjs' ? entity_cnpj) THEN
        RAISE EXCEPTION 'Este cliente não está na sua carteira.' USING ERRCODE = '42501';
    END IF;
    targets := naap_auth.notifier_targets();
    RETURN jsonb_build_object(
        'bids', bids,
        'fiscal', naap_auth.feature_allowed(actor.username, 'situacao-fiscal'),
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
        'muted', EXISTS (SELECT 1 FROM naap_auth.client_alert_mute AS q
                         WHERE q.username = actor.username AND q.municipality_code = city_code
                           AND (q.cnpj IS NULL OR q.cnpj IS NOT DISTINCT FROM entity_cnpj)),
        'muted_by_city', entity_cnpj IS NOT NULL AND EXISTS (
                         SELECT 1 FROM naap_auth.client_alert_mute AS q
                         WHERE q.username = actor.username AND q.municipality_code = city_code AND q.cnpj IS NULL),
        'records', coalesce((SELECT jsonb_agg(card ORDER BY stamp DESC) FROM (
            SELECT coalesce(r.updated_at, r.published_at, r.first_seen_at) AS stamp, jsonb_build_object(
                'kind', r.kind, 'control', r.control, 'cnpj', r.cnpj, 'title', left(r.title, 400),
                'organization', r.snapshot->>'organization', 'status', r.status,
                'modality', r.snapshot->>'modality', 'supplier', r.snapshot->>'supplier', 'sphere', r.snapshot->>'sphere',
                'value', CASE WHEN r.snapshot->>'value' ~ '^-?[0-9]{1,15}(\.[0-9]{1,6})?$'
                              THEN (r.snapshot->>'value')::numeric END,
                'published_at', r.published_at, 'updated_at', r.updated_at, 'deadline_at', r.deadline_at,
                'link', CASE WHEN r.snapshot->>'link' ~ '^https://\S+$' THEN r.snapshot->>'link' END) AS card
            FROM naap_auth.pncp_record AS r
            WHERE bids AND (CASE WHEN entity_cnpj IS NOT NULL THEN r.cnpj = entity_cnpj
                        WHEN (reach->>'whole')::boolean THEN r.ibge = city_code
                        ELSE reach->'cnpjs' ? r.cnpj END)
              AND (coalesce(r.updated_at, r.published_at, r.first_seen_at) > now_ts - interval '120 days'
                   OR r.deadline_at > now_ts)
            ORDER BY stamp DESC LIMIT 300) AS x), '[]'::jsonb),
        'generated_at', now_ts);
END;
$function$;
