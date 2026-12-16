-- Migração 0034: catálogo padronizado de notificações com liberação por perfil e por pessoa.
--
-- Cada tipo de notificação (naap_auth.notification_type) diz o que representa, de onde vem o dado,
-- com que frequência é verificado e se pode sair para e-mail/Telegram/Slack/WhatsApp. A liberação usa a
-- mesma regra das funções (naap_auth.feature_allowed: exceção da pessoa OU padrão do perfil): cada tipo
-- controlado tem uma chave própria em naap_auth.feature, do tipo 'notificacao'. Tipos sem chave são
-- obrigatórios (comunicado do sistema dentro de "Avisos", resposta à própria sugestão, teste de canal).
-- Nova fonte de dados (outra API) = nova linha no catálogo + chave de liberação; alert.topic passa a
-- referenciar o catálogo, então nenhum alerta sai de um tipo não cadastrado.
-- A antiga função 'alertas-licitacoes' vira quatro notificações independentes, herdando padrões e ajustes.

ALTER TABLE naap_auth.feature ADD COLUMN kind text NOT NULL DEFAULT 'funcao'
    CHECK (kind IN ('funcao', 'notificacao'));

INSERT INTO naap_auth.feature (feature_key, position, kind) VALUES
    ('notif-licitacao-nova', 200, 'notificacao'), ('notif-licitacao-alteracao', 210, 'notificacao'),
    ('notif-licitacao-prazo', 220, 'notificacao'), ('notif-contrato', 230, 'notificacao'),
    ('notif-solicitacao', 240, 'notificacao'), ('notif-rotina', 250, 'notificacao'),
    ('notif-aviso-equipe', 260, 'notificacao');

-- Herança: licitações seguem 'alertas-licitacoes'; solicitações e rotinas seguem a função de mesmo nome;
-- avisos da equipe ficam liberados para todos os perfis.
CREATE TEMPORARY TABLE notification_origin (feature_key text, origin text) ON COMMIT DROP;
INSERT INTO notification_origin VALUES
    ('notif-licitacao-nova', 'alertas-licitacoes'), ('notif-licitacao-alteracao', 'alertas-licitacoes'),
    ('notif-licitacao-prazo', 'alertas-licitacoes'), ('notif-contrato', 'alertas-licitacoes'),
    ('notif-solicitacao', 'solicitacoes'), ('notif-rotina', 'rotinas'), ('notif-aviso-equipe', NULL);

INSERT INTO naap_auth.profile_feature (profile, feature_key, enabled)
SELECT p.profile, n.feature_key,
       coalesce((SELECT pf.enabled FROM naap_auth.profile_feature AS pf
                 WHERE pf.profile = p.profile AND pf.feature_key = n.origin), n.origin IS NULL)
FROM notification_origin AS n CROSS JOIN (VALUES ('contador'), ('lider'), ('diretor-financeiro')) AS p(profile);

INSERT INTO naap_auth.account_feature (username, feature_key, enabled, updated_at, updated_by)
SELECT af.username, n.feature_key, af.enabled, af.updated_at, af.updated_by
FROM naap_auth.account_feature AS af JOIN notification_origin AS n ON n.origin = af.feature_key;

DELETE FROM naap_auth.feature WHERE feature_key = 'alertas-licitacoes';

CREATE TABLE naap_auth.notification_type (
    topic text PRIMARY KEY CHECK (topic ~ '^[a-z_]{3,40}$'),
    feature_key text UNIQUE REFERENCES naap_auth.feature ON DELETE RESTRICT,
    position smallint NOT NULL UNIQUE,
    category text NOT NULL CHECK (category IN ('Licitações e contratos', 'Equipe', 'Sistema')),
    name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 80),
    description text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 400),
    source text NOT NULL CHECK (char_length(source) BETWEEN 3 AND 160),
    frequency text NOT NULL CHECK (char_length(frequency) BETWEEN 3 AND 120),
    external boolean NOT NULL,
    hidden boolean NOT NULL DEFAULT false
);

