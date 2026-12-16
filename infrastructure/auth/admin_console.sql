-- Migração 0038: central técnica do administrador geral.
-- 1. Registro de entradas (login_event): sucesso, senha errada e bloqueio por excesso de tentativas, na área da
--    equipe e na Gestão. Usuário só é gravado quando a conta existe (quem digita a senha no campo de login não
--    deixa a senha no log). Guardado por 90 dias.
-- 2. Execução das rotinas internas (job_run): coleta do PNCP, envio das notificações e backup agendado gravam
--    a última execução, a última falha e a duração. CAUC e Siconfi já têm naap_fiscal.fiscal_source_run.
-- 3. Painel e logs técnicos (general_admin_console, general_admin_console_log): só leitura, só administrador geral.
-- 4. Administrador geral com senha provisória: o cadastro de administrador ganha "Alterar senha ao logar" e a
--    redefinição de senha de outro administrador; enquanto a troca estiver pendente o banco recusa toda operação
--    da Gestão (require_general_admin), não só a interface.

CREATE TABLE naap_auth.login_event (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),  -- uuid: a restauração do backup grava o id original
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    username text CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
    area text NOT NULL CHECK (area IN ('equipe', 'gestao', 'desconhecida')),
    outcome text NOT NULL CHECK (outcome IN ('sucesso', 'senha_incorreta', 'bloqueado')),
    via text NOT NULL CHECK (via IN ('local', 'tunel')),
    client_ip text CHECK (char_length(client_ip) <= 64)
);
CREATE INDEX login_event_recent ON naap_auth.login_event (occurred_at DESC);
CREATE INDEX login_event_user ON naap_auth.login_event (username, occurred_at DESC) WHERE username IS NOT NULL;

CREATE TABLE naap_auth.job_run (
    job text PRIMARY KEY CHECK (job IN ('pncp-coleta', 'notificacoes-envio', 'backup-agendado')),
    last_started_at timestamptz,
    last_finished_at timestamptz,
    last_ok_at timestamptz,
    last_error text CHECK (char_length(last_error) <= 300),
    last_error_at timestamptz,
    last_duration_ms integer CHECK (last_duration_ms >= 0),
    runs_ok bigint NOT NULL DEFAULT 0,
    runs_failed bigint NOT NULL DEFAULT 0,
    detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object')
);
INSERT INTO naap_auth.job_run (job) VALUES ('pncp-coleta'), ('notificacoes-envio'), ('backup-agendado');

