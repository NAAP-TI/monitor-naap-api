-- Migração 0039: análise de balanços e notas explicativas ligadas pelo mesmo cliente e exercício.
-- As notas passam a ver a análise mais recente do cliente (qualquer situação), as conferências dela e os PDFs
-- enviados (Balanço Financeiro ou arquivo completo), para ler o BF sem enviar o arquivo de novo.

CREATE OR REPLACE FUNCTION naap_auth.notes_sources(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document;
    analysis naap_auth.balance_analysis;
    latest naap_auth.balance_analysis;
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
    SELECT * INTO latest FROM naap_auth.balance_analysis AS a
    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id
      AND a.municipality_code = item.municipality_code AND a.cnpj IS NOT DISTINCT FROM item.cnpj
      AND a.fiscal_year = item.fiscal_year
    ORDER BY (a.status = 'concluida') DESC, a.updated_at DESC LIMIT 1;
    SELECT * INTO prior FROM naap_auth.note_document AS d
    WHERE d.tenant_id = actor.tenant_id AND d.account_id = actor.account_id
      AND d.municipality_code IS NOT DISTINCT FROM item.municipality_code
      AND d.outside_ibge IS NOT DISTINCT FROM item.outside_ibge
      AND lower(d.outside_entity) = lower(item.outside_entity)
      AND d.cnpj IS NOT DISTINCT FROM item.cnpj AND d.fiscal_year = item.fiscal_year - 1;
    RETURN jsonb_build_object(
        'analysis', CASE WHEN analysis.analysis_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', analysis.analysis_id, 'updated_at', analysis.updated_at, 'model', analysis.model,
            'extraction', analysis.extraction, 'notes', coalesce(analysis.notes, '[]'::jsonb),
            'checks', coalesce(analysis.checks, '[]'::jsonb)) END,
        'linked', CASE WHEN latest.analysis_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', latest.analysis_id, 'status', latest.status, 'updated_at', latest.updated_at,
            'checks', coalesce(latest.checks, '[]'::jsonb),
            'pdfs', (SELECT count(*) FROM naap_auth.balance_file AS f
                     WHERE f.analysis_id = latest.analysis_id AND f.media_type = 'pdf'
                       AND f.statement IN ('bf', 'completo'))) END,
        'previous', CASE WHEN prior.document_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', prior.document_id, 'year', prior.fiscal_year, 'notes', prior.notes, 'amounts', prior.amounts) END);
END;
$function$;

-- PDFs da análise ligada às notas que podem trazer o Balanço Financeiro: primeiro os marcados como BF.
CREATE FUNCTION naap_auth.notes_analysis_files(session_digest text, target uuid)
    RETURNS TABLE (file_name text, content bytea) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    linked jsonb := naap_auth.notes_sources(session_digest, target) -> 'linked';
BEGIN
    IF linked IS NULL OR jsonb_typeof(linked) = 'null' THEN
        RETURN;
    END IF;
    RETURN QUERY
        SELECT f.file_name, f.content FROM naap_auth.balance_file AS f
        WHERE f.analysis_id = (linked ->> 'id')::uuid AND f.media_type = 'pdf' AND f.statement IN ('bf', 'completo')
        ORDER BY (f.statement = 'bf') DESC, f.created_at
        LIMIT 4;
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.notes_analysis_files(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.notes_analysis_files(text, uuid) TO naap_portfolio_api;