INSERT INTO naap_auth.notification_type
    (topic, feature_key, position, category, name, description, source, frequency, external, hidden) VALUES
    ('publications', 'notif-licitacao-nova', 10, 'Licitações e contratos', 'Nova licitação publicada',
     'Contratação publicada no PNCP há até 3 dias por um município ou órgão acompanhado (a carteira da pessoa ou, para o diretor, todos os clientes da empresa). Traz objeto, modalidade, valor estimado e prazo de propostas.',
     'PNCP · API de consulta (contratações atualizadas e propostas em aberto)', 'A cada 20 minutos', true, false),
    ('changes', 'notif-licitacao-alteracao', 20, 'Licitações e contratos', 'Licitação alterada',
     'Mudança de situação (suspensa, revogada, anulada, deserta) ou retificação de uma licitação já acompanhada.',
     'PNCP · API de consulta (contratações atualizadas)', 'A cada 20 minutos', true, false),
    ('deadlines', 'notif-licitacao-prazo', 30, 'Licitações e contratos', 'Prazo de propostas encerrando',
     'Lembrete antes do fim do recebimento de propostas, com a antecedência escolhida pela pessoa (1 a 7 dias).',
     'PNCP · registros já coletados pelo monitor', 'A cada 20 minutos', true, false),
    ('contracts', 'notif-contrato', 40, 'Licitações e contratos', 'Contrato publicado',
     'Contrato publicado no PNCP há até 7 dias por um órgão acompanhado: fornecedor, valor e vigência.',
     'PNCP · API de consulta (contratos por órgão)', 'A cada 20 minutos', true, false),
    ('requests', 'notif-solicitacao', 50, 'Equipe', 'Solicitação recebida',
     'Um colega pediu informações sobre um cliente da sua carteira.',
     'NAAP Monitor · Solicitações', 'Na hora', true, false),
    ('routines', 'notif-rotina', 60, 'Equipe', 'Rotina atribuída ou aprovada',
     'Rotina ou POP atribuído a você, e respostas da liderança às suas propostas de padrão.',
     'NAAP Monitor · Rotinas e POPs', 'Na hora', false, false),
    ('notices', 'notif-aviso-equipe', 70, 'Equipe', 'Aviso da equipe',
     'Aviso publicado por colegas, liderança ou administração no mural do grupo. Comunicados do sistema (manutenção, novidade, atualização) chegam sempre, mesmo sem esta liberação.',
     'NAAP Monitor · Avisos', 'Na hora', true, false),
    ('suggestions', NULL, 80, 'Sistema', 'Resposta à sua sugestão',
     'Mudança de status ou resposta da administração a uma sugestão enviada pela própria pessoa.',
     'NAAP Monitor · Sugestões', 'Na hora', false, false),
    ('test', NULL, 90, 'Sistema', 'Teste de canal',
     'Mensagem de teste pedida pela própria pessoa no perfil.', 'NAAP Monitor · Perfil', 'Quando pedido', true, true);

DO $topic$
DECLARE
    constraint_name text;
BEGIN
    SELECT k.conname INTO constraint_name FROM pg_constraint AS k
    WHERE k.conrelid = 'naap_auth.alert'::regclass AND k.contype = 'c'
      AND pg_get_constraintdef(k.oid) LIKE '%topic%';
    EXECUTE format('ALTER TABLE naap_auth.alert DROP CONSTRAINT %I', constraint_name);
END;
$topic$;
ALTER TABLE naap_auth.alert ADD CONSTRAINT alert_topic_fkey
    FOREIGN KEY (topic) REFERENCES naap_auth.notification_type (topic);

-- A pessoa recebe o tipo? Tipo sem chave é obrigatório; com chave, vale a regra das funções.
CREATE FUNCTION naap_auth.notification_allowed(target_user text, target_topic text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce((SELECT t.feature_key IS NULL OR naap_auth.feature_allowed(target_user, t.feature_key)
                     FROM naap_auth.notification_type AS t WHERE t.topic = target_topic), false);
$function$;

CREATE FUNCTION naap_auth.bid_notifications_allowed(target_user text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT naap_auth.notification_allowed(target_user, 'publications')
        OR naap_auth.notification_allowed(target_user, 'changes')
        OR naap_auth.notification_allowed(target_user, 'deadlines')
        OR naap_auth.notification_allowed(target_user, 'contracts');
$function$;

-- Catálogo visto pela pessoa: só os tipos liberados para ela (os demais nem aparecem).
CREATE FUNCTION naap_auth.notification_catalog_for(target_user text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'topic', t.topic, 'name', t.name, 'description', t.description, 'category', t.category,
        'source', t.source, 'frequency', t.frequency, 'external', t.external, 'mandatory', t.feature_key IS NULL
    ) ORDER BY t.position), '[]'::jsonb)
    FROM naap_auth.notification_type AS t
    WHERE NOT t.hidden AND naap_auth.notification_allowed(target_user, t.topic);
$function$;

CREATE FUNCTION naap_auth.member_notification_catalog(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF actor.temporary_admin_until IS NOT NULL THEN
        RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'topic', t.topic, 'name', t.name, 'description', t.description, 'category', t.category,
            'source', t.source, 'frequency', t.frequency, 'external', t.external, 'mandatory', t.feature_key IS NULL
        ) ORDER BY t.position), '[]'::jsonb) FROM naap_auth.notification_type AS t WHERE NOT t.hidden);
    END IF;
    RETURN naap_auth.notification_catalog_for(actor.username);
END;
$function$;

