-- Migração 0011: notificações da carteira.
-- O monitor da API consulta o PNCP para os clientes das carteiras, grava os registros públicos em
-- naap_auth.pncp_record e gera alertas por pessoa (sino) com fila de envio por canal externo
-- (e-mail, Telegram, Slack, WhatsApp). Avisos internos e solicitações também geram alertas.

\getenv auth_db_password NAAP_AUTH_DB_PASSWORD
\getenv mvp_db_password NAAP_MVP_ROLE_PASSWORD
CREATE ROLE naap_notifier LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
SELECT format('ALTER ROLE naap_notifier PASSWORD %L', encode(sha256(convert_to(
    'naap-notifier-v1:' || :'auth_db_password' || ':' || :'mvp_db_password', 'UTF8')), 'hex')) \gexec
\unset auth_db_password
\unset mvp_db_password
GRANT USAGE ON SCHEMA naap_auth TO naap_notifier;

-- Substituída por naap_auth.notification_settings (preferências + canais).
DROP FUNCTION naap_auth.notification_preferences(text, jsonb);

ALTER TABLE naap_auth.notification_preference
    ADD COLUMN contracts boolean NOT NULL DEFAULT false,
    ADD COLUMN notices boolean NOT NULL DEFAULT true,
    ADD COLUMN requests boolean NOT NULL DEFAULT true,
    ADD COLUMN deadline_days smallint NOT NULL DEFAULT 2 CHECK (deadline_days BETWEEN 1 AND 7),
    ADD COLUMN paused boolean NOT NULL DEFAULT false;

