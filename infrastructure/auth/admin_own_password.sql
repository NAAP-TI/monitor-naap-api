-- Migração 0017: o administrador geral troca a própria senha em Meu perfil.
-- Exige a sessão de Gestão ativa e a senha atual (conferida pela API); encerra as outras sessões dele.

CREATE FUNCTION naap_auth.general_admin_own_credential(session_digest text)
    RETURNS TABLE (username text, password_hash text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN QUERY SELECT actor.username, actor.password_hash;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_change_own_password(session_digest text, verified_hash text, new_hash text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor FROM naap_auth.credential AS c JOIN naap_auth.general_session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled AND c.general_admin
    FOR UPDATE OF c;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'General administrator required' USING ERRCODE = '42501';
    END IF;
    IF actor.password_hash IS DISTINCT FROM verified_hash THEN
        RAISE EXCEPTION 'Password changed concurrently' USING ERRCODE = '40001';
    END IF;
    UPDATE naap_auth.credential SET password_hash = new_hash, must_change_password = false
    WHERE username = actor.username;
    DELETE FROM naap_auth.general_session WHERE username = actor.username AND token_digest <> session_digest;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, 'general-admin:' || actor.account_id, 'account.password_changed', 'account',
            actor.account_id::text, 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_own_credential(text),
    naap_auth.general_admin_change_own_password(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_own_credential(text),
    naap_auth.general_admin_change_own_password(text, text, text) TO naap_general_admin_api;
