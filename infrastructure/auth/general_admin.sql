ALTER TABLE naap_auth.credential ADD COLUMN general_admin boolean NOT NULL DEFAULT false;
ALTER TABLE naap_auth.credential ADD CONSTRAINT general_admin_is_permanent
    CHECK (NOT general_admin OR temporary_admin_until IS NULL);
CREATE UNIQUE INDEX first_general_admin ON naap_auth.credential (general_admin) WHERE general_admin;

\getenv auth_db_password NAAP_AUTH_DB_PASSWORD
\getenv mvp_db_password NAAP_MVP_ROLE_PASSWORD
CREATE ROLE naap_general_admin_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
    NOREPLICATION NOBYPASSRLS;
SELECT format('ALTER ROLE naap_general_admin_api PASSWORD %L', encode(sha256(convert_to(
    'naap-general-admin-v1:' || :'auth_db_password' || ':' || :'mvp_db_password', 'UTF8')), 'hex')) \gexec
\unset auth_db_password
\unset mvp_db_password

ALTER TABLE naap_auth.credential ENABLE ROW LEVEL SECURITY;
CREATE POLICY ordinary_credentials ON naap_auth.credential TO naap_portfolio_api USING (NOT general_admin);

CREATE TABLE naap_auth.general_session (
    token_digest text PRIMARY KEY CHECK (token_digest ~ '^[0-9a-f]{64}$'),
    username text NOT NULL REFERENCES naap_auth.credential,
    expires_at timestamptz NOT NULL
);
CREATE INDEX general_session_expiration ON naap_auth.general_session (expires_at);
GRANT USAGE ON SCHEMA naap_auth TO naap_general_admin_api;
GRANT SELECT, INSERT, DELETE ON naap_auth.general_session TO naap_general_admin_api;

CREATE FUNCTION naap_auth.general_admin_password(target_user text)
    RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT password_hash FROM naap_auth.credential
    WHERE username = target_user AND enabled AND general_admin;
$function$;

CREATE FUNCTION naap_auth.require_general_admin(session_digest text)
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
    RETURN actor;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_profile(session_digest text)
    RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT a.display_name FROM naap_auth.general_session AS s
    JOIN naap_auth.credential AS c USING (username)
    JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp()
      AND c.enabled AND c.general_admin;
$function$;

CREATE FUNCTION naap_auth.operational_group(target_tenant uuid, admin_tenant uuid)
    RETURNS boolean LANGUAGE sql SET search_path = pg_catalog
AS $function$
    SELECT target_tenant <> admin_tenant AND NOT EXISTS (
        SELECT 1 FROM naap_auth.demo_group WHERE tenant_id = target_tenant
    ) AND NOT EXISTS (
        SELECT 1 FROM naap_auth.credential
        WHERE tenant_id = target_tenant AND temporary_admin_until IS NOT NULL
    );
$function$;

CREATE FUNCTION naap_auth.general_admin_directory(session_digest text, target_tenant uuid)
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
            FROM naap_portfolio.municipality WHERE tenant_id = target_tenant
        ), '[]'),
        'entities', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', name, 'cnpj', cnpj,
                       'ibge', municipality_code) ORDER BY name, cnpj)
            FROM naap_portfolio.organization WHERE tenant_id = target_tenant
        ), '[]'),
        'assignments', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', a.assignment_id, 'username', c.username,
                       'ibge', a.municipality_code, 'cnpj', a.cnpj) ORDER BY c.username, a.municipality_code, a.cnpj)
            FROM naap_portfolio.assignment AS a JOIN naap_auth.credential AS c USING (tenant_id, account_id)
            WHERE a.tenant_id = target_tenant AND a.revoked_at IS NULL
        ), '[]')
    );
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_change(session_digest text, operation text, data jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    target_tenant uuid := (data->>'group_id')::uuid;
    target_account uuid;
    target_user text := data->>'username';
    ibge text := data->>'ibge';
    entity_cnpj text := data->>'cnpj';
    event_action text;
    resource_kind text;
    resource_id text;
BEGIN
    IF operation <> 'create-group' AND (
        target_tenant IS NULL OR NOT naap_auth.operational_group(target_tenant, actor.tenant_id)
        OR NOT EXISTS (SELECT 1 FROM naap_portfolio.tenant WHERE tenant_id = target_tenant)
    ) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    IF operation IN ('assign', 'disable-account') THEN
        SELECT account_id INTO target_account FROM naap_auth.credential
        WHERE tenant_id = target_tenant AND username = target_user AND enabled
          AND NOT general_admin AND temporary_admin_until IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Active user not found in group' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    CASE operation
        WHEN 'create-group' THEN
            INSERT INTO naap_portfolio.tenant (name) VALUES (data->>'name') RETURNING tenant_id INTO target_tenant;
            event_action := 'group.created'; resource_kind := 'tenant'; resource_id := target_tenant::text;
        WHEN 'create-account' THEN
            INSERT INTO naap_portfolio.account (tenant_id, display_name) VALUES (target_tenant, data->>'name')
            RETURNING account_id INTO target_account;
            INSERT INTO naap_auth.credential (username, tenant_id, account_id, password_hash)
            VALUES (target_user, target_tenant, target_account, data->>'password_hash');
            event_action := 'account.created'; resource_kind := 'account'; resource_id := target_account::text;
        WHEN 'create-municipality' THEN
            INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name)
            VALUES (target_tenant, ibge, data->>'name');
            event_action := 'municipality.created'; resource_kind := 'municipality'; resource_id := ibge;
        WHEN 'create-entity' THEN
            INSERT INTO naap_portfolio.organization (tenant_id, municipality_code, cnpj, name)
            VALUES (target_tenant, ibge, entity_cnpj, data->>'name');
            event_action := 'entity.created'; resource_kind := 'organization'; resource_id := entity_cnpj;
        WHEN 'assign' THEN
            IF NOT data ? 'cnpj' THEN
                RAISE EXCEPTION 'Assignment scope required' USING ERRCODE = '22023';
            END IF;
            INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
            VALUES (target_tenant, target_account, ibge, entity_cnpj) RETURNING assignment_id::text INTO resource_id;
            event_action := 'assignment.created'; resource_kind := 'assignment';
        WHEN 'revoke' THEN
            UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
            WHERE tenant_id = target_tenant AND assignment_id = (data->>'assignment_id')::uuid AND revoked_at IS NULL
            RETURNING assignment_id::text INTO resource_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Active assignment not found in group' USING ERRCODE = 'P0002';
            END IF;
            event_action := 'assignment.revoked'; resource_kind := 'assignment';
        WHEN 'disable-account' THEN
            UPDATE naap_auth.credential SET enabled = false WHERE username = target_user;
            DELETE FROM naap_auth.session WHERE username = target_user;
            event_action := 'account.disabled'; resource_kind := 'account'; resource_id := target_account::text;
        ELSE
            RAISE EXCEPTION 'Unknown operation' USING ERRCODE = '22023';
    END CASE;

    INSERT INTO naap_portfolio.audit_event
        (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, event_action, resource_kind, resource_id, 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.require_general_admin(text), naap_auth.operational_group(uuid, uuid),
    naap_auth.general_admin_password(text), naap_auth.general_admin_profile(text),
    naap_auth.general_admin_directory(text, uuid), naap_auth.general_admin_change(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_password(text), naap_auth.general_admin_profile(text),
    naap_auth.general_admin_directory(text, uuid), naap_auth.general_admin_change(text, text, jsonb)
    TO naap_general_admin_api;
