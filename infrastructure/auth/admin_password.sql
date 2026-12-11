-- Painel de acesso na Gestão: o administrador geral redefine a senha de um contador ou líder
-- e decide se ela precisa ser trocada no próximo login.
CREATE FUNCTION naap_auth.general_admin_set_password(session_digest text, target_tenant uuid, target_user text,
                                                     new_hash text, change_on_login boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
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
    UPDATE naap_auth.credential
    SET password_hash = coalesce(new_hash, password_hash), must_change_password = change_on_login
    WHERE username = subject.username;
    IF new_hash IS NOT NULL THEN
        DELETE FROM naap_auth.session WHERE username = subject.username;
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id,
            CASE WHEN new_hash IS NULL THEN 'account.password_policy_changed' ELSE 'account.password_set_by_admin' END,
            'account', subject.account_id::text, 'success');
END;
$function$;

-- Diretório do grupo passa a informar se a conta precisa trocar a senha no próximo login.
CREATE OR REPLACE FUNCTION naap_auth.general_admin_directory(session_digest text, target_tenant uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    directory jsonb := naap_auth.operational_directory(session_digest, target_tenant);
BEGIN
    IF target_tenant IS NULL THEN
        RETURN directory;
    END IF;
    RETURN jsonb_set(directory, '{users}', coalesce((
        SELECT jsonb_agg(person.value
                         || CASE WHEN c.team_lead THEN jsonb_build_object('role', 'team-lead') ELSE '{}'::jsonb END
                         || jsonb_build_object('change_on_login', c.must_change_password)
                         ORDER BY person.ordinality)
        FROM jsonb_array_elements(directory->'users') WITH ORDINALITY AS person(value, ordinality)
        JOIN naap_auth.credential AS c ON c.username = person.value->>'username' AND c.tenant_id = target_tenant
    ), '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_set_password(text, uuid, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_set_password(text, uuid, text, text, boolean) TO naap_general_admin_api;
