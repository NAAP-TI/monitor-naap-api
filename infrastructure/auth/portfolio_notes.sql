CREATE TABLE naap_auth.portfolio_note (
    note_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    municipality_code text NOT NULL,
    cnpj text,
    content text NOT NULL CHECK (char_length(content) <= 2000),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    UNIQUE NULLS NOT DISTINCT (tenant_id, account_id, municipality_code, cnpj),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id),
    FOREIGN KEY (tenant_id, municipality_code) REFERENCES naap_portfolio.municipality (tenant_id, ibge_code),
    FOREIGN KEY (tenant_id, municipality_code, cnpj)
        REFERENCES naap_portfolio.organization (tenant_id, municipality_code, cnpj)
);

CREATE FUNCTION naap_auth.portfolio_note(session_digest text, p_municipality text, p_cnpj text,
                                        p_content text, p_revision integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
    current_note naap_auth.portfolio_note;
BEGIN
    SELECT c.* INTO actor
    FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled
      AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    FOR SHARE OF c, s;
    IF actor.username IS NULL THEN
        RAISE EXCEPTION 'Active member session required' USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM naap_portfolio.assignment AS a
    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id
      AND a.municipality_code = p_municipality AND a.revoked_at IS NULL
      AND (a.cnpj IS NULL OR a.cnpj = p_cnpj)
    FOR SHARE OF a;
    IF NOT FOUND OR (p_cnpj IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM naap_portfolio.organization AS o
        WHERE o.tenant_id = actor.tenant_id AND o.municipality_code = p_municipality AND o.cnpj = p_cnpj
    )) THEN
        RAISE EXCEPTION 'Portfolio item outside scope' USING ERRCODE = 'P0002';
    END IF;

    IF p_content IS NOT NULL THEN
        IF p_revision = 0 THEN
            INSERT INTO naap_auth.portfolio_note (tenant_id, account_id, municipality_code, cnpj, content)
            VALUES (actor.tenant_id, actor.account_id, p_municipality, p_cnpj, p_content)
            ON CONFLICT (tenant_id, account_id, municipality_code, cnpj) DO NOTHING
            RETURNING * INTO current_note;
        ELSE
            UPDATE naap_auth.portfolio_note AS n SET content = p_content, revision = n.revision + 1
            WHERE n.tenant_id = actor.tenant_id AND n.account_id = actor.account_id
              AND n.municipality_code = p_municipality AND n.cnpj IS NOT DISTINCT FROM p_cnpj
              AND n.revision = p_revision
            RETURNING n.* INTO current_note;
        END IF;
        IF current_note.note_id IS NULL THEN
            RAISE EXCEPTION 'Note revision changed' USING ERRCODE = '40001';
        END IF;
        INSERT INTO naap_portfolio.audit_event
            (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
        VALUES (actor.tenant_id, actor.account_id, 'portfolio_note.updated', 'portfolio_note',
                current_note.note_id::text, 'success');
    ELSE
        SELECT n.* INTO current_note FROM naap_auth.portfolio_note AS n
        WHERE n.tenant_id = actor.tenant_id AND n.account_id = actor.account_id
          AND n.municipality_code = p_municipality AND n.cnpj IS NOT DISTINCT FROM p_cnpj;
    END IF;
    RETURN jsonb_build_object('content', coalesce(current_note.content, ''),
                              'revision', coalesce(current_note.revision, 0));
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.portfolio_note(text, text, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.portfolio_note(text, text, text, text, integer) TO naap_portfolio_api;
