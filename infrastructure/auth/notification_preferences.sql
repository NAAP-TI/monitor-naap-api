CREATE TABLE naap_auth.notification_preference (
    username text PRIMARY KEY REFERENCES naap_auth.credential (username),
    publications boolean NOT NULL,
    changes boolean NOT NULL,
    deadlines boolean NOT NULL
);

CREATE FUNCTION naap_auth.notification_preferences(session_digest text, choices jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
    settings jsonb;
BEGIN
    IF session_user = 'naap_general_admin_api' THEN
        actor := naap_auth.require_general_admin(session_digest);
    ELSIF session_user = 'naap_portfolio_api' THEN
        SELECT c.* INTO actor
        FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
        WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled
          AND NOT c.general_admin AND (c.temporary_admin_until IS NULL OR c.temporary_admin_until > clock_timestamp())
        FOR SHARE OF c, s;
    END IF;
    IF actor.username IS NULL THEN
        RAISE EXCEPTION 'Active session required' USING ERRCODE = '42501';
    END IF;

    IF choices IS NOT NULL THEN
        INSERT INTO naap_auth.notification_preference AS p (username, publications, changes, deadlines)
        VALUES (actor.username, (choices->>'publications')::boolean, (choices->>'changes')::boolean,
                (choices->>'deadlines')::boolean)
        ON CONFLICT (username) DO UPDATE SET publications = EXCLUDED.publications,
            changes = EXCLUDED.changes, deadlines = EXCLUDED.deadlines
        WHERE (p.publications, p.changes, p.deadlines) IS DISTINCT FROM
              (EXCLUDED.publications, EXCLUDED.changes, EXCLUDED.deadlines);
        IF FOUND THEN
            INSERT INTO naap_portfolio.audit_event
                (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
            VALUES (actor.tenant_id, actor.account_id, 'notification_preferences.updated',
                    'notification_preferences', actor.account_id::text, 'success');
        END IF;
    END IF;
    SELECT jsonb_build_object('publications', publications, 'changes', changes, 'deadlines', deadlines)
    INTO settings FROM naap_auth.notification_preference WHERE username = actor.username;
    RETURN coalesce(settings, '{"publications":false,"changes":false,"deadlines":false}'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.notification_preferences(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.notification_preferences(text, jsonb)
    TO naap_portfolio_api, naap_general_admin_api;
