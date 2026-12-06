ALTER TABLE naap_auth.credential ADD COLUMN team_lead boolean NOT NULL DEFAULT false;
ALTER TABLE naap_auth.credential ADD CONSTRAINT team_lead_is_operational
    CHECK (NOT team_lead OR (NOT general_admin AND temporary_admin_until IS NULL));
DROP INDEX naap_auth.first_general_admin;

CREATE FUNCTION naap_auth.general_admin_login_ready(target_user text, verified_hash text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    PERFORM pg_advisory_xact_lock(737773730004::bigint);
    RETURN EXISTS (
        SELECT 1 FROM naap_auth.credential
        WHERE username = target_user AND enabled AND general_admin AND password_hash = verified_hash
    );
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_accounts(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', a.display_name,
                   'enabled', c.enabled, 'current', c.username = actor.username) ORDER BY a.display_name, c.username)
        FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
        WHERE c.general_admin
    ), '[]');
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_account_change(session_digest text, operation text, data jsonb)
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
            INSERT INTO naap_auth.credential (username, tenant_id, account_id, password_hash, general_admin)
            VALUES (target_user, actor.tenant_id, target_account, data->>'password_hash', true);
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
        ELSE
            RAISE EXCEPTION 'Unknown operation' USING ERRCODE = '22023';
    END CASE;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, event_action, 'account', target_account::text, 'success');
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_set_leadership(session_digest text, target_tenant uuid,
                                                     target_user text, leadership boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
    event_action text;
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO subject FROM naap_auth.credential
    WHERE tenant_id = target_tenant AND username = target_user AND enabled
      AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active user not found in group' USING ERRCODE = 'P0002';
    END IF;
    IF subject.team_lead = leadership THEN
        RETURN;
    END IF;
    UPDATE naap_auth.credential SET team_lead = leadership WHERE username = subject.username;
    event_action := CASE WHEN leadership THEN 'team_lead.granted' ELSE 'team_lead.revoked' END;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, event_action, 'account', subject.account_id::text, 'success');
END;
$function$;

ALTER FUNCTION naap_auth.general_admin_directory(text, uuid) RENAME TO operational_directory;
REVOKE EXECUTE ON FUNCTION naap_auth.operational_directory(text, uuid) FROM naap_general_admin_api;

CREATE FUNCTION naap_auth.general_admin_directory(session_digest text, target_tenant uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    directory jsonb := naap_auth.operational_directory(session_digest, target_tenant);
BEGIN
    IF target_tenant IS NULL THEN
        RETURN directory;
    END IF;
    RETURN jsonb_set(directory, '{users}', coalesce((
        SELECT jsonb_agg(CASE WHEN c.team_lead THEN person.value || jsonb_build_object('role', 'team-lead')
                              ELSE person.value END ORDER BY person.ordinality)
        FROM jsonb_array_elements(directory->'users') WITH ORDINALITY AS person(value, ordinality)
        JOIN naap_auth.credential AS c ON c.username = person.value->>'username' AND c.tenant_id = target_tenant
    ), '[]'::jsonb));
END;
$function$;

CREATE FUNCTION naap_auth.team_directory(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp()
      AND c.enabled AND c.team_lead AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    FOR SHARE OF c, s;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active team lead required' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('group', (SELECT name FROM naap_portfolio.tenant WHERE tenant_id = actor.tenant_id),
        'members', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', a.display_name, 'lead', c.team_lead, 'clients', coalesce((
                SELECT jsonb_agg(jsonb_build_object('city', m.name, 'entity', o.name) ORDER BY m.name, o.name, g.assignment_id)
                FROM naap_portfolio.assignment AS g
                JOIN naap_portfolio.municipality AS m ON (m.tenant_id, m.ibge_code) = (g.tenant_id, g.municipality_code)
                LEFT JOIN naap_portfolio.organization AS o ON (o.tenant_id, o.cnpj) = (g.tenant_id, g.cnpj)
                WHERE (g.tenant_id, g.account_id) = (c.tenant_id, c.account_id) AND g.revoked_at IS NULL
            ), '[]'::jsonb)) ORDER BY a.display_name, a.account_id)
            FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            WHERE c.tenant_id = actor.tenant_id AND c.username <> actor.username
              AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
        ), '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_login_ready(text, text), naap_auth.general_admin_accounts(text),
    naap_auth.general_admin_account_change(text, text, jsonb),
    naap_auth.general_admin_set_leadership(text, uuid, text, boolean), naap_auth.general_admin_directory(text, uuid),
    naap_auth.team_directory(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_login_ready(text, text), naap_auth.general_admin_accounts(text),
    naap_auth.general_admin_account_change(text, text, jsonb),
    naap_auth.general_admin_set_leadership(text, uuid, text, boolean), naap_auth.general_admin_directory(text, uuid)
    TO naap_general_admin_api;
GRANT EXECUTE ON FUNCTION naap_auth.team_directory(text) TO naap_portfolio_api;
