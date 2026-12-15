-- Migração 0025: consumo de IA por pessoa e limite mensal de tokens.
-- Cada chamada à Claude grava os tokens usados e o custo estimado (US$). O limite vale por mês do calendário
-- (horário de Brasília): um padrão para todos e, se a Gestão quiser, um limite próprio por pessoa.
-- Ao atingir o limite, a pessoa não envia novas análises até o mês virar ou a Gestão aumentar o limite.

CREATE TABLE naap_auth.ai_setting (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    monthly_token_limit bigint NOT NULL DEFAULT 3000000 CHECK (monthly_token_limit BETWEEN 0 AND 1000000000),
    updated_by text,
    updated_at timestamptz
);
INSERT INTO naap_auth.ai_setting DEFAULT VALUES;

CREATE TABLE naap_auth.ai_quota (
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    monthly_token_limit bigint NOT NULL CHECK (monthly_token_limit BETWEEN 0 AND 1000000000),
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, account_id),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE
);

CREATE TABLE naap_auth.ai_usage (
    usage_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),  -- uuid: a restauração do backup grava o id original
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    tool text NOT NULL CHECK (tool ~ '^[a-z0-9-]{3,40}$'),
    step text NOT NULL CHECK (char_length(step) BETWEEN 1 AND 40),
    reference uuid,
    model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 100),
    input_tokens bigint NOT NULL CHECK (input_tokens >= 0),
    output_tokens bigint NOT NULL CHECK (output_tokens >= 0),
    cache_read_tokens bigint NOT NULL CHECK (cache_read_tokens >= 0),
    cache_write_tokens bigint NOT NULL CHECK (cache_write_tokens >= 0),
    total_tokens bigint GENERATED ALWAYS AS (input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) STORED,
    cost_usd numeric(12, 6) NOT NULL CHECK (cost_usd >= 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE
);
CREATE INDEX ai_usage_account_month ON naap_auth.ai_usage (tenant_id, account_id, created_at);
CREATE INDEX ai_usage_recent ON naap_auth.ai_usage (created_at);

