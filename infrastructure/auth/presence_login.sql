-- Organograma (migração 0032): o login também conta como acesso. Antes só o sinal da SPA (a cada
-- minuto, com o menu aberto) gravava last_seen_at; quem entrava e saía logo, ou parava na troca de
-- senha do primeiro acesso, aparecia como "nunca acessou".
CREATE FUNCTION naap_auth.session_seen()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    UPDATE naap_auth.credential SET last_seen_at = clock_timestamp() WHERE username = NEW.username;
    RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.session_seen() FROM PUBLIC;

CREATE TRIGGER session_seen AFTER INSERT ON naap_auth.session
    FOR EACH ROW EXECUTE FUNCTION naap_auth.session_seen();