-- Chamada pela API a cada tentativa de entrada (conexão própria, para sobreviver ao erro devolvido ao navegador).
CREATE FUNCTION naap_auth.login_record(typed_username text, result text, origin text, address text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    known naap_auth.credential;
BEGIN
    SELECT * INTO known FROM naap_auth.credential WHERE username = lower(btrim(typed_username));
    INSERT INTO naap_auth.login_event (username, area, outcome, via, client_ip)
    VALUES (known.username,
            CASE WHEN known.username IS NULL THEN 'desconhecida' WHEN known.general_admin THEN 'gestao' ELSE 'equipe' END,
            result, origin, left(address, 64));
    DELETE FROM naap_auth.login_event WHERE occurred_at < clock_timestamp() - interval '90 days';
END;
$function$;

CREATE FUNCTION naap_auth.job_report(job_name text, ok boolean, duration_ms integer, error text, info jsonb)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    UPDATE naap_auth.job_run SET
        last_started_at = clock_timestamp() - make_interval(secs => greatest(duration_ms, 0) / 1000.0),
        last_finished_at = clock_timestamp(),
        last_ok_at = CASE WHEN ok THEN clock_timestamp() ELSE last_ok_at END,
        last_error = CASE WHEN ok THEN last_error ELSE left(error, 300) END,
        last_error_at = CASE WHEN ok THEN last_error_at ELSE clock_timestamp() END,
        last_duration_ms = greatest(duration_ms, 0),
        runs_ok = runs_ok + ok::integer,
        runs_failed = runs_failed + (NOT ok)::integer,
        detail = coalesce(info, '{}'::jsonb)
    WHERE job = job_name;
$function$;

-- Administrador geral com troca de senha pendente não opera a Gestão.
CREATE OR REPLACE FUNCTION naap_auth.require_general_admin(session_digest text)
    RETURNS naap_auth.credential
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor
    FROM naap_auth.credential AS c JOIN naap_auth.general_session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp()
      AND c.enabled AND c.general_admin
    FOR SHARE OF c, s;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'General administrator required' USING ERRCODE = '42501';
    END IF;
    IF actor.must_change_password THEN
        RAISE EXCEPTION 'Password change required' USING ERRCODE = '42501';
    END IF;
    RETURN actor;
END;
$function$;

-- A troca da própria senha continua liberada (é justamente o que a senha provisória exige).
CREATE OR REPLACE FUNCTION naap_auth.general_admin_own_credential(session_digest text)
    RETURNS TABLE (username text, password_hash text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    RETURN QUERY
    SELECT c.username, c.password_hash
    FROM naap_auth.credential AS c JOIN naap_auth.general_session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled AND c.general_admin;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'General administrator required' USING ERRCODE = '42501';
    END IF;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_password_pending(session_digest text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT c.must_change_password FROM naap_auth.general_session AS s JOIN naap_auth.credential AS c USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled AND c.general_admin;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_accounts(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', a.display_name,
                   'enabled', c.enabled, 'current', c.username = actor.username,
                   'change_on_login', c.must_change_password,
                   'last_login_at', (SELECT max(e.occurred_at) FROM naap_auth.login_event AS e
                                     WHERE e.username = c.username AND e.outcome = 'sucesso'))
               ORDER BY a.display_name, c.username)
        FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
        WHERE c.general_admin
    ), '[]');
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_account_change(session_digest text, operation text, data jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
    target_user text := data->>'username';
    target_account uuid;
    event_action text;
BEGIN
    -- Acquire this lock before locking either credential to serialize mutual revocations.
    PERFORM pg_advisory_xact_lock(737773730004::bigint);
    actor := naap_auth.require_general_admin(session_digest);
    CASE operation
        WHEN 'create-administrator' THEN
            INSERT INTO naap_portfolio.account (tenant_id, display_name) VALUES (actor.tenant_id, data->>'name')
            RETURNING account_id INTO target_account;
            INSERT INTO naap_auth.credential (username, tenant_id, account_id, password_hash, general_admin,
                                              must_change_password)
            VALUES (target_user, actor.tenant_id, target_account, data->>'password_hash', true,
                    coalesce((data->>'change_on_login')::boolean, true));
            event_action := 'general_admin.granted';
        WHEN 'revoke-administrator' THEN
            IF target_user = actor.username THEN
                RAISE EXCEPTION 'Self revocation is not allowed' USING ERRCODE = '23514';
            END IF;
            UPDATE naap_auth.credential SET enabled = false
            WHERE username = target_user AND general_admin AND enabled
            RETURNING account_id INTO target_account;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Active administrator not found' USING ERRCODE = 'P0002';
            END IF;
            DELETE FROM naap_auth.general_session WHERE username = target_user;
            event_action := 'general_admin.revoked';
        WHEN 'set-administrator-password' THEN
            -- A própria senha se troca em Meu perfil (com a senha atual).
            IF target_user = actor.username THEN
                RAISE EXCEPTION 'Use own profile' USING ERRCODE = '23514';
            END IF;
            UPDATE naap_auth.credential
            SET password_hash = coalesce(data->>'password_hash', password_hash),
                must_change_password = coalesce((data->>'change_on_login')::boolean, true)
            WHERE username = target_user AND general_admin AND enabled
            RETURNING account_id INTO target_account;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Active administrator not found' USING ERRCODE = 'P0002';
            END IF;
            IF data ? 'password_hash' THEN
                DELETE FROM naap_auth.general_session WHERE username = target_user;
            END IF;
            event_action := 'general_admin.password_set';
        ELSE
            RAISE EXCEPTION 'Unknown operation' USING ERRCODE = '22023';
    END CASE;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, event_action, 'account', target_account::text, 'success');