-- Início do mês corrente (ou do mês informado) no horário de Brasília.
CREATE FUNCTION naap_auth.ai_month_start(reference timestamptz DEFAULT clock_timestamp())
    RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
    SELECT date_trunc('month', reference AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo';
$function$;

CREATE FUNCTION naap_auth.ai_account_limit(p_tenant uuid, p_account uuid)
    RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce((SELECT q.monthly_token_limit FROM naap_auth.ai_quota AS q
                     WHERE q.tenant_id = p_tenant AND q.account_id = p_account),
                    (SELECT s.monthly_token_limit FROM naap_auth.ai_setting AS s));
$function$;

CREATE FUNCTION naap_auth.ai_account_status(p_tenant uuid, p_account uuid)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH used AS (
        SELECT coalesce(sum(u.total_tokens), 0)::bigint AS tokens, coalesce(sum(u.cost_usd), 0) AS cost
        FROM naap_auth.ai_usage AS u
        WHERE u.tenant_id = p_tenant AND u.account_id = p_account AND u.created_at >= naap_auth.ai_month_start()
    ), quota AS (SELECT naap_auth.ai_account_limit(p_tenant, p_account) AS tokens)
    SELECT jsonb_build_object(
        'used', used.tokens, 'limit', quota.tokens, 'remaining', greatest(quota.tokens - used.tokens, 0),
        'cost_usd', round(used.cost, 4), 'blocked', used.tokens >= quota.tokens,
        'month_start', naap_auth.ai_month_start(),
        'resets_at', naap_auth.ai_month_start() + interval '1 month')
    FROM used, quota;
$function$;

-- Barra novas chamadas quando o limite do mês acabou (a análise em andamento termina normalmente).
CREATE FUNCTION naap_auth.ai_require_quota(actor naap_auth.credential)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    IF (naap_auth.ai_account_status(actor.tenant_id, actor.account_id) ->> 'blocked')::boolean THEN
        RAISE EXCEPTION 'Monthly AI limit reached' USING ERRCODE = '53400';
    END IF;
END;
$function$;

-- Consumo da própria pessoa (aparece na tela da ferramenta).
CREATE FUNCTION naap_auth.ai_own_usage(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN naap_auth.ai_account_status(actor.tenant_id, actor.account_id);
END;
$function$;

-- Registro feito pelo worker depois de cada chamada à IA de uma análise de balanço.
CREATE FUNCTION naap_auth.ai_usage_balance(target uuid, p_step text, p_model text, p_input bigint, p_output bigint,
                                           p_cache_read bigint, p_cache_write bigint, p_cost numeric)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_auth.ai_usage (tenant_id, account_id, tool, step, reference, model, input_tokens, output_tokens,
                                    cache_read_tokens, cache_write_tokens, cost_usd)
    SELECT a.tenant_id, a.account_id, 'analise-balancos', p_step, a.analysis_id, p_model, p_input, p_output,
           p_cache_read, p_cache_write, p_cost
    FROM naap_auth.balance_analysis AS a WHERE a.analysis_id = target;
$function$;

-- Ferramentas chamadas direto pela pessoa (ex.: Perguntar, em Rotinas e POPs): conferência e registro pela sessão.
CREATE FUNCTION naap_auth.ai_own_quota_check(session_digest text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    PERFORM naap_auth.ai_require_quota(naap_auth.require_member(session_digest));
END;
$function$;

CREATE FUNCTION naap_auth.ai_usage_own(session_digest text, p_tool text, p_step text, p_model text, p_input bigint,
                                       p_output bigint, p_cache_read bigint, p_cache_write bigint, p_cost numeric)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    INSERT INTO naap_auth.ai_usage (tenant_id, account_id, tool, step, model, input_tokens, output_tokens,
                                    cache_read_tokens, cache_write_tokens, cost_usd)
    VALUES (actor.tenant_id, actor.account_id, p_tool, p_step, p_model, p_input, p_output, p_cache_read, p_cache_write,
            p_cost);
END;
$function$;

-- Envio de análise: mesmas regras de 0021 e, antes de entrar na fila, o limite mensal de IA.
CREATE OR REPLACE FUNCTION naap_auth.balance_submit(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM naap_auth.balance_file WHERE analysis_id = target) THEN
        RAISE EXCEPTION 'No files' USING ERRCODE = '22023';
    END IF;
    PERFORM naap_auth.ai_require_quota(actor);
    IF (SELECT count(*) FROM naap_portfolio.audit_event
        WHERE tenant_id = actor.tenant_id AND actor_account_id = actor.account_id
          AND action = 'balance.submitted' AND occurred_at > clock_timestamp() - interval '24 hours') >= 15 THEN
        RAISE EXCEPTION 'Daily limit reached' USING ERRCODE = '54000';
    END IF;
    UPDATE naap_auth.balance_analysis
    SET status = 'na_fila', stage = NULL, error = NULL, attempts = 0, queued_at = clock_timestamp(),
        started_at = NULL, finished_at = NULL, updated_at = clock_timestamp()
    WHERE analysis_id = target
    RETURNING * INTO item;
    PERFORM naap_auth.balance_audit(actor, item, 'balance.submitted');
    RETURN naap_auth.balance_json(item, false);
END;
$function$;

-- Gestão > Consumo de IA: uso do mês por pessoa, totais e histórico dos últimos 6 meses.
CREATE FUNCTION naap_auth.general_admin_ai_usage(session_digest text, p_month date)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    month_start timestamptz := naap_auth.ai_month_start(
        coalesce(p_month::timestamp AT TIME ZONE 'America/Sao_Paulo', clock_timestamp()));
    month_end timestamptz := month_start + interval '1 month';
    current_month boolean := month_start = naap_auth.ai_month_start();
BEGIN
    RETURN jsonb_build_object(
        'month', to_char(month_start AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'),
        'current', current_month,
        'default_limit', (SELECT monthly_token_limit FROM naap_auth.ai_setting),
        'settings_updated_at', (SELECT updated_at FROM naap_auth.ai_setting),
        'totals', (SELECT jsonb_build_object(
                       'tokens', coalesce(sum(u.total_tokens), 0), 'cost_usd', round(coalesce(sum(u.cost_usd), 0), 4),
                       'calls', count(*), 'input', coalesce(sum(u.input_tokens), 0),
                       'output', coalesce(sum(u.output_tokens), 0), 'cache_read', coalesce(sum(u.cache_read_tokens), 0),
                       'cache_write', coalesce(sum(u.cache_write_tokens), 0),
                       'analyses', count(DISTINCT u.reference), 'people', count(DISTINCT (u.tenant_id, u.account_id)))
                   FROM naap_auth.ai_usage AS u WHERE u.created_at >= month_start AND u.created_at < month_end),
        'by_tool', coalesce((SELECT jsonb_agg(jsonb_build_object('tool', x.tool, 'tokens', x.tokens, 'cost_usd', x.cost)
                                              ORDER BY x.tokens DESC)
                             FROM (SELECT u.tool, sum(u.total_tokens) AS tokens, round(sum(u.cost_usd), 4) AS cost
                                   FROM naap_auth.ai_usage AS u
                                   WHERE u.created_at >= month_start AND u.created_at < month_end
                                   GROUP BY u.tool) AS x), '[]'::jsonb),
        'history', coalesce((SELECT jsonb_agg(jsonb_build_object('month', x.month, 'tokens', x.tokens, 'cost_usd', x.cost)
                                              ORDER BY x.month)
                             FROM (SELECT to_char(u.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS month,
                                          sum(u.total_tokens) AS tokens, round(sum(u.cost_usd), 4) AS cost
                                   FROM naap_auth.ai_usage AS u
                                   WHERE u.created_at >= naap_auth.ai_month_start() - interval '5 months'
                                   GROUP BY 1) AS x), '[]'::jsonb),
        'people', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'username', c.username, 'name', a.display_name, 'group', t.name, 'lead', c.team_lead,
                       'used', coalesce(m.tokens, 0), 'cost_usd', round(coalesce(m.cost, 0), 4),
                       'calls', coalesce(m.calls, 0), 'analyses', coalesce(m.analyses, 0),
                       'limit', naap_auth.ai_account_limit(c.tenant_id, c.account_id),
                       'custom_limit', q.monthly_token_limit IS NOT NULL,
                       'last_used_at', m.last_used)
                   ORDER BY coalesce(m.tokens, 0) DESC, t.name, a.display_name)
            FROM naap_auth.credential AS c
            JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            JOIN naap_portfolio.tenant AS t ON t.tenant_id = c.tenant_id
            LEFT JOIN naap_auth.ai_quota AS q ON (q.tenant_id, q.account_id) = (c.tenant_id, c.account_id)
            LEFT JOIN (SELECT u.tenant_id, u.account_id, sum(u.total_tokens) AS tokens, sum(u.cost_usd) AS cost,
                              count(*) AS calls, count(DISTINCT u.reference) AS analyses, max(u.created_at) AS last_used
                       FROM naap_auth.ai_usage AS u
                       WHERE u.created_at >= month_start AND u.created_at < month_end
                       GROUP BY u.tenant_id, u.account_id) AS m
              ON (m.tenant_id, m.account_id) = (c.tenant_id, c.account_id)
            WHERE NOT c.general_admin AND c.temporary_admin_until IS NULL
              AND (c.enabled OR m.tokens IS NOT NULL)
              AND naap_auth.operational_group(c.tenant_id, actor.tenant_id)
        ), '[]'::jsonb));
END;
$function$;

-- Limite padrão (para todos sem limite próprio).
CREATE FUNCTION naap_auth.general_admin_ai_default_limit(session_digest text, p_limit bigint)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    UPDATE naap_auth.ai_setting
    SET monthly_token_limit = p_limit, updated_by = actor.username, updated_at = clock_timestamp();
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    SELECT actor.tenant_id, actor.account_id, 'ai.default_limit_changed', 'ai', p_limit::text, 'success'
    WHERE EXISTS (SELECT 1 FROM naap_portfolio.account AS a
                  WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id);
END;
$function$;

-- Limite próprio de uma pessoa; NULL volta ao padrão.
CREATE FUNCTION naap_auth.general_admin_ai_account_limit(session_digest text, p_username text, p_limit bigint)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    target naap_auth.credential;
BEGIN
    SELECT * INTO target FROM naap_auth.credential
    WHERE username = p_username AND NOT general_admin AND temporary_admin_until IS NULL
      AND naap_auth.operational_group(tenant_id, actor.tenant_id);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0002';
    END IF;
    IF p_limit IS NULL THEN
        DELETE FROM naap_auth.ai_quota WHERE tenant_id = target.tenant_id AND account_id = target.account_id;
    ELSE
        INSERT INTO naap_auth.ai_quota (tenant_id, account_id, monthly_token_limit, updated_by)
        VALUES (target.tenant_id, target.account_id, p_limit, actor.username)
        ON CONFLICT (tenant_id, account_id) DO UPDATE
        SET monthly_token_limit = excluded.monthly_token_limit, updated_by = excluded.updated_by,
            updated_at = clock_timestamp();
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    SELECT actor.tenant_id, actor.account_id, 'ai.limit_changed', 'account', target.username, 'success'
    WHERE EXISTS (SELECT 1 FROM naap_portfolio.account AS a
                  WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id);
END;
$function$;

REVOKE ALL ON FUNCTION
    naap_auth.ai_account_limit(uuid, uuid), naap_auth.ai_account_status(uuid, uuid),
    naap_auth.ai_require_quota(naap_auth.credential), naap_auth.ai_own_usage(text),
    naap_auth.ai_usage_balance(uuid, text, text, bigint, bigint, bigint, bigint, numeric),
    naap_auth.ai_own_quota_check(text),
    naap_auth.ai_usage_own(text, text, text, text, bigint, bigint, bigint, bigint, numeric),
    naap_auth.general_admin_ai_usage(text, date), naap_auth.general_admin_ai_default_limit(text, bigint),
    naap_auth.general_admin_ai_account_limit(text, text, bigint)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
    naap_auth.ai_own_usage(text), naap_auth.ai_usage_balance(uuid, text, text, bigint, bigint, bigint, bigint, numeric),
    naap_auth.ai_own_quota_check(text),
    naap_auth.ai_usage_own(text, text, text, text, bigint, bigint, bigint, bigint, numeric)
TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION
    naap_auth.general_admin_ai_usage(text, date), naap_auth.general_admin_ai_default_limit(text, bigint),
    naap_auth.general_admin_ai_account_limit(text, text, bigint)
TO naap_general_admin_api;
