-- Migração 0047: o que acompanha quem muda de grupo e as anotações de clientes que saíram da carteira.
-- Quem muda de grupo leva também as rotinas pessoais e o sino deixa de mostrar os avisos do grupo antigo.
-- A anotação particular de um cliente continua legível pela dona depois que o cliente sai da carteira dela
-- (passagem de carteira, mudança de grupo, remoção), só para leitura; editar segue exigindo o cliente na
-- carteira. Cada anotação continua presa à conta que a escreveu: quem assume o cliente não a vê.

CREATE OR REPLACE FUNCTION naap_auth.carry_personal_data(subject naap_auth.credential, destination uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    source uuid := subject.tenant_id;
    new_cities text[];
    new_entities text[];
BEGIN
    INSERT INTO naap_portfolio.account (tenant_id, account_id, display_name)
    SELECT destination, a.account_id, a.display_name FROM naap_portfolio.account AS a
    WHERE a.tenant_id = source AND a.account_id = subject.account_id
    ON CONFLICT (tenant_id, account_id) DO UPDATE SET display_name = EXCLUDED.display_name;
    WITH used AS (
        SELECT municipality_code FROM naap_auth.balance_analysis WHERE tenant_id = source AND account_id = subject.account_id
        UNION SELECT municipality_code FROM naap_auth.note_document
              WHERE tenant_id = source AND account_id = subject.account_id AND municipality_code IS NOT NULL
        UNION SELECT municipality_code FROM naap_auth.portfolio_note WHERE tenant_id = source AND account_id = subject.account_id
    ), added AS (
        INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name)
        SELECT destination, m.ibge_code, m.name FROM naap_portfolio.municipality AS m JOIN used ON used.municipality_code = m.ibge_code
        WHERE m.tenant_id = source
          AND NOT EXISTS (SELECT 1 FROM naap_portfolio.municipality AS d WHERE d.tenant_id = destination AND d.ibge_code = m.ibge_code)
        RETURNING ibge_code
    )
    SELECT coalesce(array_agg(ibge_code), '{}') INTO new_cities FROM added;

    WITH used AS (
        SELECT cnpj FROM naap_auth.balance_analysis WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL
        UNION SELECT cnpj FROM naap_auth.note_document
              WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL AND municipality_code IS NOT NULL
        UNION SELECT cnpj FROM naap_auth.portfolio_note WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL
    ), added AS (
        INSERT INTO naap_portfolio.organization (tenant_id, cnpj, municipality_code, name, monitoring_enabled)
        SELECT destination, o.cnpj, o.municipality_code, o.name, false
        FROM naap_portfolio.organization AS o JOIN used ON used.cnpj = o.cnpj
        WHERE o.tenant_id = source
          AND NOT EXISTS (SELECT 1 FROM naap_portfolio.organization AS d WHERE d.tenant_id = destination AND d.cnpj = o.cnpj)
        RETURNING cnpj
    )
    SELECT coalesce(array_agg(cnpj), '{}') INTO new_entities FROM added;

    UPDATE naap_portfolio.organization SET archived_at = clock_timestamp()
    WHERE tenant_id = destination AND cnpj = ANY (new_entities);
    UPDATE naap_portfolio.municipality SET archived_at = clock_timestamp()
    WHERE tenant_id = destination AND ibge_code = ANY (new_cities);

    UPDATE naap_auth.balance_analysis SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.note_document SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.portfolio_note SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.suggestion SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.routine_run SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.routine_question SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    -- Rotinas pessoais (checklists, POPs e perguntas guardadas pela pessoa) vão junto; as do grupo ficam.
    UPDATE naap_auth.routine SET tenant_id = destination
    WHERE scope = 'pessoal' AND tenant_id = source AND account_id = subject.account_id;
    -- O sino perde os avisos do grupo antigo; avisos do sistema (para todos) e os demais alertas ficam.
    DELETE FROM naap_auth.alert AS al
    WHERE al.username = subject.username AND al.topic = 'notices'
      AND al.dedupe_key IN (SELECT 'aviso:' || n.notice_id FROM naap_auth.notice AS n WHERE n.tenant_id = source);
    UPDATE naap_auth.ai_usage SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    DELETE FROM naap_auth.ai_quota AS q WHERE q.tenant_id = destination AND q.account_id = subject.account_id
        AND EXISTS (SELECT 1 FROM naap_auth.ai_quota AS s WHERE s.tenant_id = source AND s.account_id = subject.account_id);
    UPDATE naap_auth.ai_quota SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
