-- Diretoria fora dos grupos (migração 0036). Toda conta pertence a um "tenant", e até aqui o diretor
-- financeiro ficava no grupo em que foi cadastrado, aparecendo como contador desse grupo. Agora existe
-- um tenant próprio, a Diretoria (tenant.directorate), que não é grupo de trabalho: não tem clientes nem
-- carteiras e não entra nas contagens de grupos. Quem vira diretor é levado para lá; quem deixa de ser
-- diretor volta para o grupo escolhido pela Gestão. O registro da conta no grupo anterior continua
-- existindo (mesmo account_id), com o histórico e os dados pessoais, e é reaproveitado se a pessoa voltar.

ALTER TABLE naap_portfolio.tenant ADD COLUMN directorate boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX tenant_single_directorate ON naap_portfolio.tenant (directorate) WHERE directorate;
INSERT INTO naap_portfolio.tenant (name, directorate) VALUES ('Diretoria', true);

CREATE FUNCTION naap_auth.directorate_tenant()
    RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT tenant_id FROM naap_portfolio.tenant WHERE directorate;
$function$;

-- A Diretoria não recebe clientes nem carteiras.
CREATE FUNCTION naap_auth.reject_directorate_client()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
    IF NEW.tenant_id = naap_auth.directorate_tenant() THEN
        RAISE EXCEPTION 'The directorate has no clients' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER reject_directorate_client BEFORE INSERT ON naap_portfolio.municipality
    FOR EACH ROW EXECUTE FUNCTION naap_auth.reject_directorate_client();
CREATE TRIGGER reject_directorate_client BEFORE INSERT ON naap_portfolio.assignment
    FOR EACH ROW EXECUTE FUNCTION naap_auth.reject_directorate_client();

-- Diretor só na Diretoria, e só diretor na Diretoria. Conferido no fim da transação, porque o cadastro
-- cria a conta como contador e só depois define o perfil (que a leva para a Diretoria).
CREATE FUNCTION naap_auth.check_directorate_member()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    current naap_auth.credential;
BEGIN
    SELECT * INTO current FROM naap_auth.credential WHERE username = NEW.username;
    IF FOUND AND NOT current.general_admin AND current.temporary_admin_until IS NULL
       AND (current.staff_profile = 'diretor-financeiro') IS DISTINCT FROM (current.tenant_id = naap_auth.directorate_tenant()) THEN
        RAISE EXCEPTION 'Directorate holds only finance directors' USING ERRCODE = '55000';
    END IF;
    RETURN NULL;
END;
$function$;
CREATE CONSTRAINT TRIGGER directorate_member AFTER INSERT OR UPDATE ON naap_auth.credential
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION naap_auth.check_directorate_member();

