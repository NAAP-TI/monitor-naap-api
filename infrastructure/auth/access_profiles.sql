-- Perfis de acesso e permissões por ferramenta (migração 0029).
-- Perfil efetivo da conta operacional: diretor financeiro, contador-líder ou contador.
-- Cada perfil tem um padrão por função (profile_feature) e a administração pode abrir exceções
-- por pessoa (account_feature). A chave geral de ferramentas (tool_setting) continua valendo para todos.

ALTER TABLE naap_auth.credential ADD COLUMN staff_profile text NOT NULL DEFAULT 'contador'
    CHECK (staff_profile IN ('contador', 'diretor-financeiro'));
ALTER TABLE naap_auth.credential ADD CONSTRAINT finance_director_is_operational
    CHECK (staff_profile = 'contador' OR (NOT team_lead AND NOT general_admin AND temporary_admin_until IS NULL));

-- Catálogo de funções controladas. Ferramentas usam a mesma chave da tool_setting.
CREATE TABLE naap_auth.feature (
    feature_key text PRIMARY KEY CHECK (feature_key ~ '^[a-z0-9-]{3,40}$'),
    position smallint NOT NULL UNIQUE
);
INSERT INTO naap_auth.feature (feature_key, position) VALUES
    ('consulta-pncp', 10), ('alertas-licitacoes', 20), ('analise-balancos', 30), ('notas-explicativas', 40),
    ('rotinas', 50), ('solicitacoes', 60), ('prazos-licitacao', 70), ('limites-dispensa', 80),
    ('reajuste-contratual', 90), ('indices-constitucionais', 100), ('validador-cnpj', 110);

CREATE TABLE naap_auth.profile_feature (
    profile text NOT NULL CHECK (profile IN ('contador', 'lider', 'diretor-financeiro')),
    feature_key text NOT NULL REFERENCES naap_auth.feature ON DELETE CASCADE,
    enabled boolean NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by text,
    PRIMARY KEY (profile, feature_key)
);

-- Padrões da reunião de requisitos: licitações e seus alertas pertencem ao diretor financeiro;
-- contadores e líderes que precisarem recebem exceção individual.
INSERT INTO naap_auth.profile_feature (profile, feature_key, enabled)
SELECT p.profile, f.feature_key, CASE p.profile
        WHEN 'diretor-financeiro' THEN f.feature_key IN ('consulta-pncp', 'alertas-licitacoes', 'solicitacoes',
            'prazos-licitacao', 'limites-dispensa', 'reajuste-contratual', 'validador-cnpj')
        ELSE f.feature_key NOT IN ('consulta-pncp', 'alertas-licitacoes') END
FROM naap_auth.feature AS f CROSS JOIN (VALUES ('contador'), ('lider'), ('diretor-financeiro')) AS p(profile);

CREATE TABLE naap_auth.account_feature (
    username text NOT NULL REFERENCES naap_auth.credential ON DELETE CASCADE,
    feature_key text NOT NULL REFERENCES naap_auth.feature ON DELETE CASCADE,
    enabled boolean NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by text,
    PRIMARY KEY (username, feature_key)
);

CREATE FUNCTION naap_auth.access_profile_of(subject naap_auth.credential)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT CASE WHEN subject.staff_profile = 'diretor-financeiro' THEN 'diretor-financeiro'
                WHEN subject.team_lead THEN 'lider' ELSE 'contador' END;
$function$;