CREATE TABLE naap_auth.notification_channel (
    username text NOT NULL REFERENCES naap_auth.credential,
    channel text NOT NULL CHECK (channel IN ('email', 'telegram', 'slack', 'whatsapp')),
    address text CHECK (char_length(address) BETWEEN 3 AND 254),
    enabled boolean NOT NULL DEFAULT false,
    topics text[] NOT NULL DEFAULT ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests'],
    link_code text UNIQUE CHECK (link_code ~ '^[A-Za-z0-9_-]{16,64}$'),
    link_expires_at timestamptz,
    last_sent_at timestamptz,
    last_error text CHECK (char_length(last_error) <= 300),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (username, channel),
    CHECK (topics <@ ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests']),
    CHECK (NOT enabled OR address IS NOT NULL)
);

-- Dados públicos do PNCP vistos pelo monitor (compras e contratos), compartilhados por todos os grupos.
CREATE TABLE naap_auth.pncp_record (
    kind text NOT NULL CHECK (kind IN ('compra', 'contrato')),
    control text NOT NULL CHECK (char_length(control) BETWEEN 1 AND 120),
    cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    ibge text CHECK (ibge ~ '^[0-9]{7}$'),
    title text NOT NULL,
    status text,
    published_at timestamptz,
    updated_at timestamptz,
    deadline_at timestamptz,
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (kind, control)
);
CREATE INDEX pncp_record_deadline ON naap_auth.pncp_record (deadline_at) WHERE kind = 'compra';
CREATE INDEX pncp_record_seen ON naap_auth.pncp_record (last_seen_at);

CREATE TABLE naap_auth.alert (
    alert_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    username text NOT NULL REFERENCES naap_auth.credential,
    topic text NOT NULL CHECK (topic IN ('publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests', 'test')),
    dedupe_key text NOT NULL CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 1000),
    client text CHECK (char_length(client) <= 200),
    link text CHECK (char_length(link) <= 500 AND (link ~ '^https://\S+$' OR link ~ '^/[a-z/-]*$')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    read_at timestamptz,
    UNIQUE (username, dedupe_key)
);
CREATE INDEX alert_feed ON naap_auth.alert (username, created_at DESC);

CREATE TABLE naap_auth.alert_delivery (
    alert_id uuid NOT NULL REFERENCES naap_auth.alert ON DELETE CASCADE,
    channel text NOT NULL CHECK (channel IN ('email', 'telegram', 'slack', 'whatsapp')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
    attempts smallint NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    sent_at timestamptz,
    error text CHECK (char_length(error) <= 300),
    PRIMARY KEY (alert_id, channel)
);
CREATE INDEX alert_delivery_queue ON naap_auth.alert_delivery (next_attempt_at) WHERE status IN ('pending', 'sending');

-- Preferências efetivas: quem nunca salvou recebe o padrão (tudo menos contratos).
CREATE FUNCTION naap_auth.effective_preferences(target text)
    RETURNS naap_auth.notification_preference LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(
        (SELECT p FROM naap_auth.notification_preference AS p WHERE p.username = target),
        ROW(target, true, true, true, false, true, true, 2::smallint, false)::naap_auth.notification_preference);
$function$;

CREATE FUNCTION naap_auth.preferences_json(p naap_auth.notification_preference)
    RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object('publications', p.publications, 'changes', p.changes, 'deadlines', p.deadlines,
                              'contracts', p.contracts, 'notices', p.notices, 'requests', p.requests,
                              'deadline_days', p.deadline_days, 'paused', p.paused);
$function$;

-- Cria o alerta (sino) e a fila de envio dos canais ativos. Devolve true se o alerta é novo.
CREATE FUNCTION naap_auth.raise_alert(target text, alert_topic text, dedupe text, alert_title text,
                                      alert_body text, alert_client text, alert_link text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    prefs naap_auth.notification_preference := naap_auth.effective_preferences(target);
    wanted boolean;
    created uuid;
BEGIN
    wanted := CASE alert_topic
        WHEN 'publications' THEN prefs.publications WHEN 'changes' THEN prefs.changes
        WHEN 'deadlines' THEN prefs.deadlines WHEN 'contracts' THEN prefs.contracts
        WHEN 'notices' THEN prefs.notices WHEN 'requests' THEN prefs.requests ELSE false END;
    IF NOT coalesce(wanted, false) THEN
        RETURN false;
    END IF;
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, client, link)
    VALUES (target, alert_topic, left(dedupe, 200), left(alert_title, 200), left(coalesce(alert_body, ''), 1000),
            left(alert_client, 200), CASE WHEN char_length(alert_link) <= 500 THEN alert_link END)
    ON CONFLICT (username, dedupe_key) DO NOTHING
    RETURNING alert_id INTO created;
    IF created IS NULL THEN
        RETURN false;
    END IF;
    IF NOT prefs.paused THEN
        INSERT INTO naap_auth.alert_delivery (alert_id, channel)
        SELECT created, ch.channel FROM naap_auth.notification_channel AS ch
        WHERE ch.username = target AND ch.enabled AND ch.address IS NOT NULL AND alert_topic = ANY (ch.topics);
    END IF;
    RETURN true;
END;
$function$;

-- Contas operacionais cuja carteira cobre a entidade (pelo CNPJ) ou o município inteiro.
CREATE FUNCTION naap_auth.portfolio_watchers(entity_cnpj text, city_code text, entity_name text)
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
    ORDER BY c.username, s.cnpj IS NULL;
$function$;

-- ---------- Funções da conta (sessão do contador ou líder) ----------

CREATE FUNCTION naap_auth.channel_json(target text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_object_agg(k.channel, jsonb_build_object(
        'address', ch.address, 'enabled', coalesce(ch.enabled, false),
        'topics', to_jsonb(coalesce(ch.topics, ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests'])),
        'linking', ch.link_code IS NOT NULL AND ch.link_expires_at > clock_timestamp(),
        'last_sent_at', ch.last_sent_at, 'last_error', ch.last_error))
    FROM unnest(ARRAY['email', 'telegram', 'slack', 'whatsapp']) AS k(channel)
    LEFT JOIN naap_auth.notification_channel AS ch ON ch.username = target AND ch.channel = k.channel;
$function$;

-- Lê ou grava preferências e canais. changes: {"preferences": {...}, "channels": {"email": {...}}}
CREATE FUNCTION naap_auth.notification_settings(session_digest text, changes jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    prefs jsonb := changes->'preferences';
    item record;
    new_address text;
BEGIN
    IF prefs IS NOT NULL THEN
        INSERT INTO naap_auth.notification_preference AS p
            (username, publications, changes, deadlines, contracts, notices, requests, deadline_days, paused)
        VALUES (actor.username, (prefs->>'publications')::boolean, (prefs->>'changes')::boolean,
                (prefs->>'deadlines')::boolean, (prefs->>'contracts')::boolean, (prefs->>'notices')::boolean,
                (prefs->>'requests')::boolean, (prefs->>'deadline_days')::smallint, (prefs->>'paused')::boolean)
        ON CONFLICT (username) DO UPDATE SET publications = EXCLUDED.publications, changes = EXCLUDED.changes,
            deadlines = EXCLUDED.deadlines, contracts = EXCLUDED.contracts, notices = EXCLUDED.notices,
            requests = EXCLUDED.requests, deadline_days = EXCLUDED.deadline_days, paused = EXCLUDED.paused;
    END IF;
    FOR item IN SELECT key, value FROM jsonb_each(coalesce(changes->'channels', '{}'::jsonb)) LOOP
        new_address := nullif(btrim(coalesce(item.value->>'address', '')), '');
        INSERT INTO naap_auth.notification_channel AS ch (username, channel, address, enabled, topics)
        VALUES (actor.username, item.key, CASE WHEN item.key = 'telegram' THEN NULL ELSE new_address END,
                false, ARRAY(SELECT jsonb_array_elements_text(item.value->'topics')))
        ON CONFLICT (username, channel) DO UPDATE SET
            -- O Telegram só recebe endereço pelo vínculo com o bot; aqui ele só pode ser removido.
            address = CASE WHEN item.key <> 'telegram' THEN EXCLUDED.address
                           WHEN new_address IS NULL THEN NULL ELSE ch.address END,
            topics = EXCLUDED.topics,
            last_error = CASE WHEN ch.address IS DISTINCT FROM
                                   (CASE WHEN item.key <> 'telegram' THEN EXCLUDED.address ELSE ch.address END)
                              THEN NULL ELSE ch.last_error END,
            updated_at = clock_timestamp();
        UPDATE naap_auth.notification_channel
        SET enabled = (item.value->>'enabled')::boolean AND address IS NOT NULL
        WHERE username = actor.username AND channel = item.key;
    END LOOP;
    IF changes IS NOT NULL THEN
        INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
        VALUES (actor.tenant_id, actor.account_id, 'notification_settings.updated', 'notification_settings',
                actor.account_id::text, 'success');
    END IF;
    RETURN jsonb_build_object('preferences', naap_auth.preferences_json(naap_auth.effective_preferences(actor.username)),
                              'channels', naap_auth.channel_json(actor.username));
END;
$function$;

CREATE FUNCTION naap_auth.notification_telegram_code(session_digest text, code text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    INSERT INTO naap_auth.notification_channel AS ch (username, channel, link_code, link_expires_at)
    VALUES (actor.username, 'telegram', code, clock_timestamp() + interval '30 minutes')
    ON CONFLICT (username, channel) DO UPDATE SET link_code = EXCLUDED.link_code,
        link_expires_at = EXCLUDED.link_expires_at, updated_at = clock_timestamp();
END;
$function$;

-- Envia um teste para um canal (no máximo um por minuto).
CREATE FUNCTION naap_auth.notification_test(session_digest text, target_channel text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    created uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM naap_auth.notification_channel
                   WHERE username = actor.username AND channel = target_channel AND address IS NOT NULL) THEN
        RAISE EXCEPTION 'Channel without address' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM naap_auth.alert AS a JOIN naap_auth.alert_delivery AS d USING (alert_id)
               WHERE a.username = actor.username AND a.topic = 'test' AND d.channel = target_channel
                 AND a.created_at > clock_timestamp() - interval '1 minute') THEN
        RAISE EXCEPTION 'Test already requested' USING ERRCODE = '23505';
    END IF;
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, link)
    VALUES (actor.username, 'test', 'test:' || target_channel || ':' || gen_random_uuid(),
            'Teste de notificação', 'Se você recebeu esta mensagem, o canal está pronto para os alertas da sua carteira.',
            '/perfil')
    RETURNING alert_id INTO created;
    INSERT INTO naap_auth.alert_delivery (alert_id, channel) VALUES (created, target_channel);
END;
$function$;

CREATE FUNCTION naap_auth.member_alerts(session_digest text, mark_read boolean)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF mark_read THEN
        UPDATE naap_auth.alert SET read_at = clock_timestamp() WHERE username = actor.username AND read_at IS NULL;
    END IF;
    RETURN jsonb_build_object(
        'unread', (SELECT count(*) FROM naap_auth.alert
                   WHERE username = actor.username AND read_at IS NULL AND topic <> 'test'),
        'items', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', a.alert_id, 'topic', a.topic, 'title', a.title, 'body', a.body,
                                                'client', a.client, 'link', a.link, 'created_at', a.created_at,
                                                'read', a.read_at IS NOT NULL) ORDER BY a.created_at DESC)
            FROM (SELECT * FROM naap_auth.alert WHERE username = actor.username AND topic <> 'test'
                  ORDER BY created_at DESC LIMIT 40) AS a), '[]'::jsonb));
END;
$function$;

-- ---------- Funções do monitor (papel naap_notifier) ----------

-- Alvos de consulta: municípios inteiros e entidades avulsas das carteiras com algum serviço ativo.
CREATE FUNCTION naap_auth.notifier_targets()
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
            WHERE (a.p).contracts AND coalesce(a.cnpj, o.cnpj) IS NOT NULL), '[]'::jsonb));
