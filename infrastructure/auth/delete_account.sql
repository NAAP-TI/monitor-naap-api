-- Migração 0019: exclusão definitiva de contador ou líder pela Gestão.
-- Só para contas já desativadas, de grupos operacionais. Apaga a conta e os dados dela (sessões, alertas,
-- canais e preferências, anotações, avisos publicados, solicitações, atribuições e a auditoria de autoria dela).
-- Fica registrado apenas o evento 'account.deleted' feito pela administração.

CREATE FUNCTION naap_auth.general_admin_delete_account(session_digest text, target_tenant uuid, target_user text)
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
    WHERE tenant_id = target_tenant AND username = target_user
      AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found in group' USING ERRCODE = 'P0002';
    END IF;
    IF subject.enabled THEN
        RAISE EXCEPTION 'Disable the account before deleting it' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM naap_auth.demo_group WHERE owner_username = subject.username) THEN
        RAISE EXCEPTION 'Demo owner cannot be deleted' USING ERRCODE = '42501';
    END IF;

    DELETE FROM naap_auth.alert
    WHERE username = subject.username
       OR dedupe_key IN (SELECT 'aviso:' || notice_id FROM naap_auth.notice WHERE author_username = subject.username);
    DELETE FROM naap_auth.notification_channel WHERE username = subject.username;
    DELETE FROM naap_auth.notification_preference WHERE username = subject.username;
    DELETE FROM naap_auth.session WHERE username = subject.username;
    DELETE FROM naap_auth.access_request
    WHERE requester_username = subject.username OR target_username = subject.username;
    DELETE FROM naap_auth.notice WHERE author_username = subject.username;
    DELETE FROM naap_auth.portfolio_note WHERE tenant_id = subject.tenant_id AND account_id = subject.account_id;
    DELETE FROM naap_portfolio.assignment WHERE tenant_id = subject.tenant_id AND account_id = subject.account_id;
    DELETE FROM naap_portfolio.audit_event WHERE tenant_id = subject.tenant_id AND actor_account_id = subject.account_id;
    DELETE FROM naap_auth.credential WHERE username = subject.username;
    DELETE FROM naap_portfolio.account WHERE tenant_id = subject.tenant_id AND account_id = subject.account_id;

    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, 'account.deleted', 'account',
            subject.account_id::text, 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_delete_account(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_delete_account(text, uuid, text) TO naap_general_admin_api;