-- Regra única: chave geral da ferramenta E (exceção da pessoa OU padrão do perfil).
CREATE FUNCTION naap_auth.feature_allowed(target_user text, target_feature text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce((
        SELECT coalesce((SELECT t.enabled FROM naap_auth.tool_setting AS t WHERE t.tool_key = target_feature), true)
               AND coalesce(af.enabled, pf.enabled, false)
        FROM naap_auth.credential AS c
        LEFT JOIN naap_auth.account_feature AS af ON af.username = c.username AND af.feature_key = target_feature
        LEFT JOIN naap_auth.profile_feature AS pf
          ON pf.profile = naap_auth.access_profile_of(c) AND pf.feature_key = target_feature
        WHERE c.username = target_user AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    ), false);
$function$;

CREATE FUNCTION naap_auth.allowed_features(target_user text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(f.feature_key ORDER BY f.position), '[]'::jsonb)
    FROM naap_auth.feature AS f WHERE naap_auth.feature_allowed(target_user, f.feature_key);
$function$;

-- Perfil e funções liberadas da sessão (contador, líder ou diretor). Conta temporária de demonstração
-- não tem perfil operacional e mantém o comportamento anterior (tudo liberado pela chave geral).
CREATE FUNCTION naap_auth.member_access(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential;
BEGIN
    SELECT c.* INTO actor FROM naap_auth.credential AS c JOIN naap_auth.session AS s USING (username)
    WHERE s.token_digest = session_digest AND s.expires_at > clock_timestamp() AND c.enabled AND NOT c.general_admin;
    IF actor.username IS NULL THEN
        RAISE EXCEPTION 'Active member required' USING ERRCODE = '42501';
    END IF;
    IF actor.temporary_admin_until IS NOT NULL THEN
        RETURN jsonb_build_object('profile', 'demonstracao', 'features', (
            SELECT jsonb_agg(f.feature_key ORDER BY f.position) FROM naap_auth.feature AS f
            WHERE coalesce((SELECT t.enabled FROM naap_auth.tool_setting AS t WHERE t.tool_key = f.feature_key), true)));
    END IF;
    RETURN jsonb_build_object('profile', naap_auth.access_profile_of(actor),
                              'features', naap_auth.allowed_features(actor.username));
END;
$function$;

CREATE FUNCTION naap_auth.session_feature_allowed(session_digest text, target_feature text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce((naap_auth.member_access(session_digest)->'features') ? target_feature, false);
$function$;

-- Ferramentas: a chave geral continua, agora combinada com o perfil e as exceções da pessoa.
CREATE OR REPLACE FUNCTION naap_auth.member_tools(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    allowed jsonb := naap_auth.member_access(session_digest)->'features';
BEGIN
    RETURN (SELECT jsonb_object_agg(tool_key, enabled AND allowed ? tool_key) FROM naap_auth.tool_setting);
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.balance_actor(session_digest text)
    RETURNS naap_auth.credential LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT naap_auth.feature_allowed(actor.username, 'analise-balancos') THEN
        RAISE EXCEPTION 'Tool disabled' USING ERRCODE = '55P03';
    END IF;
    RETURN actor;
END;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notes_actor(session_digest text)
    RETURNS naap_auth.credential LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT naap_auth.feature_allowed(actor.username, 'notas-explicativas') THEN
        RAISE EXCEPTION 'Tool disabled' USING ERRCODE = '55P03';
    END IF;
    RETURN actor;
END;
$function$;

-- Alertas de licitação (publicação, alteração, prazo, contrato) e de solicitações só para quem tem a função liberada.
CREATE OR REPLACE FUNCTION naap_auth.raise_alert(target text, alert_topic text, dedupe text, alert_title text,
                                                 alert_body text, alert_client text, alert_link text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    prefs naap_auth.notification_preference := naap_auth.effective_preferences(target);
    wanted boolean;
    created uuid;
BEGIN
    IF (alert_topic IN ('publications', 'changes', 'deadlines', 'contracts')
        AND NOT naap_auth.feature_allowed(target, 'alertas-licitacoes'))
       OR (alert_topic = 'requests' AND NOT naap_auth.feature_allowed(target, 'solicitacoes')) THEN
        RETURN false;
    END IF;
    wanted := CASE alert_topic
        WHEN 'publications' THEN prefs.publications WHEN 'changes' THEN prefs.changes
        WHEN 'deadlines' THEN prefs.deadlines WHEN 'contracts' THEN prefs.contracts
        WHEN 'notices' THEN prefs.notices WHEN 'requests' THEN prefs.requests ELSE false END;
    IF NOT coalesce(wanted, false) THEN
        RETURN false;
    END IF;
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, client, link)
    VALUES (target, alert_topic, left(dedupe, 200), left(alert_title, 200), left(coalesce(alert_body, ''), 1000),
            left(alert_client, 200), CASE WHEN char_length(alert_link) <= 500 THEN alert_link END)
    ON CONFLICT (username, dedupe_key) DO NOTHING
    RETURNING alert_id INTO created;
    IF created IS NULL THEN
        RETURN false;
    END IF;
    IF NOT prefs.paused THEN
        INSERT INTO naap_auth.alert_delivery (alert_id, channel)
        SELECT created, ch.channel FROM naap_auth.notification_channel AS ch
        WHERE ch.username = target AND ch.enabled AND ch.address IS NOT NULL AND alert_topic = ANY (ch.topics);
    END IF;
    RETURN true;
END;
$function$;

-- ---------- Gestão ----------

-- Perfil da pessoa no grupo: contador, contador-líder ou diretor financeiro.
CREATE FUNCTION naap_auth.general_admin_set_profile(session_digest text, target_tenant uuid,
                                                   target_user text, target_profile text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
    previous text;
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
    IF previous = target_profile THEN
        RETURN;
    END IF;
    UPDATE naap_auth.credential
    SET team_lead = target_profile = 'lider',
        staff_profile = CASE WHEN target_profile = 'diretor-financeiro' THEN 'diretor-financeiro' ELSE 'contador' END
    WHERE username = subject.username;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id,
            CASE WHEN target_profile = 'lider' THEN 'team_lead.granted'
                 WHEN previous = 'lider' AND target_profile = 'contador' THEN 'team_lead.revoked'
                 ELSE 'profile.changed' END,
            'account', subject.account_id::text, 'success');
END;
$function$;

-- Diretório do grupo informa o perfil (líder ou diretor financeiro) e se há exceções de permissão.
CREATE OR REPLACE FUNCTION naap_auth.general_admin_directory(session_digest text, target_tenant uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    directory jsonb := naap_auth.operational_directory(session_digest, target_tenant);
BEGIN
    IF target_tenant IS NULL THEN
        RETURN directory;
    END IF;
    RETURN jsonb_set(directory, '{users}', coalesce((
        SELECT jsonb_agg(person.value
                         || CASE WHEN c.team_lead THEN jsonb_build_object('role', 'team-lead')
                                 WHEN c.staff_profile = 'diretor-financeiro' THEN jsonb_build_object('role', 'finance-director')
                                 ELSE '{}'::jsonb END
                         || jsonb_build_object('change_on_login', c.must_change_password,
                                               'exceptions', (SELECT count(*) FROM naap_auth.account_feature AS af
                                                              WHERE af.username = c.username))
                         ORDER BY person.ordinality)
        FROM jsonb_array_elements(directory->'users') WITH ORDINALITY AS person(value, ordinality)
        JOIN naap_auth.credential AS c ON c.username = person.value->>'username' AND c.tenant_id = target_tenant
    ), '[]'::jsonb));
END;
$function$;

-- Mapa de grupos: mesmo conteúdo da migração 0024, com o perfil de diretor financeiro.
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
        ) ORDER BY t.name, t.tenant_id)
        FROM naap_portfolio.tenant AS t
        WHERE naap_auth.operational_group(t.tenant_id, actor.tenant_id)
    ), '[]'::jsonb);
END;
$function$;

-- Matriz de permissões: padrões por perfil, chave geral das ferramentas e pessoas com seus ajustes.
CREATE FUNCTION naap_auth.general_admin_access_matrix(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'features', (SELECT jsonb_agg(feature_key ORDER BY position) FROM naap_auth.feature),
        'global', (SELECT jsonb_object_agg(tool_key, enabled) FROM naap_auth.tool_setting),
        'profiles', (SELECT jsonb_object_agg(profile, items) FROM (
            SELECT profile, jsonb_object_agg(feature_key, enabled) AS items
            FROM naap_auth.profile_feature GROUP BY profile) AS grouped),
        'people', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'username', c.username, 'name', a.display_name, 'group', t.name,
                'profile', naap_auth.access_profile_of(c),
                'overrides', coalesce((SELECT jsonb_object_agg(af.feature_key, af.enabled)
                                       FROM naap_auth.account_feature AS af WHERE af.username = c.username), '{}'::jsonb),
                'features', naap_auth.allowed_features(c.username)
            ) ORDER BY a.display_name, c.username)
            FROM naap_auth.credential AS c
            JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            JOIN naap_portfolio.tenant AS t ON t.tenant_id = c.tenant_id
            WHERE c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
              AND naap_auth.operational_group(c.tenant_id, actor.tenant_id)
        ), '[]'::jsonb));
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_profile_feature_set(session_digest text, target_profile text,
                                                           target_feature text, state boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    UPDATE naap_auth.profile_feature SET enabled = state, updated_at = clock_timestamp(), updated_by = actor.username
    WHERE profile = target_profile AND feature_key = target_feature;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile or feature not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, CASE WHEN state THEN 'access.profile_granted' ELSE 'access.profile_revoked' END,
            'feature', target_profile || ':' || target_feature, 'success');
