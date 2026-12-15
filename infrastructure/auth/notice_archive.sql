-- Migração 0027: avisos arquivados na Gestão.
-- Arquivar continua só escondendo o aviso (archived_at). Aqui o administrador geral consulta os arquivados,
-- restaura um aviso para o mural ou o exclui de vez (com os alertas do sino gerados por ele).
-- Só avisos já arquivados podem ser excluídos.

CREATE FUNCTION naap_auth.general_admin_archived_notices(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(naap_auth.notice_json(n, actor.username) || jsonb_build_object('archived_at', n.archived_at)
                         ORDER BY n.archived_at DESC)
        FROM (SELECT * FROM naap_auth.notice WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 500) AS n
    ), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_archived_notice_change(session_digest text, operation text, target uuid)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    targets uuid[];
BEGIN
    IF operation NOT IN ('restore', 'delete', 'delete-all') THEN
        RAISE EXCEPTION 'Unknown operation' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(notice_id), '{}') INTO targets FROM (
        SELECT notice_id FROM naap_auth.notice
        WHERE archived_at IS NOT NULL AND (operation = 'delete-all' OR notice_id = target)
        FOR UPDATE
    ) AS locked;
    IF operation <> 'delete-all' AND cardinality(targets) = 0 THEN
        RAISE EXCEPTION 'Archived notice not found' USING ERRCODE = 'P0002';
    END IF;

    IF operation = 'restore' THEN
        UPDATE naap_auth.notice SET archived_at = NULL WHERE notice_id = ANY (targets);
    ELSE
        DELETE FROM naap_auth.alert WHERE dedupe_key IN (SELECT 'aviso:' || id FROM unnest(targets) AS id);
        DELETE FROM naap_auth.notice WHERE notice_id = ANY (targets);
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    SELECT actor.tenant_id, actor.account_id,
           CASE operation WHEN 'restore' THEN 'notice.restored' ELSE 'notice.deleted' END,
           'notice', id::text, 'success'
    FROM unnest(targets) AS id;
    RETURN cardinality(targets);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_archived_notices(text),
    naap_auth.general_admin_archived_notice_change(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_archived_notices(text),
    naap_auth.general_admin_archived_notice_change(text, text, uuid) TO naap_general_admin_api;
