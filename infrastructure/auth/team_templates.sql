-- Migração 0033: modelos de notas do time (.docx com os campos grifados) e preenchimento a partir dos dados brutos.
-- O time do grupo envia o Word padrão uma vez (por demonstrativo); cada trecho grifado vira um campo com conteúdo
-- sugerido pelo sistema e conferido pelo contador. Em cada documento de notas, o contador envia o demonstrativo em PDF
-- (lido sem IA, só o resultado fica guardado), informa o que não está nele (ex.: deduções do FUNDEB) e baixa o Word.

CREATE TABLE naap_auth.note_template (
    template_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES naap_portfolio.tenant ON DELETE CASCADE,
    created_by uuid,
    created_by_name text NOT NULL DEFAULT '',
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    statement text NOT NULL CHECK (statement IN ('bf', 'bp', 'bo', 'dvp', 'dfc', 'geral')),
    file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
    fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by_name text NOT NULL DEFAULT '',
    FOREIGN KEY (tenant_id, created_by) REFERENCES naap_portfolio.account (tenant_id, account_id)
        ON DELETE SET NULL (created_by)
);
CREATE INDEX note_template_tenant ON naap_auth.note_template (tenant_id, updated_at DESC);

-- Dados brutos lidos (sources.bf), dados informados (sources.dados) e ajustes por campo de cada modelo (fills).
ALTER TABLE naap_auth.note_document
    ADD COLUMN sources jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(sources) = 'object'),
    ADD COLUMN fills jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fills) = 'object');

CREATE OR REPLACE FUNCTION naap_auth.notes_json(item naap_auth.note_document, full_detail boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.document_id, 'municipality', item.municipality_code, 'cnpj', item.cnpj,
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

-- Quem pode alterar ou excluir um modelo: quem enviou ou a liderança do grupo.
CREATE FUNCTION naap_auth.note_template_json(actor naap_auth.credential, item naap_auth.note_template,
                                             with_fields boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.template_id, 'name', item.name, 'statement', item.statement, 'file_name', item.file_name,
        'size', octet_length(item.content), 'count', jsonb_array_length(item.fields),
        'pending', (SELECT count(*) FROM jsonb_array_elements(item.fields) AS f
                    WHERE f ->> 'suggested' = 'false' AND NOT coalesce((f ->> 'reviewed')::boolean, false)),
        'created_by_name', item.created_by_name, 'updated_by_name', item.updated_by_name,
        'created_at', item.created_at, 'updated_at', item.updated_at,
        'can_edit', item.created_by = actor.account_id OR actor.team_lead)
    || CASE WHEN with_fields THEN jsonb_build_object('fields', item.fields) ELSE '{}'::jsonb END;
$function$;

CREATE FUNCTION naap_auth.note_template_owned(actor naap_auth.credential, target uuid, for_change boolean)
    RETURNS naap_auth.note_template LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_auth.note_template;
BEGIN
    SELECT * INTO item FROM naap_auth.note_template WHERE template_id = target AND tenant_id = actor.tenant_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Template not found' USING ERRCODE = 'P0002';
    END IF;
    IF for_change AND item.created_by IS DISTINCT FROM actor.account_id AND NOT actor.team_lead THEN
        RAISE EXCEPTION 'Only the author or the team lead can change a template' USING ERRCODE = '42501';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.note_templates(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.note_template_json(actor, t, false) ORDER BY t.statement, t.name)
                     FROM naap_auth.note_template AS t WHERE t.tenant_id = actor.tenant_id), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.note_template_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
BEGIN
    RETURN naap_auth.note_template_json(actor, naap_auth.note_template_owned(actor, target, false), true);
END;
$function$;

CREATE FUNCTION naap_auth.note_template_file(session_digest text, target uuid)
    RETURNS bytea LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
BEGIN
    RETURN (naap_auth.note_template_owned(actor, target, false)).content;
END;
$function$;