-- Leva a conta para outro tenant: encerra as carteiras ativas no grupo de origem e reaproveita (ou cria)
-- o registro da mesma conta no destino.
CREATE FUNCTION naap_auth.move_account(target_user text, destination uuid, actor_service text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    subject naap_auth.credential;
BEGIN
    SELECT * INTO subject FROM naap_auth.credential WHERE username = target_user FOR UPDATE;
    IF NOT FOUND OR subject.tenant_id = destination THEN
        RETURN;
    END IF;
    UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
    WHERE tenant_id = subject.tenant_id AND account_id = subject.account_id AND revoked_at IS NULL;
    INSERT INTO naap_portfolio.account (tenant_id, account_id, display_name)
    SELECT destination, a.account_id, a.display_name FROM naap_portfolio.account AS a
    WHERE a.tenant_id = subject.tenant_id AND a.account_id = subject.account_id
    ON CONFLICT (tenant_id, account_id) DO UPDATE SET display_name = EXCLUDED.display_name;
    UPDATE naap_auth.credential SET tenant_id = destination WHERE username = subject.username;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (destination, actor_service, 'account.moved', 'account', subject.account_id::text, 'success');
END;
$function$;

-- Perfil: virar diretor leva para a Diretoria; sair da diretoria exige o grupo de destino.
CREATE FUNCTION naap_auth.general_admin_set_profile(session_digest text, target_tenant uuid,
                                                   target_user text, target_profile text, destination uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
    previous text;
    directorate uuid := naap_auth.directorate_tenant();
BEGIN
    IF target_profile NOT IN ('contador', 'lider', 'diretor-financeiro') THEN
        RAISE EXCEPTION 'Unknown profile' USING ERRCODE = '22023';
    END IF;
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO subject FROM naap_auth.credential
    WHERE tenant_id = target_tenant AND username = target_user AND enabled
      AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active user not found in group' USING ERRCODE = 'P0002';
    END IF;
    previous := naap_auth.access_profile_of(subject);
    IF target_profile <> 'diretor-financeiro' AND subject.tenant_id = directorate THEN
        IF destination IS NULL OR destination = directorate OR NOT naap_auth.operational_group(destination, actor.tenant_id)
           OR NOT EXISTS (SELECT 1 FROM naap_portfolio.tenant WHERE tenant_id = destination) THEN
            RAISE EXCEPTION 'Choose the destination group' USING ERRCODE = '55000';
        END IF;
    END IF;
    IF previous = target_profile THEN
        RETURN;
    END IF;
    UPDATE naap_auth.credential
    SET team_lead = target_profile = 'lider',
        staff_profile = CASE WHEN target_profile = 'diretor-financeiro' THEN 'diretor-financeiro' ELSE 'contador' END
    WHERE username = subject.username;
    IF target_profile = 'diretor-financeiro' THEN
        PERFORM naap_auth.move_account(subject.username, directorate, 'general-admin:' || actor.account_id);
    ELSIF subject.tenant_id = directorate THEN
        PERFORM naap_auth.move_account(subject.username, destination, 'general-admin:' || actor.account_id);
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id,
            CASE WHEN target_profile = 'lider' THEN 'team_lead.granted'
                 WHEN previous = 'lider' AND target_profile = 'contador' THEN 'team_lead.revoked'
                 ELSE 'profile.changed' END,
            'account', subject.account_id::text, 'success');
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_set_profile(session_digest text, target_tenant uuid,
                                                              target_user text, target_profile text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT naap_auth.general_admin_set_profile(session_digest, target_tenant, target_user, target_profile, NULL::uuid);
$function$;

-- Listas da Gestão: a Diretoria aparece marcada (Pessoas e acessos, Mapa de grupos) e fica fora das
-- contagens de grupos de trabalho.
CREATE OR REPLACE FUNCTION naap_auth.operational_directory(session_digest text, target_tenant uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    IF target_tenant IS NULL THEN
        RETURN coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', t.tenant_id, 'name', t.name, 'directorate', t.directorate)
                             ORDER BY t.directorate DESC, t.name, t.tenant_id)
            FROM naap_portfolio.tenant AS t
            WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
        ), '[]');
    END IF;
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) OR NOT EXISTS (
        SELECT 1 FROM naap_portfolio.tenant WHERE tenant_id = target_tenant
    ) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'users', coalesce((
            SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', a.display_name,
                       'enabled', c.enabled) ORDER BY c.username)
            FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            WHERE c.tenant_id = target_tenant
        ), '[]'),
        'municipalities', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', name, 'ibge', ibge_code) ORDER BY name, ibge_code)
            FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND archived_at IS NULL
        ), '[]'),
        'entities', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', name, 'cnpj', cnpj,
                       'ibge', municipality_code) ORDER BY name, cnpj)
            FROM naap_portfolio.organization WHERE tenant_id = target_tenant AND archived_at IS NULL
        ), '[]'),
        'archived', jsonb_build_object(
            'municipalities', coalesce((
                SELECT jsonb_agg(jsonb_build_object('name', name, 'ibge', ibge_code, 'archived_at', archived_at)
                                 ORDER BY name, ibge_code)
                FROM naap_portfolio.municipality WHERE tenant_id = target_tenant AND archived_at IS NOT NULL
            ), '[]'),
            'entities', coalesce((
                SELECT jsonb_agg(jsonb_build_object('name', o.name, 'cnpj', o.cnpj, 'ibge', o.municipality_code,
                                                    'city', m.name, 'archived_at', o.archived_at)
                                 ORDER BY m.name, o.name, o.cnpj)
                FROM naap_portfolio.organization AS o
                JOIN naap_portfolio.municipality AS m ON m.tenant_id = o.tenant_id AND m.ibge_code = o.municipality_code
                WHERE o.tenant_id = target_tenant AND o.archived_at IS NOT NULL AND m.archived_at IS NULL
            ), '[]')),
        'assignments', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', a.assignment_id, 'username', c.username,
                       'ibge', a.municipality_code, 'cnpj', a.cnpj) ORDER BY c.username, a.municipality_code, a.cnpj)
            FROM naap_portfolio.assignment AS a JOIN naap_auth.credential AS c USING (tenant_id, account_id)
            WHERE a.tenant_id = target_tenant AND a.revoked_at IS NULL
        ), '[]')
    );
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_overview(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'groups', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', t.tenant_id, 'name', t.name,
                'members', (SELECT count(*) FROM naap_auth.credential AS c
                            WHERE c.tenant_id = t.tenant_id AND c.enabled AND NOT c.general_admin),
                'leads', (SELECT count(*) FROM naap_auth.credential AS c
                          WHERE c.tenant_id = t.tenant_id AND c.enabled AND c.team_lead),
                'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m
                                   WHERE m.tenant_id = t.tenant_id AND m.archived_at IS NULL),
                'entities', (SELECT count(*) FROM naap_portfolio.organization AS o
                             WHERE o.tenant_id = t.tenant_id AND o.archived_at IS NULL),
                'monitored', (SELECT count(*) FROM naap_portfolio.organization AS o
                              WHERE o.tenant_id = t.tenant_id AND o.monitoring_enabled),
                'unassigned_people', (SELECT count(*) FROM naap_auth.credential AS c
                    WHERE c.tenant_id = t.tenant_id AND c.enabled AND NOT c.general_admin AND NOT EXISTS (
                        SELECT 1 FROM naap_portfolio.assignment AS s
                        WHERE s.tenant_id = c.tenant_id AND s.account_id = c.account_id AND s.revoked_at IS NULL)))
                ORDER BY t.name)
            FROM naap_portfolio.tenant AS t
            WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id) AND NOT t.directorate
        ), '[]'::jsonb),
        'notices_7d', (SELECT count(*) FROM naap_auth.notice WHERE created_at > clock_timestamp() - interval '7 days'
                         AND archived_at IS NULL),
        'requests_pending', (SELECT count(*) FROM naap_auth.access_request WHERE status = 'pending'),
        'recent_activity', naap_auth.general_admin_activity(session_digest, NULL, NULL, 8)->'items');
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.general_admin_group_map(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'id', t.tenant_id,
            'name', t.name,
            'directorate', t.directorate,
            'municipalities', (SELECT count(*) FROM naap_portfolio.municipality AS m
                               WHERE m.tenant_id = t.tenant_id AND m.archived_at IS NULL),
            'entities', (SELECT count(*) FROM naap_portfolio.organization AS o
                         WHERE o.tenant_id = t.tenant_id AND o.archived_at IS NULL),
            'members', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'username', c.username, 'name', a.display_name, 'lead', c.team_lead,
                    'director', c.staff_profile = 'diretor-financeiro',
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
        ) ORDER BY t.directorate DESC, t.name, t.tenant_id)
        FROM naap_portfolio.tenant AS t
        WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
    ), '[]'::jsonb);
END;
$function$;

-- Diretores já cadastrados em algum grupo vão para a Diretoria.
DO $migration$
DECLARE
    person record;
BEGIN
    FOR person IN SELECT username FROM naap_auth.credential
                  WHERE staff_profile = 'diretor-financeiro' AND tenant_id <> naap_auth.directorate_tenant() LOOP
        PERFORM naap_auth.move_account(person.username, naap_auth.directorate_tenant(), 'migration:0036');
    END LOOP;
END;
$migration$;

REVOKE ALL ON FUNCTION naap_auth.directorate_tenant(), naap_auth.reject_directorate_client(),
    naap_auth.check_directorate_member(), naap_auth.move_account(text, uuid, text),
    naap_auth.general_admin_set_profile(text, uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_set_profile(text, uuid, text, text, uuid) TO naap_general_admin_api;
