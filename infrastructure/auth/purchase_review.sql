-- Migração 0020: pontos de atenção por licitação (ficha de conferência para o contador).
-- A API junta estes dados gravados pelo monitor com a consulta ao vivo do PNCP (backend/mvp/bid_review.py).
-- Os registros do PNCP são públicos; a carteira de quem consulta só define quais clientes aparecem na ficha.

CREATE FUNCTION naap_auth.purchase_review_data(entity_cnpj text, purchase_year integer, purchase_seq integer,
                                               viewer text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH target AS (
        SELECT * FROM naap_auth.pncp_record
        WHERE kind = 'compra' AND cnpj = entity_cnpj
          AND control = entity_cnpj || '-1-' || lpad(purchase_seq::text, greatest(6, char_length(purchase_seq::text)), '0')
                        || '/' || purchase_year
    ), peers AS (
        -- Compras do mesmo órgão vistas pelo monitor nos últimos 12 meses (base do padrão de valores).
        SELECT p.control, p.title, p.published_at, p.snapshot->>'modality' AS modality,
               CASE WHEN p.snapshot->>'value' ~ '^[0-9]{1,15}(\.[0-9]{1,4})?$' THEN (p.snapshot->>'value')::numeric END AS value
        FROM naap_auth.pncp_record AS p
        WHERE p.kind = 'compra' AND p.cnpj = entity_cnpj AND p.control NOT IN (SELECT control FROM target)
          AND coalesce(p.published_at, p.first_seen_at) > clock_timestamp() - interval '365 days'
        ORDER BY coalesce(p.published_at, p.first_seen_at) DESC
        LIMIT 400
    )
    SELECT jsonb_build_object(
        'record', (SELECT jsonb_build_object(
                       'control', t.control, 'title', t.title, 'status', t.status, 'published_at', t.published_at,
                       'updated_at', t.updated_at, 'deadline_at', t.deadline_at, 'first_seen_at', t.first_seen_at,
                       'last_seen_at', t.last_seen_at, 'snapshot', t.snapshot)
                   FROM target AS t),
        'peers', coalesce((SELECT jsonb_agg(jsonb_build_object(
                               'control', control, 'title', left(title, 200), 'published_at', published_at,
                               'modality', modality, 'value', value) ORDER BY published_at DESC NULLS LAST)
                           FROM peers), '[]'::jsonb),
        'clients', coalesce((
            SELECT jsonb_agg(DISTINCT w.client)
            FROM target AS t, naap_auth.portfolio_watchers(t.cnpj, t.ibge, t.snapshot->>'organization') AS w
            WHERE w.username = viewer), '[]'::jsonb));
$function$;

CREATE FUNCTION naap_auth.member_purchase_review(session_digest text, entity_cnpj text, purchase_year integer,
                                                 purchase_seq integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN naap_auth.purchase_review_data(entity_cnpj, purchase_year, purchase_seq, actor.username);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_purchase_review(session_digest text, entity_cnpj text, purchase_year integer,
                                                        purchase_seq integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN naap_auth.purchase_review_data(entity_cnpj, purchase_year, purchase_seq, actor.username);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.purchase_review_data(text, integer, integer, text),
    naap_auth.member_purchase_review(text, text, integer, integer),
    naap_auth.general_admin_purchase_review(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_purchase_review(text, text, integer, integer) TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_purchase_review(text, text, integer, integer) TO naap_general_admin_api;