END;
$function$;

-- Exceção individual: true libera, false bloqueia, NULL volta ao padrão do perfil.
CREATE FUNCTION naap_auth.general_admin_account_feature_set(session_digest text, target_user text,
                                                           target_feature text, state boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
BEGIN
    SELECT * INTO subject FROM naap_auth.credential
    WHERE username = target_user AND enabled AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND OR NOT naap_auth.operational_group(subject.tenant_id, actor.tenant_id) THEN
        RAISE EXCEPTION 'Active user not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM naap_auth.feature WHERE feature_key = target_feature) THEN
        RAISE EXCEPTION 'Feature not found' USING ERRCODE = 'P0002';
    END IF;
    IF state IS NULL THEN
        DELETE FROM naap_auth.account_feature WHERE username = target_user AND feature_key = target_feature;
    ELSE
        INSERT INTO naap_auth.account_feature AS af (username, feature_key, enabled, updated_by)
        VALUES (target_user, target_feature, state, actor.username)
        ON CONFLICT (username, feature_key) DO UPDATE
        SET enabled = EXCLUDED.enabled, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (subject.tenant_id, 'general-admin:' || actor.account_id,
            CASE WHEN state IS NULL THEN 'access.account_reset' WHEN state THEN 'access.account_granted'
                 ELSE 'access.account_revoked' END,
            'feature', subject.account_id::text || ':' || target_feature, 'success');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.access_profile_of(naap_auth.credential), naap_auth.feature_allowed(text, text),
    naap_auth.allowed_features(text), naap_auth.member_access(text), naap_auth.session_feature_allowed(text, text),
    naap_auth.general_admin_set_profile(text, uuid, text, text), naap_auth.general_admin_access_matrix(text),
    naap_auth.general_admin_profile_feature_set(text, text, text, boolean),
    naap_auth.general_admin_account_feature_set(text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_access(text), naap_auth.session_feature_allowed(text, text)
    TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_set_profile(text, uuid, text, text),
    naap_auth.general_admin_access_matrix(text), naap_auth.general_admin_profile_feature_set(text, text, text, boolean),
    naap_auth.general_admin_account_feature_set(text, text, text, boolean) TO naap_general_admin_api;
