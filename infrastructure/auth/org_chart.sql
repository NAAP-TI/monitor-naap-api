-- Organograma das equipes (migração 0030): cargo de cada pessoa, presença e a função "organograma".
-- Presença: a SPA manda um sinal a cada minuto enquanto está aberta. Online = sinal recente com uso
-- (teclado, mouse ou toque nos últimos 5 min); ausente = sinal recente sem uso; offline = sem sessão
-- válida ou sem sinal há mais de 3 min. Só quem tem a função "organograma" (e a Gestão) vê a presença.

ALTER TABLE naap_auth.credential
    ADD COLUMN job_title text CHECK (job_title IS NULL OR char_length(job_title) BETWEEN 2 AND 80),
    ADD COLUMN last_seen_at timestamptz,
    ADD COLUMN last_active_at timestamptz;

INSERT INTO naap_auth.feature (feature_key, position) VALUES ('organograma', 120);
INSERT INTO naap_auth.profile_feature (profile, feature_key, enabled) VALUES
    ('contador', 'organograma', false), ('lider', 'organograma', true), ('diretor-financeiro', 'organograma', true);

-- Sinal de presença da sessão (no máximo uma gravação a cada 30 s por pessoa).
CREATE FUNCTION naap_auth.member_presence(session_digest text, active boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    UPDATE naap_auth.credential
    SET last_seen_at = clock_timestamp(),
        last_active_at = CASE WHEN active THEN clock_timestamp() ELSE last_active_at END
    WHERE username = actor.username
      AND (last_seen_at IS NULL OR last_seen_at < clock_timestamp() - interval '30 seconds'
           OR (active AND (last_active_at IS NULL OR last_active_at < clock_timestamp() - interval '30 seconds')));
END;
$function$;

CREATE FUNCTION naap_auth.presence_of(subject naap_auth.credential)
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT CASE
        WHEN subject.last_seen_at IS NULL OR subject.last_seen_at < clock_timestamp() - interval '3 minutes'
             OR NOT EXISTS (SELECT 1 FROM naap_auth.session AS s
                            WHERE s.username = subject.username AND s.expires_at > clock_timestamp())
            THEN 'offline'
        WHEN subject.last_active_at > clock_timestamp() - interval '5 minutes' THEN 'online'
        ELSE 'ausente' END;
$function$;

-- Diretoria no topo; cada grupo com líderes e equipe. Administração geral fica de fora.
CREATE FUNCTION naap_auth.org_chart_data()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH people AS (
        SELECT c.*, a.display_name, t.name AS group_name, naap_auth.access_profile_of(c) AS profile,
               naap_auth.presence_of(c) AS presence,
               (SELECT count(*) FROM naap_portfolio.assignment AS g
                WHERE (g.tenant_id, g.account_id) = (c.tenant_id, c.account_id) AND g.revoked_at IS NULL) AS clients
        FROM naap_auth.credential AS c
        JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
        JOIN naap_portfolio.tenant AS t ON t.tenant_id = c.tenant_id
        WHERE c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
    ), cards AS (
        SELECT p.*, jsonb_build_object('username', p.username, 'name', p.display_name, 'job_title', p.job_title,
                   'profile', p.profile, 'group', p.group_name, 'clients', p.clients, 'presence', p.presence,
                   'last_seen_at', CASE WHEN p.presence = 'offline' THEN p.last_seen_at END) AS card
        FROM people AS p
    )
    SELECT jsonb_build_object(
        'directors', coalesce((SELECT jsonb_agg(card ORDER BY display_name, username) FROM cards
                               WHERE profile = 'diretor-financeiro'), '[]'::jsonb),
        'groups', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', t.tenant_id, 'name', t.name,
                'leads', coalesce((SELECT jsonb_agg(card ORDER BY display_name, username) FROM cards
                                   WHERE tenant_id = t.tenant_id AND profile = 'lider'), '[]'::jsonb),
                'members', coalesce((SELECT jsonb_agg(card ORDER BY display_name, username) FROM cards
                                     WHERE tenant_id = t.tenant_id AND profile = 'contador'), '[]'::jsonb)
            ) ORDER BY t.name, t.tenant_id)
            FROM naap_portfolio.tenant AS t
            WHERE EXISTS (SELECT 1 FROM cards WHERE tenant_id = t.tenant_id AND profile <> 'diretor-financeiro')
        ), '[]'::jsonb),
        'generated_at', clock_timestamp());
$function$;

CREATE FUNCTION naap_auth.member_org_chart(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF NOT naap_auth.feature_allowed(actor.username, 'organograma') THEN
        RAISE EXCEPTION 'Feature not allowed' USING ERRCODE = '42501';
    END IF;
    RETURN naap_auth.org_chart_data();
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_org_chart(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN naap_auth.org_chart_data();
END;
$function$;

-- Cargo é informativo (ex.: Contador sênior, Analista fiscal); o acesso continua definido pelo perfil.
CREATE FUNCTION naap_auth.general_admin_set_job_title(session_digest text, target_tenant uuid,
                                                     target_user text, title text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
BEGIN
    IF NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    UPDATE naap_auth.credential SET job_title = nullif(btrim(title), '')
    WHERE tenant_id = target_tenant AND username = target_user AND enabled
      AND NOT general_admin AND temporary_admin_until IS NULL
    RETURNING * INTO subject;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active user not found in group' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, 'job_title.changed', 'account',
            subject.account_id::text, 'success');
END;
$function$;

-- Diretório do grupo (Pessoas e acessos) passa a trazer o cargo.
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
                                                              WHERE af.username = c.username),
                                               'job_title', c.job_title)
                         ORDER BY person.ordinality)
        FROM jsonb_array_elements(directory->'users') WITH ORDINALITY AS person(value, ordinality)
        JOIN naap_auth.credential AS c ON c.username = person.value->>'username' AND c.tenant_id = target_tenant
    ), '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.member_presence(text, boolean), naap_auth.presence_of(naap_auth.credential),
    naap_auth.org_chart_data(), naap_auth.member_org_chart(text), naap_auth.general_admin_org_chart(text),
    naap_auth.general_admin_set_job_title(text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_presence(text, boolean), naap_auth.member_org_chart(text)
    TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_org_chart(text), naap_auth.general_admin_set_job_title(text, uuid, text, text)
    TO naap_general_admin_api;