CREATE FUNCTION naap_auth.note_template_create(session_digest text, p_name text, p_statement text, p_file_name text,
                                               p_content bytea, p_fields jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    author text := (SELECT a.display_name FROM naap_portfolio.account AS a
                    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id);
    item naap_auth.note_template;
BEGIN
    IF (SELECT count(*) FROM naap_auth.note_template WHERE tenant_id = actor.tenant_id) >= 30 THEN
        RAISE EXCEPTION 'Too many templates' USING ERRCODE = '54000';
    END IF;
    INSERT INTO naap_auth.note_template (tenant_id, created_by, created_by_name, name, statement, file_name, content,
                                         fields, updated_by_name)
    VALUES (actor.tenant_id, actor.account_id, coalesce(author, ''), btrim(p_name), p_statement, p_file_name,
            p_content, p_fields, coalesce(author, ''))
    RETURNING * INTO item;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'note_template.created', 'note_template', item.template_id::text,
            'success');
    RETURN naap_auth.note_template_json(actor, item, true);
END;
$function$;

CREATE FUNCTION naap_auth.note_template_update(session_digest text, target uuid, p_name text, p_statement text,
                                               p_fields jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_template := naap_auth.note_template_owned(actor, target, true);
BEGIN
    UPDATE naap_auth.note_template
    SET name = btrim(p_name), statement = p_statement, fields = p_fields, updated_at = clock_timestamp(),
        updated_by_name = coalesce((SELECT a.display_name FROM naap_portfolio.account AS a
                                    WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id), '')
    WHERE template_id = target
    RETURNING * INTO item;
    RETURN naap_auth.note_template_json(actor, item, true);
END;
$function$;

CREATE FUNCTION naap_auth.note_template_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_template := naap_auth.note_template_owned(actor, target, true);
BEGIN
    DELETE FROM naap_auth.note_template WHERE template_id = item.template_id;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'note_template.deleted', 'note_template', target::text, 'success');
END;
$function$;

-- Dados brutos (bf) ou informados (dados) de um documento. Valor nulo apaga a chave.
CREATE FUNCTION naap_auth.notes_source_set(session_digest text, target uuid, p_key text, p_value jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    IF p_key NOT IN ('bf', 'dados') THEN
        RAISE EXCEPTION 'Unknown source' USING ERRCODE = '22023';
    END IF;
    UPDATE naap_auth.note_document
    SET sources = CASE WHEN p_value IS NULL OR p_value = 'null'::jsonb THEN sources - p_key
                       ELSE sources || jsonb_build_object(p_key, p_value) END,
        updated_at = clock_timestamp()
    WHERE document_id = item.document_id;
END;
$function$;

-- Ajustes por campo de um modelo neste documento ({id do campo: texto}). Vazio remove os ajustes do modelo.
CREATE FUNCTION naap_auth.notes_fill_save(session_digest text, target uuid, p_template uuid, p_overrides jsonb)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.notes_actor(session_digest);
    item naap_auth.note_document := naap_auth.notes_owned(actor, target);
BEGIN
    PERFORM naap_auth.note_template_owned(actor, p_template, false);
    UPDATE naap_auth.note_document
    SET fills = CASE WHEN p_overrides = '{}'::jsonb THEN fills - p_template::text
                     ELSE fills || jsonb_build_object(p_template::text, p_overrides) END,
        updated_at = clock_timestamp()
    WHERE document_id = item.document_id;
END;
$function$;

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'note_template_json(naap_auth.credential, naap_auth.note_template, boolean)',
        'note_template_owned(naap_auth.credential, uuid, boolean)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY[
        'note_templates(text)', 'note_template_get(text, uuid)', 'note_template_file(text, uuid)',
        'note_template_create(text, text, text, text, bytea, jsonb)',
        'note_template_update(text, uuid, text, text, jsonb)', 'note_template_delete(text, uuid)',
        'notes_source_set(text, uuid, text, jsonb)', 'notes_fill_save(text, uuid, uuid, jsonb)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
END;
$grants$;