END;
$function$;

-- Corrige quem já mudou de grupo antes desta migração: rotinas pessoais acompanham a conta atual.
UPDATE naap_auth.routine AS r SET tenant_id = c.tenant_id
FROM naap_auth.credential AS c
WHERE r.scope = 'pessoal' AND r.account_id = c.account_id AND r.tenant_id <> c.tenant_id
  AND NOT c.general_admin AND c.temporary_admin_until IS NULL
  AND EXISTS (SELECT 1 FROM naap_portfolio.account AS a WHERE (a.tenant_id, a.account_id) = (c.tenant_id, c.account_id));

-- Anotação: ler a própria anotação não depende mais do cliente estar na carteira; gravar, sim.
CREATE OR REPLACE FUNCTION naap_auth.portfolio_note(session_digest text, p_municipality text, p_cnpj text,
                                                   p_content text, p_revision integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
    current_note naap_auth.portfolio_note;
    assigned boolean;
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
    assigned := FOUND AND (p_cnpj IS NULL OR EXISTS (
        SELECT 1 FROM naap_portfolio.organization AS o
        WHERE o.tenant_id = actor.tenant_id AND o.municipality_code = p_municipality AND o.cnpj = p_cnpj
    ));

    IF p_content IS NULL THEN
        SELECT n.* INTO current_note FROM naap_auth.portfolio_note AS n
        WHERE n.tenant_id = actor.tenant_id AND n.account_id = actor.account_id
          AND n.municipality_code = p_municipality AND n.cnpj IS NOT DISTINCT FROM p_cnpj;
        IF current_note.note_id IS NULL AND NOT assigned THEN
            RAISE EXCEPTION 'Portfolio item outside scope' USING ERRCODE = 'P0002';
        END IF;
        RETURN jsonb_build_object('content', coalesce(current_note.content, ''),
                                  'revision', coalesce(current_note.revision, 0),
                                  'editable', assigned);
    END IF;

    IF NOT assigned THEN
        RAISE EXCEPTION 'Portfolio item outside scope' USING ERRCODE = 'P0002';
    END IF;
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
    RETURN jsonb_build_object('content', current_note.content, 'revision', current_note.revision, 'editable', true);
END;
$function$;

-- Anotações da própria pessoa sobre clientes que não estão mais na carteira dela (só leitura).
CREATE FUNCTION naap_auth.portfolio_notes_kept(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor
    FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled
      AND NOT c.general_admin AND c.temporary_admin_until IS NULL;
    IF actor.username IS NULL THEN
        RAISE EXCEPTION 'Active member session required' USING ERRCODE = '42501';
    END IF;
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'ibge', n.municipality_code, 'cnpj', n.cnpj, 'city', m.name,
            'name', coalesce(o.name, m.name), 'content', n.content
        ) ORDER BY m.name, o.name NULLS FIRST)
        FROM naap_auth.portfolio_note AS n
        JOIN naap_portfolio.municipality AS m ON (m.tenant_id, m.ibge_code) = (n.tenant_id, n.municipality_code)
        LEFT JOIN naap_portfolio.organization AS o
            ON (o.tenant_id, o.municipality_code, o.cnpj) = (n.tenant_id, n.municipality_code, n.cnpj)
        WHERE n.tenant_id = actor.tenant_id AND n.account_id = actor.account_id AND btrim(n.content) <> ''
          AND NOT EXISTS (
              SELECT 1 FROM naap_portfolio.assignment AS a
              WHERE (a.tenant_id, a.account_id) = (actor.tenant_id, actor.account_id)
                AND a.municipality_code = n.municipality_code AND a.revoked_at IS NULL
                AND (a.cnpj IS NULL OR a.cnpj = n.cnpj))
    ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.carry_personal_data(naap_auth.credential, uuid),
    naap_auth.portfolio_note(text, text, text, text, integer),
    naap_auth.portfolio_notes_kept(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.portfolio_note(text, text, text, text, integer),
    naap_auth.portfolio_notes_kept(text) TO naap_portfolio_api;