$function$;

-- Grava registros do PNCP e gera alertas de publicação, alteração e contrato.
CREATE FUNCTION naap_auth.notifier_ingest(records jsonb)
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
        FOR watcher IN SELECT * FROM naap_auth.portfolio_watchers(rec.cnpj, rec.ibge, rec.snapshot->>'organization') LOOP
            IF naap_auth.raise_alert(watcher.username, alert_topic, dedupe, headline || ' · ' || watcher.client,
                                     detail, watcher.client, rec.link) THEN
                raised := raised + 1;
            END IF;
        END LOOP;
    END LOOP;
    RETURN raised;
END;
$function$;

-- Lembretes de encerramento de propostas conforme a antecedência escolhida por pessoa.
CREATE FUNCTION naap_auth.notifier_deadlines()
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
        FOR watcher IN SELECT * FROM naap_auth.portfolio_watchers(rec.cnpj, rec.ibge, rec.snapshot->>'organization') LOOP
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

-- Reserva envios pendentes. Canais desligados ou pausados no meio do caminho encerram a entrega.
CREATE FUNCTION naap_auth.notifier_claim(batch integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    claimed jsonb;
BEGIN
    UPDATE naap_auth.alert_delivery AS d SET status = 'failed', error = 'Canal desativado antes do envio.'
    FROM naap_auth.alert AS a
    WHERE d.alert_id = a.alert_id AND d.status IN ('pending', 'sending') AND (
        NOT EXISTS (SELECT 1 FROM naap_auth.notification_channel AS ch WHERE ch.username = a.username
                    AND ch.channel = d.channel AND ch.address IS NOT NULL AND (ch.enabled OR a.topic = 'test'))
        OR (a.topic <> 'test' AND (naap_auth.effective_preferences(a.username)).paused));
    UPDATE naap_auth.alert_delivery SET status = 'failed', error = 'Expirado: o envio ficou pendente por mais de 2 dias.'
    FROM naap_auth.alert AS a
    WHERE alert_delivery.alert_id = a.alert_id AND alert_delivery.status IN ('pending', 'sending')
      AND a.created_at < clock_timestamp() - interval '2 days';

    WITH picked AS (
        SELECT d.alert_id, d.channel FROM naap_auth.alert_delivery AS d
        WHERE d.status IN ('pending', 'sending') AND d.next_attempt_at <= clock_timestamp()
        ORDER BY d.next_attempt_at LIMIT greatest(1, least(batch, 200))
        FOR UPDATE SKIP LOCKED
    ), marked AS (
        UPDATE naap_auth.alert_delivery AS d
        SET status = 'sending', attempts = d.attempts + 1, next_attempt_at = clock_timestamp() + interval '10 minutes'
        FROM picked WHERE d.alert_id = picked.alert_id AND d.channel = picked.channel
        RETURNING d.alert_id, d.channel
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'alert_id', a.alert_id, 'channel', m.channel, 'address', ch.address, 'username', a.username,
        'topic', a.topic, 'title', a.title, 'body', a.body, 'client', a.client, 'link', a.link,
        'created_at', a.created_at) ORDER BY a.username, m.channel, a.created_at), '[]'::jsonb)
    INTO claimed
    FROM marked AS m
    JOIN naap_auth.alert AS a ON a.alert_id = m.alert_id
    JOIN naap_auth.notification_channel AS ch ON ch.username = a.username AND ch.channel = m.channel;
    RETURN claimed;
