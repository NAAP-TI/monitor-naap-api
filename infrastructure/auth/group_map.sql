-- Mapa de grupos da Gestão: todos os grupos operacionais com líderes, contadores e carteiras,
-- lidos direto do cadastro (nada fixo no código).
CREATE FUNCTION naap_auth.general_admin_group_map(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'id', t.tenant_id,
            'name', t.name,
            'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m WHERE m.tenant_id = t.tenant_id),
            'entities', (SELECT count(*) FROM naap_portfolio.organization AS o WHERE o.tenant_id = t.tenant_id),
            'members', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'username', c.username, 'name', a.display_name, 'lead', c.team_lead,
                    'clients', coalesce((
                        SELECT jsonb_agg(jsonb_build_object('city', m.name, 'entity', o.name)
                                         ORDER BY m.name, o.name NULLS FIRST, g.assignment_id)
                        FROM naap_portfolio.assignment AS g
                        JOIN naap_portfolio.municipality AS m
                          ON (m.tenant_id, m.ibge_code) = (g.tenant_id, g.municipality_code)
                        LEFT JOIN naap_portfolio.organization AS o ON (o.tenant_id, o.cnpj) = (g.tenant_id, g.cnpj)
                        WHERE (g.tenant_id, g.account_id) = (c.tenant_id, c.account_id) AND g.revoked_at IS NULL
                    ), '[]'::jsonb)
                ) ORDER BY c.team_lead DESC, a.display_name, c.username)
                FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
                WHERE c.tenant_id = t.tenant_id AND c.enabled
                  AND NOT c.general_admin AND c.temporary_admin_until IS NULL
            ), '[]'::jsonb)
        ) ORDER BY t.name, t.tenant_id)
        FROM naap_portfolio.tenant AS t
        WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
    ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.general_admin_group_map(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_group_map(text) TO naap_general_admin_api;
