-- Troca da própria senha por contadores e líderes, e senha provisória obrigatória
-- para contas criadas pela Gestão ou redefinidas pela CLI.
ALTER TABLE naap_auth.credential ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

CREATE FUNCTION naap_auth.change_own_password(session_digest text, verified_hash text, new_hash text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp()
      AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    FOR UPDATE OF c;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active operational session required' USING ERRCODE = '42501';
    END IF;
    IF actor.password_hash IS DISTINCT FROM verified_hash THEN
        RAISE EXCEPTION 'Password changed concurrently' USING ERRCODE = '40001';
    END IF;
    UPDATE naap_auth.credential SET password_hash = new_hash, must_change_password = false
    WHERE username = actor.username;
    -- Encerra as outras sessões abertas; a atual continua válida.
    DELETE FROM naap_auth.session WHERE username = actor.username AND token_digest <> session_digest;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'account.password_changed', 'account', actor.account_id::text, 'success');
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_require_password_change(session_digest text, target_tenant uuid, target_user text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    UPDATE naap_auth.credential SET must_change_password = true
    WHERE tenant_id = target_tenant AND username = target_user
      AND NOT general_admin AND temporary_admin_until IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Operational user not found in group' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.change_own_password(text, text, text),
    naap_auth.general_admin_require_password_change(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.change_own_password(text, text, text) TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_require_password_change(text, uuid, text) TO naap_general_admin_api;