-- Toda notificação passa pelo catálogo: tipo não liberado para a pessoa não gera alerta nem envio.
CREATE OR REPLACE FUNCTION naap_auth.raise_alert(target text, alert_topic text, dedupe text, alert_title text,
                                                 alert_body text, alert_client text, alert_link text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    prefs naap_auth.notification_preference := naap_auth.effective_preferences(target);
    wanted boolean;
    created uuid;
BEGIN
    IF NOT naap_auth.notification_allowed(target, alert_topic) THEN
        RETURN false;
    END IF;
    wanted := CASE alert_topic
        WHEN 'publications' THEN prefs.publications WHEN 'changes' THEN prefs.changes
        WHEN 'deadlines' THEN prefs.deadlines WHEN 'contracts' THEN prefs.contracts
        WHEN 'notices' THEN prefs.notices WHEN 'requests' THEN prefs.requests ELSE true END;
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
    IF NOT prefs.paused AND (SELECT external FROM naap_auth.notification_type WHERE topic = alert_topic) THEN
        INSERT INTO naap_auth.alert_delivery (alert_id, channel)
        SELECT created, ch.channel FROM naap_auth.notification_channel AS ch
        WHERE ch.username = target AND ch.enabled AND ch.address IS NOT NULL AND alert_topic = ANY (ch.topics);
    END IF;
    RETURN true;
END;
$function$;

-- Rotinas: o alerta respeita a liberação "Rotina atribuída ou aprovada".
CREATE OR REPLACE FUNCTION naap_auth.routine_notify(target_tenant uuid, target_account uuid, key text, headline text,
                                                   detail text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, link)
    SELECT c.username, 'routines', key, left(headline, 200), left(coalesce(detail, ''), 1000), '/rotinas'
    FROM naap_auth.credential AS c
    WHERE c.tenant_id = target_tenant AND c.account_id = target_account AND c.enabled
      AND naap_auth.notification_allowed(c.username, 'routines')
    ON CONFLICT (username, dedupe_key) DO NOTHING;
$function$;

-- Monitor do PNCP: só consulta clientes de quem tem alguma notificação de licitação liberada.
CREATE OR REPLACE FUNCTION naap_auth.notifier_targets()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH active AS (
        SELECT s.tenant_id, s.municipality_code, s.cnpj, naap_auth.effective_preferences(c.username) AS p
        FROM naap_portfolio.assignment AS s
        JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
        WHERE s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin AND c.temporary_admin_until IS NULL
          AND naap_auth.bid_notifications_allowed(c.username)
        UNION ALL
        SELECT k.tenant_id, k.municipality_code, k.cnpj, naap_auth.effective_preferences(d.username)
        FROM naap_auth.company_directors() AS d(username), naap_auth.company_clients() AS k
        WHERE naap_auth.bid_notifications_allowed(d.username)
    ), purchases AS (
        SELECT * FROM active WHERE (p).publications OR (p).changes OR (p).deadlines
    ), cities AS (
        SELECT DISTINCT municipality_code AS code FROM purchases WHERE cnpj IS NULL
    )
    SELECT jsonb_build_object(
        'cities', coalesce((SELECT jsonb_agg(code ORDER BY code) FROM cities), '[]'::jsonb),
        'entities', coalesce((SELECT jsonb_agg(DISTINCT cnpj) FROM purchases
                              WHERE cnpj IS NOT NULL AND municipality_code NOT IN (SELECT code FROM cities)), '[]'::jsonb),
        'contracts', coalesce((
            SELECT jsonb_agg(DISTINCT coalesce(a.cnpj, o.cnpj))
            FROM active AS a
            LEFT JOIN naap_portfolio.organization AS o
              ON a.cnpj IS NULL AND o.tenant_id = a.tenant_id AND o.municipality_code = a.municipality_code
             AND o.archived_at IS NULL
            WHERE (a.p).contracts AND coalesce(a.cnpj, o.cnpj) IS NOT NULL), '[]'::jsonb));
$function$;


-- Matriz da Gestão: informa o tipo de cada chave e o catálogo completo para a tela explicar cada notificação.
CREATE OR REPLACE FUNCTION naap_auth.general_admin_access_matrix(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'features', (SELECT jsonb_agg(feature_key ORDER BY position) FROM naap_auth.feature),
        'kinds', (SELECT jsonb_object_agg(feature_key, kind) FROM naap_auth.feature),
        'notifications', (SELECT jsonb_agg(jsonb_build_object(
            'topic', t.topic, 'feature', t.feature_key, 'name', t.name, 'description', t.description,
            'category', t.category, 'source', t.source, 'frequency', t.frequency, 'external', t.external,
            'mandatory', t.feature_key IS NULL) ORDER BY t.position)
            FROM naap_auth.notification_type AS t WHERE NOT t.hidden),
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

REVOKE ALL ON FUNCTION naap_auth.notification_allowed(text, text), naap_auth.bid_notifications_allowed(text),
    naap_auth.notification_catalog_for(text), naap_auth.member_notification_catalog(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.member_notification_catalog(text) TO naap_portfolio_api;
