-- Alertas de licitação por cliente (migração 0043). A pessoa desliga os alertas de licitações e contratos
-- de uma prefeitura ou entidade específica sem desligar tudo. Desligar a prefeitura (município inteiro)
-- silencia também as entidades dela. O cliente continua na carteira e no painel; só os alertas param.

CREATE TABLE naap_auth.client_alert_mute (
    username text NOT NULL REFERENCES naap_auth.credential (username) ON DELETE CASCADE ON UPDATE CASCADE,
    municipality_code text NOT NULL CHECK (municipality_code ~ '^[0-9]{7}$'),
    cnpj text CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX client_alert_mute_key ON naap_auth.client_alert_mute (username, municipality_code, coalesce(cnpj, ''));
REVOKE ALL ON naap_auth.client_alert_mute FROM PUBLIC;

-- Quem recebe alerta de um registro do PNCP: portfolio_watchers sem quem silenciou aquele cliente.
CREATE FUNCTION naap_auth.alert_watchers(entity_cnpj text, city_code text, entity_name text)
    RETURNS TABLE (username text, client text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT w.username, w.client
    FROM naap_auth.portfolio_watchers(entity_cnpj, city_code, entity_name) AS w
    WHERE NOT EXISTS (
        SELECT 1 FROM naap_auth.client_alert_mute AS q
        WHERE q.username = w.username
          AND (q.cnpj = entity_cnpj
               OR (q.cnpj IS NULL AND q.municipality_code IN (
                       city_code,
                       (SELECT o.municipality_code FROM naap_portfolio.organization AS o WHERE o.cnpj = entity_cnpj LIMIT 1)))));
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notifier_ingest(records jsonb)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    rec record;
    previous naap_auth.pncp_record;
    watcher record;
    alert_topic text;
    dedupe text;
    headline text;
    detail text;
    raised integer := 0;
BEGIN
    FOR rec IN
        SELECT * FROM jsonb_to_recordset(records) AS r(kind text, control text, cnpj text, ibge text, title text,
            status text, published timestamptz, updated timestamptz, deadline timestamptz, summary text,
            link text, snapshot jsonb)
    LOOP
        SELECT * INTO previous FROM naap_auth.pncp_record WHERE kind = rec.kind AND control = rec.control FOR UPDATE;
        INSERT INTO naap_auth.pncp_record AS p
            (kind, control, cnpj, ibge, title, status, published_at, updated_at, deadline_at, snapshot)
        VALUES (rec.kind, rec.control, rec.cnpj, rec.ibge, rec.title, rec.status, rec.published, rec.updated,
                rec.deadline, rec.snapshot)
        ON CONFLICT (kind, control) DO UPDATE SET title = EXCLUDED.title, status = EXCLUDED.status,
            ibge = coalesce(EXCLUDED.ibge, p.ibge), published_at = EXCLUDED.published_at,
            updated_at = greatest(EXCLUDED.updated_at, p.updated_at), deadline_at = EXCLUDED.deadline_at,
            snapshot = EXCLUDED.snapshot, last_seen_at = clock_timestamp();

        alert_topic := NULL;
        IF previous.control IS NULL THEN
            IF rec.kind = 'compra' AND rec.published > clock_timestamp() - interval '3 days' THEN
                alert_topic := 'publications'; dedupe := 'pub:' || rec.control; headline := 'Nova licitação';
                detail := rec.summary;
            ELSIF rec.kind = 'contrato' AND rec.published > clock_timestamp() - interval '7 days' THEN
                alert_topic := 'contracts'; dedupe := 'ctr:' || rec.control; headline := 'Contrato publicado';
                detail := rec.summary;
            END IF;
        ELSIF rec.kind = 'compra' AND (
            previous.status IS DISTINCT FROM rec.status
            -- Ajustes nas primeiras horas após a publicação não contam como alteração.
            OR (rec.updated > previous.updated_at AND previous.first_seen_at < clock_timestamp() - interval '6 hours')
        ) THEN
            alert_topic := 'changes';
            dedupe := 'chg:' || rec.control || ':' || coalesce(rec.status, '') || ':' || coalesce(rec.updated::text, '');
            headline := CASE WHEN previous.status IS DISTINCT FROM rec.status
                             THEN 'Licitação ' || lower(coalesce(rec.status, 'atualizada')) ELSE 'Licitação alterada' END;
            detail := CASE WHEN previous.status IS DISTINCT FROM rec.status
                           THEN 'Situação: ' || coalesce(previous.status, '—') || ' → ' || coalesce(rec.status, '—') || ' · '
                           ELSE 'Retificação ou novos documentos no PNCP · ' END || rec.summary;
        END IF;
        CONTINUE WHEN alert_topic IS NULL;
        FOR watcher IN SELECT * FROM naap_auth.alert_watchers(rec.cnpj, rec.ibge, rec.snapshot->>'organization') LOOP
            IF naap_auth.raise_alert(watcher.username, alert_topic, dedupe, headline || ' · ' || watcher.client,
                                     detail, watcher.client, rec.link) THEN
                raised := raised + 1;
            END IF;
        END LOOP;
    END LOOP;
    RETURN raised;
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notifier_deadlines()
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    rec naap_auth.pncp_record;
    watcher record;
    raised integer := 0;
BEGIN
    FOR rec IN
        SELECT * FROM naap_auth.pncp_record
        WHERE kind = 'compra' AND deadline_at > clock_timestamp() AND deadline_at < clock_timestamp() + interval '7 days'
          AND coalesce(status, '') !~* '(revogad|anulad|suspens|deserta|fracassad|encerrad)'
    LOOP
        FOR watcher IN SELECT * FROM naap_auth.alert_watchers(rec.cnpj, rec.ibge, rec.snapshot->>'organization') LOOP
            CONTINUE WHEN rec.deadline_at > clock_timestamp()
                + make_interval(days => (naap_auth.effective_preferences(watcher.username)).deadline_days);
            IF naap_auth.raise_alert(watcher.username, 'deadlines',
                    'prazo:' || rec.control || ':' || (rec.deadline_at AT TIME ZONE 'America/Sao_Paulo')::date,
                    'Propostas encerram ' || to_char(rec.deadline_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
                        || ' · ' || watcher.client,
                    coalesce(rec.snapshot->>'summary', rec.title), watcher.client, rec.snapshot->>'link') THEN
                raised := raised + 1;
            END IF;
        END LOOP;
    END LOOP;
    RETURN raised;
END;
$function$;

-- Liga ou desliga os alertas de um cliente ao alcance da pessoa (mesma regra do painel do cliente).
CREATE FUNCTION naap_auth.member_client_alerts(session_digest text, city_code text, entity_cnpj text, wanted boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    reach jsonb;
BEGIN
    IF city_code !~ '^[0-9]{7}$' OR (entity_cnpj IS NOT NULL AND entity_cnpj !~ '^[A-Z0-9]{12}[0-9]{2}$') THEN
        RAISE EXCEPTION 'Invalid client' USING ERRCODE = '22023';
    END IF;
    IF actor.temporary_admin_until IS NOT NULL THEN
        RAISE EXCEPTION 'Este cliente não está na sua carteira.' USING ERRCODE = '42501';
    END IF;
    reach := naap_auth.member_client_reach(actor, city_code);
    IF reach IS NULL OR (entity_cnpj IS NOT NULL AND NOT (reach->>'whole')::boolean AND NOT reach->'cnpjs' ? entity_cnpj) THEN
        RAISE EXCEPTION 'Este cliente não está na sua carteira.' USING ERRCODE = '42501';
    END IF;
    IF wanted THEN
        DELETE FROM naap_auth.client_alert_mute
        WHERE username = actor.username AND municipality_code = city_code AND cnpj IS NOT DISTINCT FROM entity_cnpj;
    ELSE
        INSERT INTO naap_auth.client_alert_mute (username, municipality_code, cnpj)
        VALUES (actor.username, city_code, entity_cnpj) ON CONFLICT DO NOTHING;
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, CASE WHEN wanted THEN 'client_alerts.enabled' ELSE 'client_alerts.muted' END,
            'municipality', city_code || coalesce(':' || entity_cnpj, ''), 'success');
END;
$function$;

-- Clientes silenciados pela pessoa (para marcar na carteira).
CREATE FUNCTION naap_auth.member_client_mutes(session_digest text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(jsonb_build_object('ibge', q.municipality_code, 'cnpj', q.cnpj) ORDER BY q.created_at), '[]'::jsonb)
    FROM naap_auth.client_alert_mute AS q
    WHERE q.username = (naap_auth.require_member(session_digest)).username;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.member_client_panel(session_digest text, city_code text, entity_cnpj text)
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
            WHERE (CASE WHEN entity_cnpj IS NOT NULL THEN r.cnpj = entity_cnpj
                        WHEN (reach->>'whole')::boolean THEN r.ibge = city_code
                        ELSE reach->'cnpjs' ? r.cnpj END)
              AND (coalesce(r.updated_at, r.published_at, r.first_seen_at) > now_ts - interval '120 days'
                   OR r.deadline_at > now_ts)
            ORDER BY stamp DESC LIMIT 300) AS x), '[]'::jsonb),
        'generated_at', now_ts);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.alert_watchers(text, text, text), naap_auth.member_client_alerts(text, text, text, boolean),
    naap_auth.member_client_mutes(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_client_alerts(text, text, text, boolean), naap_auth.member_client_mutes(text)
    TO naap_portfolio_api;