END;
$function$;

-- Resultado dos envios: [{"alert_id", "channel", "ok", "error"}]. Até 5 tentativas com espera crescente.
CREATE FUNCTION naap_auth.notifier_report(results jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item record;
    owner text;
BEGIN
    FOR item IN SELECT * FROM jsonb_to_recordset(results) AS r(alert_id uuid, channel text, ok boolean, error text) LOOP
        UPDATE naap_auth.alert_delivery AS d SET
            status = CASE WHEN item.ok THEN 'sent' WHEN d.attempts >= 5 THEN 'failed' ELSE 'pending' END,
            sent_at = CASE WHEN item.ok THEN clock_timestamp() END,
            error = CASE WHEN item.ok THEN NULL ELSE left(item.error, 300) END,
            next_attempt_at = clock_timestamp() + make_interval(mins => (2 ^ d.attempts)::integer)
        WHERE d.alert_id = item.alert_id AND d.channel = item.channel AND d.status = 'sending';
        SELECT username INTO owner FROM naap_auth.alert WHERE alert_id = item.alert_id;
        UPDATE naap_auth.notification_channel SET
            last_sent_at = CASE WHEN item.ok THEN clock_timestamp() ELSE last_sent_at END,
            last_error = CASE WHEN item.ok THEN NULL ELSE left(item.error, 300) END
        WHERE username = owner AND channel = item.channel;
    END LOOP;
END;
$function$;

-- Vincula o chat do Telegram ao código gerado no perfil. Devolve o nome da pessoa ou NULL.
CREATE FUNCTION naap_auth.notifier_telegram_link(code text, chat text)
    RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    linked naap_auth.notification_channel;
    person text;
BEGIN
    IF chat !~ '^-?[0-9]{1,20}$' THEN
        RETURN NULL;
    END IF;
    UPDATE naap_auth.notification_channel
    SET address = chat, enabled = true, link_code = NULL, link_expires_at = NULL, last_error = NULL,
        updated_at = clock_timestamp()
    WHERE channel = 'telegram' AND link_code = code AND link_expires_at > clock_timestamp()
    RETURNING * INTO linked;
    IF linked.username IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT a.display_name INTO person FROM naap_auth.credential AS c
    JOIN naap_portfolio.account AS a USING (tenant_id, account_id) WHERE c.username = linked.username;
    RETURN coalesce(person, linked.username);
END;
$function$;

CREATE FUNCTION naap_auth.notifier_housekeeping()
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    DELETE FROM naap_auth.alert WHERE created_at < clock_timestamp() - interval '120 days';
    DELETE FROM naap_auth.pncp_record WHERE last_seen_at < clock_timestamp() - interval '120 days'
        AND (deadline_at IS NULL OR deadline_at < clock_timestamp());
    UPDATE naap_auth.notification_channel SET link_code = NULL, link_expires_at = NULL
    WHERE link_expires_at < clock_timestamp();
$function$;

-- ---------- Avisos internos e solicitações também viram alertas ----------

CREATE FUNCTION naap_auth.notice_alert()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    member record;
BEGIN
    FOR member IN
        SELECT c.username FROM naap_auth.credential AS c
        WHERE c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND c.username <> NEW.author_username AND (NEW.tenant_id IS NULL OR c.tenant_id = NEW.tenant_id)
    LOOP
        PERFORM naap_auth.raise_alert(member.username, 'notices', 'aviso:' || NEW.notice_id,
            CASE NEW.severity WHEN 'critico' THEN 'Aviso crítico · ' WHEN 'atencao' THEN 'Atenção · ' ELSE 'Aviso · ' END
                || NEW.title,
            NEW.body, NEW.client, coalesce(NEW.link, '/avisos'));
    END LOOP;
    RETURN NULL;
END;
$function$;

CREATE TRIGGER notice_alert AFTER INSERT ON naap_auth.notice
    FOR EACH ROW EXECUTE FUNCTION naap_auth.notice_alert();

CREATE FUNCTION naap_auth.request_alert()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    requester text;
BEGIN
    SELECT a.display_name INTO requester FROM naap_auth.credential AS c
    JOIN naap_portfolio.account AS a USING (tenant_id, account_id) WHERE c.username = NEW.requester_username;
    PERFORM naap_auth.raise_alert(NEW.target_username, 'requests', 'solicitacao:' || NEW.request_id,
        'Solicitação de ' || split_part(coalesce(requester, NEW.requester_username), '·', 1) || ' · ' || NEW.subject,
        NEW.message, NEW.client, '/solicitacoes');
    RETURN NULL;
END;
$function$;

CREATE TRIGGER request_alert AFTER INSERT ON naap_auth.access_request
    FOR EACH ROW EXECUTE FUNCTION naap_auth.request_alert();

REVOKE ALL ON FUNCTION
    naap_auth.effective_preferences(text), naap_auth.preferences_json(naap_auth.notification_preference),
    naap_auth.raise_alert(text, text, text, text, text, text, text), naap_auth.portfolio_watchers(text, text, text),
    naap_auth.channel_json(text), naap_auth.notification_settings(text, jsonb),
    naap_auth.notification_telegram_code(text, text), naap_auth.notification_test(text, text),
    naap_auth.member_alerts(text, boolean), naap_auth.notifier_targets(), naap_auth.notifier_ingest(jsonb),
    naap_auth.notifier_deadlines(), naap_auth.notifier_claim(integer), naap_auth.notifier_report(jsonb),
    naap_auth.notifier_telegram_link(text, text), naap_auth.notifier_housekeeping(),
    naap_auth.notice_alert(), naap_auth.request_alert()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
    naap_auth.notification_settings(text, jsonb), naap_auth.notification_telegram_code(text, text),
    naap_auth.notification_test(text, text), naap_auth.member_alerts(text, boolean)
TO naap_portfolio_api;

GRANT EXECUTE ON FUNCTION
    naap_auth.notifier_targets(), naap_auth.notifier_ingest(jsonb), naap_auth.notifier_deadlines(),
    naap_auth.notifier_claim(integer), naap_auth.notifier_report(jsonb),
    naap_auth.notifier_telegram_link(text, text), naap_auth.notifier_housekeeping()
TO naap_notifier;
