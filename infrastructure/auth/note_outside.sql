-- Migração 0037: notas de clientes fora da carteira. O relatório pode ser de um município ou entidade que não está
-- cadastrado na carteira do contador (ou do grupo): o documento guarda o código IBGE e o nome da entidade lidos do
-- relatório, sem vínculo com o cadastro. Os documentos da carteira continuam ligados ao cadastro (e saem junto com ele).

ALTER TABLE naap_auth.note_document
    ALTER COLUMN municipality_code DROP NOT NULL,
    ADD COLUMN outside_ibge text CHECK (outside_ibge ~ '^[0-9]{7}$'),
    ADD COLUMN outside_entity text NOT NULL DEFAULT '' CHECK (char_length(outside_entity) <= 300),
    ADD CONSTRAINT note_document_client CHECK ((municipality_code IS NULL) <> (outside_ibge IS NULL)),
    ADD CONSTRAINT note_document_outside_cnpj CHECK (outside_ibge IS NULL OR cnpj IS NULL);
CREATE UNIQUE INDEX note_document_outside_year
    ON naap_auth.note_document (tenant_id, account_id, outside_ibge, lower(outside_entity), fiscal_year)
    WHERE outside_ibge IS NOT NULL;

CREATE OR REPLACE FUNCTION naap_auth.notes_json(item naap_auth.note_document, full_detail boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.document_id, 'municipality', coalesce(item.municipality_code, item.outside_ibge),
        'cnpj', item.cnpj, 'outside', item.outside_ibge IS NOT NULL, 'entity', item.outside_entity,
        'client', item.client_name, 'year', item.fiscal_year, 'count', jsonb_array_length(item.notes),
        'amounts_source', item.amounts_source, 'source_analysis', item.source_analysis,
        'has_bf', item.sources ? 'bf', 'created_at', item.created_at, 'updated_at', item.updated_at)
    || CASE WHEN full_detail THEN jsonb_build_object(
        'profile', item.profile, 'amounts', item.amounts, 'amounts_imported_at', item.amounts_imported_at,
        'notes', item.notes, 'notes_revision', item.notes_revision, 'sources', item.sources, 'fills', item.fills,
        'municipality_name', (SELECT m.name FROM naap_portfolio.municipality AS m
                              WHERE m.tenant_id = item.tenant_id AND m.ibge_code = item.municipality_code))
       ELSE '{}'::jsonb END;
$function$;

-- Abre (ou cria) as notas de um cliente fora da carteira, identificado pelo código IBGE e pelo nome da entidade.
-- A ficha vem do exercício anterior do mesmo cliente, como nos da carteira.
CREATE FUNCTION naap_auth.notes_open_outside(session_digest text, p_ibge text, p_entity text, p_client text,
                                             p_year integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    entity text := left(btrim(coalesce(p_entity, '')), 300);
    item naap_auth.note_document;
BEGIN
    IF p_ibge !~ '^[0-9]{7}$' OR char_length(btrim(coalesce(p_client, ''))) = 0 THEN
        RAISE EXCEPTION 'Invalid client' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO item FROM naap_auth.note_document
    WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND outside_ibge = p_ibge
      AND lower(outside_entity) = lower(entity) AND fiscal_year = p_year;
    IF FOUND THEN
        RETURN naap_auth.notes_json(item, true) || jsonb_build_object('created', false);
    END IF;
    IF (SELECT count(*) FROM naap_auth.note_document
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id) >= 200 THEN
        RAISE EXCEPTION 'Too many documents' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.note_document (tenant_id, account_id, municipality_code, outside_ibge, outside_entity,
                                         client_name, fiscal_year, profile)
    VALUES (actor.tenant_id, actor.account_id, NULL, p_ibge, entity, left(btrim(p_client), 300), p_year,
            coalesce((SELECT d.profile FROM naap_auth.note_document AS d
                      WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id
                        AND d.outside_ibge = p_ibge AND lower(d.outside_entity) = lower(entity)
                        AND d.fiscal_year < p_year
                      ORDER BY d.fiscal_year DESC LIMIT 1), '{}'::jsonb))
    RETURNING * INTO item;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notes.created', 'municipality', 'fora:' || p_ibge, 'success');
    RETURN naap_auth.notes_json(item, true) || jsonb_build_object('created', true);
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notes_sources(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document;
    analysis naap_auth.balance_analysis;
    prior naap_auth.note_document;
BEGIN
    SELECT * INTO item FROM naap_auth.note_document
    WHERE document_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
    END IF;
    -- Análise de balanços só existe para clientes da carteira (municipality_code nulo não encontra nada).
    SELECT * INTO analysis FROM naap_auth.balance_analysis AS a
    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id AND a.status = 'concluida'
      AND a.municipality_code = item.municipality_code AND a.cnpj IS NOT DISTINCT FROM item.cnpj
      AND a.fiscal_year = item.fiscal_year
    ORDER BY (a.analysis_id = item.source_analysis) DESC, a.updated_at DESC LIMIT 1;
    SELECT * INTO prior FROM naap_auth.note_document AS d
    WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id
      AND d.municipality_code IS NOT DISTINCT FROM item.municipality_code
      AND d.outside_ibge IS NOT DISTINCT FROM item.outside_ibge
      AND lower(d.outside_entity) = lower(item.outside_entity)
      AND d.cnpj IS NOT DISTINCT FROM item.cnpj AND d.fiscal_year = item.fiscal_year - 1;
    RETURN jsonb_build_object(
        'analysis', CASE WHEN analysis.analysis_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', analysis.analysis_id, 'updated_at', analysis.updated_at, 'model', analysis.model,
            'extraction', analysis.extraction, 'notes', coalesce(analysis.notes, '[]'::jsonb)) END,
        'previous', CASE WHEN prior.document_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', prior.document_id, 'year', prior.fiscal_year, 'notes', prior.notes, 'amounts', prior.amounts) END);
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notes_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    DELETE FROM naap_auth.note_document WHERE document_id = target;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'notes.deleted', 'municipality',
            coalesce(item.municipality_code, 'fora:' || item.outside_ibge)
            || CASE WHEN item.cnpj IS NULL THEN '' ELSE ':' || item.cnpj END, 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.notes_open_outside(text, text, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.notes_open_outside(text, text, text, text, integer) TO naap_portfolio_api;