END;
$function$;

-- Painel técnico: saúde do banco, rotinas, filas, backups, entradas e IA. Tudo vem do que está gravado.
CREATE FUNCTION naap_auth.general_admin_console(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    day_ago timestamptz := clock_timestamp() - interval '24 hours';
    week_ago timestamptz := clock_timestamp() - interval '7 days';
    month_start timestamptz := naap_auth.ai_month_start();
BEGIN
    RETURN jsonb_build_object(
        'generated_at', clock_timestamp(),
        'database', jsonb_build_object(
            'version', current_setting('server_version'),
            'size_bytes', pg_database_size(current_database()),
            'started_at', pg_postmaster_start_time(),
            'connections', (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()),
            'max_connections', current_setting('max_connections')::integer,
            'migration', (SELECT jsonb_build_object('version', version, 'applied_at', applied_at)
                          FROM naap_portfolio.schema_migration ORDER BY version DESC LIMIT 1),
            'largest_tables', (SELECT coalesce(jsonb_agg(t ORDER BY t.bytes DESC), '[]') FROM (
                SELECT n.nspname || '.' || c.relname AS name, pg_total_relation_size(c.oid) AS bytes,
                       c.reltuples::bigint AS rows
                FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
                WHERE c.relkind = 'r' AND n.nspname IN ('naap_auth', 'naap_portfolio', 'naap_fiscal', 'naap_mvp')
                ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 6) AS t)),
        'sessions', jsonb_build_object(
            'team', (SELECT count(DISTINCT username) FROM naap_auth.session WHERE expires_at > clock_timestamp()),
            'admin', (SELECT count(DISTINCT username) FROM naap_auth.general_session WHERE expires_at > clock_timestamp()),
            'online', (SELECT count(*) FROM naap_auth.credential AS c
                       WHERE c.enabled AND NOT c.general_admin AND naap_auth.presence_of(c) = 'online')),
        'accounts', jsonb_build_object(
            'active', (SELECT count(*) FROM naap_auth.credential WHERE enabled AND NOT general_admin
                         AND temporary_admin_until IS NULL),
            'disabled', (SELECT count(*) FROM naap_auth.credential WHERE NOT enabled),
            'admins', (SELECT count(*) FROM naap_auth.credential WHERE enabled AND general_admin),
            'pending_password', (SELECT count(*) FROM naap_auth.credential WHERE enabled AND must_change_password),
            'never_logged', (SELECT count(*) FROM naap_auth.credential AS c WHERE c.enabled AND NOT c.general_admin
                               AND c.temporary_admin_until IS NULL AND c.last_seen_at IS NULL)),
        'logins', jsonb_build_object(
            'since', (SELECT min(occurred_at) FROM naap_auth.login_event),
            'last_24h', (SELECT jsonb_build_object(
                'sucesso', count(*) FILTER (WHERE outcome = 'sucesso'),
                'senha_incorreta', count(*) FILTER (WHERE outcome = 'senha_incorreta'),
                'bloqueado', count(*) FILTER (WHERE outcome = 'bloqueado'),
                'desconhecida', count(*) FILTER (WHERE area = 'desconhecida'))
                FROM naap_auth.login_event WHERE occurred_at > day_ago),
            'days', (SELECT jsonb_agg(jsonb_build_object('day', d.day::date, 'sucesso', coalesce(e.ok, 0),
                                                         'falha', coalesce(e.failed, 0)) ORDER BY d.day)
                     FROM generate_series((clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date - 13,
                                          (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date, interval '1 day') AS d(day)
                     LEFT JOIN (SELECT (occurred_at AT TIME ZONE 'America/Sao_Paulo')::date AS day,
                                       count(*) FILTER (WHERE outcome = 'sucesso') AS ok,
                                       count(*) FILTER (WHERE outcome <> 'sucesso') AS failed
                                FROM naap_auth.login_event GROUP BY 1) AS e ON e.day = d.day::date),
            'suspects', (SELECT coalesce(jsonb_agg(s ORDER BY s.failures DESC), '[]') FROM (
                SELECT coalesce(e.username, 'usuário inexistente') AS username, a.display_name AS name,
                       count(*) AS failures, max(e.occurred_at) AS last_at,
                       count(*) FILTER (WHERE e.outcome = 'bloqueado') AS blocked
                FROM naap_auth.login_event AS e
                LEFT JOIN naap_auth.credential AS c ON c.username = e.username
                LEFT JOIN naap_portfolio.account AS a ON (a.tenant_id, a.account_id) = (c.tenant_id, c.account_id)
                WHERE e.occurred_at > day_ago AND e.outcome <> 'sucesso'
                GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 5) AS s)),
        'jobs', jsonb_build_object(
            'internal', (SELECT jsonb_object_agg(job, to_jsonb(j) - 'job') FROM naap_auth.job_run AS j),
            'fiscal', (SELECT jsonb_object_agg(source, to_jsonb(f) - 'source') FROM naap_fiscal.fiscal_source_run AS f),
            'pncp', jsonb_build_object(
                'records', (SELECT count(*) FROM naap_auth.pncp_record),
                'last_seen_at', (SELECT max(last_seen_at) FROM naap_auth.pncp_record),
                'new_24h', (SELECT count(*) FROM naap_auth.pncp_record WHERE first_seen_at > day_ago))),
        'notifications', jsonb_build_object(
            'queue', (SELECT jsonb_build_object('pending', count(*) FILTER (WHERE status IN ('pending', 'sending')),
                                                'oldest_at', min(next_attempt_at) FILTER (WHERE status IN ('pending', 'sending')))
                      FROM naap_auth.alert_delivery),
            'last_7d', (SELECT coalesce(jsonb_object_agg(channel, counts), '{}') FROM (
                SELECT d.channel, jsonb_build_object('sent', count(*) FILTER (WHERE d.status = 'sent'),
                                                     'failed', count(*) FILTER (WHERE d.status = 'failed'),
                                                     'pending', count(*) FILTER (WHERE d.status IN ('pending', 'sending'))) AS counts
                FROM naap_auth.alert_delivery AS d JOIN naap_auth.alert AS a USING (alert_id)
                WHERE a.created_at > week_ago GROUP BY d.channel) AS c),
            'alerts_7d', (SELECT count(*) FROM naap_auth.alert WHERE created_at > week_ago),
            'channels', (SELECT coalesce(jsonb_object_agg(channel, counts), '{}') FROM (
                SELECT channel, jsonb_build_object('enabled', count(*) FILTER (WHERE enabled),
                                                   'with_error', count(*) FILTER (WHERE enabled AND last_error IS NOT NULL)) AS counts
                FROM naap_auth.notification_channel GROUP BY channel) AS c)),
        'backups', (SELECT jsonb_build_object(
            'count', count(*), 'total_bytes', coalesce(sum(size_bytes), 0),
            'last', (SELECT jsonb_build_object('created_at', created_at, 'kind', kind, 'size_bytes', size_bytes)
                     FROM naap_auth.backup ORDER BY created_at DESC LIMIT 1),
            'last_scheduled_at', max(created_at) FILTER (WHERE kind = 'scheduled'),
            'last_download_free', max(created_at) FILTER (WHERE kind IN ('manual', 'scheduled')),
            'setting', (SELECT jsonb_build_object('enabled', enabled, 'hour', run_hour, 'keep', keep_scheduled)
                        FROM naap_auth.backup_setting))
            FROM naap_auth.backup),
        'ai', (SELECT jsonb_build_object(
            'calls', count(*), 'tokens', coalesce(sum(total_tokens), 0), 'cost_usd', coalesce(sum(cost_usd), 0),
            'people', count(DISTINCT (tenant_id, account_id)), 'last_at', max(created_at),
            'default_limit', (SELECT monthly_token_limit FROM naap_auth.ai_setting))
            FROM naap_auth.ai_usage WHERE created_at >= month_start),
        'balance_queue', (SELECT jsonb_build_object(
            'queued', count(*) FILTER (WHERE status = 'na_fila'),
            'processing', count(*) FILTER (WHERE status = 'processando'),
            'oldest_queued_at', min(queued_at) FILTER (WHERE status = 'na_fila'),
            'failed_7d', count(*) FILTER (WHERE status = 'falhou' AND updated_at > week_ago),
            'done_7d', count(*) FILTER (WHERE status = 'concluida' AND finished_at > week_ago))
            FROM naap_auth.balance_analysis),
        'audit', jsonb_build_object(
            'denied_7d', (SELECT count(*) FROM naap_portfolio.audit_event WHERE outcome <> 'success' AND occurred_at > week_ago),
            'admin_7d', (SELECT count(*) FROM naap_portfolio.audit_event AS e
                         WHERE e.occurred_at > week_ago AND (e.tenant_id = actor.tenant_id OR e.actor_service LIKE 'general-admin:%')))
    );
END;
$function$;

-- Logs técnicos em páginas: entradas, envios com falha e ações da administração.
CREATE FUNCTION naap_auth.general_admin_console_log(session_digest text, kind text, before timestamptz, max_rows integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    cutoff timestamptz := coalesce(before, 'infinity');
    size integer := least(greatest(coalesce(max_rows, 50), 1), 201);
BEGIN
    IF kind = 'acessos' THEN
        RETURN coalesce((SELECT jsonb_agg(row ORDER BY (row->>'at')::timestamptz DESC) FROM (
            SELECT jsonb_build_object('id', e.event_id, 'at', e.occurred_at, 'username', e.username, 'name', a.display_name,
                                      'area', e.area, 'outcome', e.outcome, 'via', e.via, 'ip', e.client_ip) AS row
            FROM naap_auth.login_event AS e
            LEFT JOIN naap_auth.credential AS c ON c.username = e.username
            LEFT JOIN naap_portfolio.account AS a ON (a.tenant_id, a.account_id) = (c.tenant_id, c.account_id)
            WHERE e.occurred_at < cutoff ORDER BY e.occurred_at DESC LIMIT size) AS rows), '[]');
    ELSIF kind = 'envios' THEN
        RETURN coalesce((SELECT jsonb_agg(row ORDER BY (row->>'at')::timestamptz DESC) FROM (
            SELECT jsonb_build_object('id', d.alert_id::text || ':' || d.channel, 'at', coalesce(d.sent_at, d.next_attempt_at),
                                      'created_at', a.created_at, 'channel', d.channel, 'status', d.status,
                                      'attempts', d.attempts, 'error', d.error, 'topic', a.topic, 'title', a.title,
                                      'username', a.username, 'name', p.display_name) AS row
            FROM naap_auth.alert_delivery AS d JOIN naap_auth.alert AS a USING (alert_id)
            LEFT JOIN naap_auth.credential AS c ON c.username = a.username
            LEFT JOIN naap_portfolio.account AS p ON (p.tenant_id, p.account_id) = (c.tenant_id, c.account_id)
            WHERE coalesce(d.sent_at, d.next_attempt_at) < cutoff
            ORDER BY coalesce(d.sent_at, d.next_attempt_at) DESC LIMIT size) AS rows), '[]');
    ELSIF kind = 'administracao' THEN
        RETURN coalesce((SELECT jsonb_agg(row ORDER BY (row->>'at')::timestamptz DESC) FROM (
            SELECT jsonb_build_object('id', e.audit_id, 'at', e.occurred_at, 'action', e.action, 'outcome', e.outcome,
                                      'resource_type', e.resource_type,
                                      'actor', coalesce(who.display_name, CASE WHEN e.actor_service LIKE 'general-admin:%'
                                                                              THEN 'Administração' ELSE e.actor_service END),
                                      'target', target.display_name, 'group', t.name) AS row
            FROM naap_portfolio.audit_event AS e
            LEFT JOIN naap_portfolio.tenant AS t ON t.tenant_id = e.tenant_id
            LEFT JOIN naap_portfolio.account AS who ON who.account_id = coalesce(e.actor_account_id,
                CASE WHEN e.actor_service ~ '^general-admin:[0-9a-f-]{36}$' THEN substr(e.actor_service, 15)::uuid END)
            LEFT JOIN naap_portfolio.account AS target ON e.resource_type = 'account'
                 AND target.account_id = CASE WHEN e.resource_key ~ '^[0-9a-f-]{36}$' THEN e.resource_key::uuid END
            WHERE e.occurred_at < cutoff
              AND (e.tenant_id = actor.tenant_id OR e.actor_service LIKE 'general-admin:%' OR e.outcome <> 'success')
            ORDER BY e.occurred_at DESC LIMIT size) AS rows), '[]');
    END IF;
    RAISE EXCEPTION 'Unknown log' USING ERRCODE = '22023';
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.login_record(text, text, text, text), naap_auth.job_report(text, boolean, integer, text, jsonb),
    naap_auth.general_admin_password_pending(text), naap_auth.general_admin_console(text),
    naap_auth.general_admin_console_log(text, text, timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.login_record(text, text, text, text) TO naap_portfolio_api, naap_general_admin_api;
GRANT EXECUTE ON FUNCTION naap_auth.job_report(text, boolean, integer, text, jsonb) TO naap_notifier, naap_general_admin_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_password_pending(text), naap_auth.general_admin_console(text),
    naap_auth.general_admin_console_log(text, text, timestamptz, integer) TO naap_general_admin_api;

-- ---------- Avisos da administração: só comunicados do sistema ----------
-- Licitações, prazos e serviços são do trabalho de contadores, líderes e diretoria. A administração geral publica
-- só sobre o sistema: manutenção, indisponibilidade, novidade, atualização e ferramentas.

ALTER TABLE naap_auth.notice DROP CONSTRAINT notice_kind_check;
ALTER TABLE naap_auth.notice ADD CONSTRAINT notice_kind_check
    CHECK (kind IN ('licitacao', 'prazo', 'servico', 'geral', 'manutencao', 'indisponibilidade', 'novidade',
                    'atualizacao', 'ferramenta'));

CREATE OR REPLACE FUNCTION naap_auth.system_notice_kind(kind text)
    RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT kind IN ('manutencao', 'indisponibilidade', 'novidade', 'atualizacao', 'ferramenta');
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_notice_create(session_digest text, target_tenant uuid, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    draft naap_auth.notice := naap_auth.validated_notice(data);
    created naap_auth.notice;
BEGIN
    IF NOT naap_auth.system_notice_kind(draft.kind) THEN
        RAISE EXCEPTION 'The general administration publishes only system notices' USING ERRCODE = '22023';
    END IF;
    -- Comunicado do sistema vale para todos os grupos (target_tenant é ignorado).
    INSERT INTO naap_auth.notice (tenant_id, author_username, kind, severity, title, body, client, link, due_on)
    VALUES (NULL, actor.username, draft.kind, draft.severity, draft.title, draft.body, NULL, draft.link, draft.due_on)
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
        WHEN NEW.kind = 'indisponibilidade' THEN 'Indisponibilidade · '
        WHEN NEW.kind = 'novidade' THEN 'Novidade no sistema · '
        WHEN NEW.kind = 'ferramenta' THEN 'Ferramentas · '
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
