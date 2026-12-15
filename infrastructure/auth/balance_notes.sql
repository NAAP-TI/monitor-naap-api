-- Migração 0026: notas explicativas por modelos (sem IA), comparativo com o exercício anterior e histórico de versões.
-- A análise pode ser concluída só com valores digitados pelo contador (model = 'regras'); cada troca de notas guarda a
-- versão anterior (até 30 por análise) para o contador comparar e restaurar.

CREATE TABLE naap_auth.balance_note_version (
    version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    analysis_id uuid NOT NULL REFERENCES naap_auth.balance_analysis ON DELETE CASCADE,
    revision integer NOT NULL,
    notes jsonb NOT NULL CHECK (jsonb_typeof(notes) = 'array'),
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX balance_note_version_analysis ON naap_auth.balance_note_version (analysis_id, saved_at DESC);

CREATE FUNCTION naap_auth.balance_note_history()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    INSERT INTO naap_auth.balance_note_version (analysis_id, revision, notes)
    VALUES (OLD.analysis_id, OLD.notes_revision, OLD.notes);
    DELETE FROM naap_auth.balance_note_version
    WHERE analysis_id = OLD.analysis_id AND version_id NOT IN (
        SELECT version_id FROM naap_auth.balance_note_version
        WHERE analysis_id = OLD.analysis_id ORDER BY saved_at DESC LIMIT 30);
    RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION naap_auth.balance_note_history() FROM PUBLIC;

CREATE TRIGGER balance_note_history
    AFTER UPDATE OF notes ON naap_auth.balance_analysis
    FOR EACH ROW
    WHEN (OLD.notes IS DISTINCT FROM NEW.notes AND jsonb_typeof(OLD.notes) = 'array'
          AND jsonb_array_length(OLD.notes) > 0)
    EXECUTE FUNCTION naap_auth.balance_note_history();

-- Substitui balance_values (0021): aceita análise sem IA. Rascunho ou falha viram 'concluida' com model 'regras';
-- o que a IA já gravou (resumo, achados, notas) é mantido.
DROP FUNCTION naap_auth.balance_values(text, uuid, jsonb, jsonb, jsonb);

CREATE FUNCTION naap_auth.balance_rules_save(session_digest text, target uuid, p_extraction jsonb,
                                            p_indicators jsonb, p_checks jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis := naap_auth.balance_owned(actor, target);
BEGIN
    IF item.status IN ('na_fila', 'processando') THEN
        RAISE EXCEPTION 'Analysis is running' USING ERRCODE = '55000';
    END IF;
    UPDATE naap_auth.balance_analysis
    SET extraction = p_extraction, indicators = p_indicators, checks = p_checks, updated_at = clock_timestamp(),
        status = 'concluida', stage = NULL, error = NULL,
        model = CASE WHEN item.status = 'concluida' THEN model ELSE 'regras' END,
        findings = coalesce(findings, '[]'::jsonb), pending = coalesce(pending, '[]'::jsonb),
        notes = coalesce(notes, '[]'::jsonb), finished_at = coalesce(finished_at, clock_timestamp())
    WHERE analysis_id = target
    RETURNING * INTO item;
    IF item.model = 'regras' AND item.notes_revision = 0 AND jsonb_array_length(item.notes) = 0 THEN
        PERFORM naap_auth.balance_audit(actor, item, 'balance.rules_started');
    END IF;
    RETURN naap_auth.balance_json(item, true);
END;
$function$;

-- Análise concluída mais recente do mesmo cliente no exercício anterior, entre as do próprio contador.
CREATE FUNCTION naap_auth.balance_previous(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    item naap_auth.balance_analysis;
    prior naap_auth.balance_analysis;
BEGIN
    SELECT * INTO item FROM naap_auth.balance_analysis
    WHERE analysis_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Analysis not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO prior FROM naap_auth.balance_analysis
    WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND status = 'concluida'
      AND municipality_code = item.municipality_code AND cnpj IS NOT DISTINCT FROM item.cnpj
      AND fiscal_year = item.fiscal_year - 1
    ORDER BY updated_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object('id', prior.analysis_id, 'year', prior.fiscal_year, 'extraction', prior.extraction,
                              'notes', coalesce(prior.notes, '[]'::jsonb));
END;
$function$;

CREATE FUNCTION naap_auth.balance_note_versions(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
BEGIN
    PERFORM 1 FROM naap_auth.balance_analysis
    WHERE analysis_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Analysis not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
                         'id', v.version_id, 'revision', v.revision, 'saved_at', v.saved_at,
                         'count', jsonb_array_length(v.notes),
                         'titles', (SELECT coalesce(jsonb_agg(n ->> 'title'), '[]'::jsonb)
                                    FROM jsonb_array_elements(v.notes) AS n))
                         ORDER BY v.saved_at DESC)
                     FROM naap_auth.balance_note_version AS v WHERE v.analysis_id = target), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.balance_note_version(session_digest text, target uuid, p_version uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.balance_actor(session_digest);
    result jsonb;
BEGIN
    SELECT jsonb_build_object('id', v.version_id, 'revision', v.revision, 'saved_at', v.saved_at, 'notes', v.notes)
    INTO result
    FROM naap_auth.balance_note_version AS v
    JOIN naap_auth.balance_analysis AS a USING (analysis_id)
    WHERE v.version_id = p_version AND v.analysis_id = target
      AND a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id;
    IF result IS NULL THEN
        RAISE EXCEPTION 'Version not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN result;
END;
$function$;

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'balance_rules_save(text, uuid, jsonb, jsonb, jsonb)', 'balance_previous(text, uuid)',
        'balance_note_versions(text, uuid)', 'balance_note_version(text, uuid, uuid)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
END;
$grants$;
