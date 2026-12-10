CREATE FUNCTION naap_auth.ordinary_login_ready(target_user text, verified_hash text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    PERFORM 1 FROM naap_auth.credential
    WHERE username = target_user AND password_hash = verified_hash AND enabled AND NOT general_admin
      AND (temporary_admin_until IS NULL OR temporary_admin_until > clock_timestamp())
    FOR SHARE;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.ordinary_login_ready(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.ordinary_login_ready(text, text) TO naap_portfolio_api;
