-- Migração 0035: situação fiscal dos municípios (CAUC e Siconfi, dados abertos do Tesouro Nacional).
--
-- O monitor da API baixa uma vez por dia útil o relatório do CAUC com todos os municípios (CSV público do
-- Tesouro Transparente) e grava a situação de cada exigência em naap_fiscal.cauc_status. A comparação com o
-- dia anterior gera o alerta 'fiscal' (nova pendência, pendência regularizada, comprovação vencendo em até
-- 15 dias) para quem atende o município e para o diretor financeiro. O extrato de entregas do Siconfi (API
-- aberta) é guardado só para os municípios atendidos, para a tela mostrar o que foi homologado e quando.
-- Função 'situacao-fiscal' (tela) e notificação 'notif-situacao-fiscal' seguem a matriz de permissões.

-- ---------- Catálogo e permissões ----------

ALTER TABLE naap_auth.notification_type DROP CONSTRAINT notification_type_category_check;
ALTER TABLE naap_auth.notification_type ADD CONSTRAINT notification_type_category_check
    CHECK (category IN ('Licitações e contratos', 'Situação fiscal', 'Equipe', 'Sistema'));

INSERT INTO naap_auth.feature (feature_key, position, kind) VALUES
    ('situacao-fiscal', 130, 'funcao'), ('notif-situacao-fiscal', 270, 'notificacao');

INSERT INTO naap_auth.profile_feature (profile, feature_key, enabled)
SELECT p.profile, f.feature_key, true
FROM (VALUES ('contador'), ('lider'), ('diretor-financeiro')) AS p(profile),
     (VALUES ('situacao-fiscal'), ('notif-situacao-fiscal')) AS f(feature_key);

INSERT INTO naap_auth.notification_type
    (topic, feature_key, position, category, name, description, source, frequency, external, hidden) VALUES
    ('fiscal', 'notif-situacao-fiscal', 45, 'Situação fiscal', 'Situação fiscal do município (CAUC)',
     'Nova pendência, pendência regularizada ou comprovação que vence em até 15 dias no CAUC de um município acompanhado (a carteira da pessoa ou, para o diretor, todos os clientes da empresa).',
     'Tesouro Nacional · CAUC (relatório diário em dados abertos)', 'Uma vez por dia útil', true, false);

-- Preferência própria (liga/desliga no perfil) e tópico dos canais externos.
ALTER TABLE naap_auth.notification_preference ADD COLUMN fiscal boolean NOT NULL DEFAULT true;

DO $topics$
DECLARE
    constraint_name text;
BEGIN
    SELECT k.conname INTO constraint_name FROM pg_constraint AS k
    WHERE k.conrelid = 'naap_auth.notification_channel'::regclass AND k.contype = 'c'
      AND pg_get_constraintdef(k.oid) LIKE '%topics%';
    EXECUTE format('ALTER TABLE naap_auth.notification_channel DROP CONSTRAINT %I', constraint_name);
END;
$topics$;
ALTER TABLE naap_auth.notification_channel ADD CONSTRAINT notification_channel_topics_check
    CHECK (topics <@ ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests', 'fiscal']);
ALTER TABLE naap_auth.notification_channel
    ALTER COLUMN topics SET DEFAULT ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests', 'fiscal'];
-- Canais já configurados passam a levar o novo tipo; a pessoa desmarca no perfil se não quiser.
UPDATE naap_auth.notification_channel SET topics = topics || 'fiscal'::text WHERE NOT 'fiscal' = ANY (topics);

CREATE OR REPLACE FUNCTION naap_auth.effective_preferences(target text)
    RETURNS naap_auth.notification_preference LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(
        (SELECT p FROM naap_auth.notification_preference AS p WHERE p.username = target),
        ROW(target, true, true, true, false, true, true, 2::smallint, false, true)::naap_auth.notification_preference);
$function$;

CREATE OR REPLACE FUNCTION naap_auth.preferences_json(p naap_auth.notification_preference)
    RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object('publications', p.publications, 'changes', p.changes, 'deadlines', p.deadlines,
                              'contracts', p.contracts, 'notices', p.notices, 'requests', p.requests,
                              'fiscal', p.fiscal, 'deadline_days', p.deadline_days, 'paused', p.paused);
$function$;

CREATE OR REPLACE FUNCTION naap_auth.channel_json(target text)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_object_agg(k.channel, jsonb_build_object(
        'address', ch.address, 'enabled', coalesce(ch.enabled, false),
        'topics', to_jsonb(coalesce(ch.topics, ARRAY['publications', 'changes', 'deadlines', 'contracts', 'notices',
                                                      'requests', 'fiscal'])),
        'linking', ch.link_code IS NOT NULL AND ch.link_expires_at > clock_timestamp(),
        'last_sent_at', ch.last_sent_at, 'last_error', ch.last_error))
    FROM unnest(ARRAY['email', 'telegram', 'slack', 'whatsapp']) AS k(channel)
    LEFT JOIN naap_auth.notification_channel AS ch ON ch.username = target AND ch.channel = k.channel;
$function$;

CREATE OR REPLACE FUNCTION naap_auth.notification_settings(session_digest text, changes jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    prefs jsonb := changes->'preferences';
    item record;
    new_address text;
BEGIN
    IF prefs IS NOT NULL THEN
        INSERT INTO naap_auth.notification_preference AS p
            (username, publications, changes, deadlines, contracts, notices, requests, deadline_days, paused, fiscal)
        VALUES (actor.username, (prefs->>'publications')::boolean, (prefs->>'changes')::boolean,
                (prefs->>'deadlines')::boolean, (prefs->>'contracts')::boolean, (prefs->>'notices')::boolean,
                (prefs->>'requests')::boolean, (prefs->>'deadline_days')::smallint, (prefs->>'paused')::boolean,
                coalesce((prefs->>'fiscal')::boolean, true))
        ON CONFLICT (username) DO UPDATE SET publications = EXCLUDED.publications, changes = EXCLUDED.changes,
            deadlines = EXCLUDED.deadlines, contracts = EXCLUDED.contracts, notices = EXCLUDED.notices,
            requests = EXCLUDED.requests, deadline_days = EXCLUDED.deadline_days, paused = EXCLUDED.paused,
            fiscal = EXCLUDED.fiscal;
    END IF;
    FOR item IN SELECT key, value FROM jsonb_each(coalesce(changes->'channels', '{}'::jsonb)) LOOP
        new_address := nullif(btrim(coalesce(item.value->>'address', '')), '');
        INSERT INTO naap_auth.notification_channel AS ch (username, channel, address, enabled, topics)
        VALUES (actor.username, item.key, CASE WHEN item.key = 'telegram' THEN NULL ELSE new_address END,
                false, ARRAY(SELECT jsonb_array_elements_text(item.value->'topics')))
        ON CONFLICT (username, channel) DO UPDATE SET
            address = CASE WHEN item.key <> 'telegram' THEN EXCLUDED.address
                           WHEN new_address IS NULL THEN NULL ELSE ch.address END,
            topics = EXCLUDED.topics,
            last_error = CASE WHEN ch.address IS DISTINCT FROM
                                   (CASE WHEN item.key <> 'telegram' THEN EXCLUDED.address ELSE ch.address END)
                              THEN NULL ELSE ch.last_error END,
            updated_at = clock_timestamp();
        UPDATE naap_auth.notification_channel
        SET enabled = (item.value->>'enabled')::boolean AND address IS NOT NULL
        WHERE username = actor.username AND channel = item.key;
    END LOOP;
    IF changes IS NOT NULL THEN
        INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
        VALUES (actor.tenant_id, actor.account_id, 'notification_settings.updated', 'notification_settings',
                actor.account_id::text, 'success');
    END IF;
    RETURN jsonb_build_object('preferences', naap_auth.preferences_json(naap_auth.effective_preferences(actor.username)),
                              'channels', naap_auth.channel_json(actor.username));
END;
$function$;

-- Mesmo corpo da migração 0034, com a preferência 'fiscal'.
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
        WHEN 'notices' THEN prefs.notices WHEN 'requests' THEN prefs.requests
        WHEN 'fiscal' THEN prefs.fiscal ELSE true END;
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

-- ---------- Dados do CAUC e do Siconfi ----------

-- Dados públicos (re-baixáveis do Tesouro) ficam no esquema próprio naap_fiscal: fora das cópias de segurança
-- da Gestão (que cobrem naap_portfolio e naap_auth) e intocados por uma restauração.
CREATE SCHEMA naap_fiscal;
REVOKE ALL ON SCHEMA naap_fiscal FROM PUBLIC;

-- Ordem natural do código (1.1 < 1.5 < 2.1.1 < 3.1.2 < 5.7), independente da ordem em que a legenda chegou.
CREATE FUNCTION naap_auth.cauc_item_position(code text)
    RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT split_part(code, '.', 1)::integer * 10000 + coalesce(nullif(split_part(code, '.', 2), '')::integer, 0) * 100
           + coalesce(nullif(split_part(code, '.', 3), '')::integer, 0);
$function$;

-- Exigências do CAUC. A legenda vem no próprio arquivo do Tesouro e atualiza esta tabela a cada carga.
CREATE TABLE naap_fiscal.cauc_item (
    code text PRIMARY KEY CHECK (code ~ '^[1-9](\.[0-9]{1,2}){1,2}$'),
    section text NOT NULL CHECK (char_length(section) BETWEEN 3 AND 160),
    label text NOT NULL CHECK (char_length(label) BETWEEN 3 AND 300),
    position integer NOT NULL
);
INSERT INTO naap_fiscal.cauc_item (code, section, label, position) VALUES
    ('1.1', 'Obrigações de Adimplência Financeira', 'Regularidade quanto a Tributos, a Contribuições Previdenciárias Federais e à Dívida Ativa da União', 10),
    ('1.2', 'Obrigações de Adimplência Financeira', 'Regularidade no pagamento de precatórios judiciais', 20),
    ('1.3', 'Obrigações de Adimplência Financeira', 'Regularidade quanto a Contribuições para o FGTS', 30),
    ('1.4', 'Obrigações de Adimplência Financeira', 'Regularidade em relação à Adimplência Financeira em Empréstimos e Financiamentos concedidos pela União', 40),
    ('1.5', 'Obrigações de Adimplência Financeira', 'Regularidade perante o Poder Público Federal', 50),
    ('2.1.1', 'Adimplemento na Prestação de Contas de Convênios', 'Prestação de contas de recursos federais: SIAFI/Subsistema Transferências', 60),
    ('2.1.2', 'Adimplemento na Prestação de Contas de Convênios', 'Prestação de contas de recursos federais: Transferegov.br', 70),
    ('3.1.1', 'Obrigações de Transparência', 'Publicação do Relatório de Gestão Fiscal', 80),
    ('3.1.2', 'Obrigações de Transparência', 'Encaminhamento do Relatório de Gestão Fiscal ao Siconfi', 90),
    ('3.2.1', 'Obrigações de Transparência', 'Publicação do Relatório Resumido de Execução Orçamentária - RREO', 100),
    ('3.2.2', 'Obrigações de Transparência', 'Encaminhamento do Relatório Resumido de Execução Orçamentária ao Siconfi', 110),
    ('3.2.3', 'Obrigações de Transparência', 'Encaminhamento do Anexo 8 do Relatório Resumido de Execução Orçamentária ao Siope', 120),
    ('3.2.4', 'Obrigações de Transparência', 'Encaminhamento do Anexo 12 do Relatório Resumido de Execução Orçamentária ao Siops', 130),
    ('3.3', 'Obrigações de Transparência', 'Encaminhamento das Contas Anuais', 140),
    ('3.4.1', 'Obrigações de Transparência', 'Encaminhamento da Matriz de Saldos Contábeis Mensal', 150),
    ('3.4.2', 'Obrigações de Transparência', 'Encaminhamento da Matriz de Saldos Contábeis de Encerramento', 160),
    ('3.5', 'Obrigações de Transparência', 'Encaminhamento de Informações para o Cadastro da Dívida Pública - CDP', 170),
    ('3.6', 'Obrigações de Transparência', 'Transparência da execução orçamentária e financeira em meio eletrônico de acesso público', 180),
    ('3.7', 'Obrigações de Transparência', 'Adoção de Sistema Integrado de Administração Financeira e Controle - Siafic', 190),
    ('4.1', 'Adimplemento de Obrigações Constitucionais ou Legais', 'Exercício da Plena Competência Tributária', 200),
    ('4.2', 'Adimplemento de Obrigações Constitucionais ou Legais', 'Regularidade Previdenciária', 210),
    ('5.1', 'Cumprimento de Limites Constitucionais e Legais', 'Aplicação Mínima de recursos em Educação', 220),
    ('5.2', 'Cumprimento de Limites Constitucionais e Legais', 'Aplicação Mínima de recursos em Saúde', 230),
    ('5.3', 'Cumprimento de Limites Constitucionais e Legais', 'Limite de Despesas com Parcerias Público-Privadas - PPP', 240),
    ('5.4', 'Cumprimento de Limites Constitucionais e Legais', 'Limite de operações de crédito, inclusive por antecipação de receita', 250),
    ('5.5', 'Cumprimento de Limites Constitucionais e Legais', 'Regularidade na aplicação mínima do Fundeb para pagamento de profissionais da educação básica', 260),
    ('5.6', 'Cumprimento de Limites Constitucionais e Legais', 'Regularidade na aplicação mínima da complementação da União ao Fundeb em despesas de capital', 270),
    ('5.7', 'Cumprimento de Limites Constitucionais e Legais', 'Regularidade na aplicação de 50% da complementação VAAT do Fundeb na educação infantil', 280);
UPDATE naap_fiscal.cauc_item SET position = naap_auth.cauc_item_position(code);

-- Situação mais recente de cada município (todos os municípios do relatório, para cliente novo já ter dado).
-- items: {"1.1": "2027-05-30" | "!" | "desabilitado" | outro texto}; a data é a validade da comprovação.
CREATE TABLE naap_fiscal.cauc_status (
    ibge text PRIMARY KEY CHECK (ibge ~ '^[0-9]{7}$'),
    uf text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
    population integer,
    searched_on date NOT NULL,
    items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Histórico de mudanças (nova pendência e regularização) para a linha do tempo da tela.
CREATE TABLE naap_fiscal.cauc_change (
    change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ibge text NOT NULL CHECK (ibge ~ '^[0-9]{7}$'),
    item text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('pendente', 'regularizado')),
    previous text,
    current text,
    searched_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cauc_change_city ON naap_fiscal.cauc_change (ibge, searched_on DESC);

-- Extrato de entregas do Siconfi (RREO, RGF, DCA, MSC) por município e exercício.
CREATE TABLE naap_fiscal.siconfi_extract (
    ibge text NOT NULL CHECK (ibge ~ '^[0-9]{7}$'),
    year smallint NOT NULL CHECK (year BETWEEN 2015 AND 2100),
    deliveries jsonb NOT NULL CHECK (jsonb_typeof(deliveries) = 'array'),
    fetched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (ibge, year)
);

-- Última execução de cada fonte (para a tela e para não baixar o mesmo arquivo duas vezes).
CREATE TABLE naap_fiscal.fiscal_source_run (
    source text PRIMARY KEY CHECK (source IN ('cauc', 'siconfi')),
    marker text CHECK (char_length(marker) <= 200),
    searched_on date,
    last_ok_at timestamptz,
    last_error text CHECK (char_length(last_error) <= 300),
    last_error_at timestamptz
);
INSERT INTO naap_fiscal.fiscal_source_run (source) VALUES ('cauc'), ('siconfi');

-- Estado de uma exigência na data da pesquisa. Data igual à da pesquisa = conferida no dia (regular).
CREATE FUNCTION naap_auth.cauc_state(value text, searched date)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT CASE
        WHEN value IS NULL OR value = '' THEN 'sem_info'
        WHEN value = '!' THEN 'pendente'
        WHEN value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN CASE
            WHEN value::date < searched THEN 'pendente'
            WHEN value::date <= searched + 15 AND value::date > searched THEN 'vencendo'
            ELSE 'regular' END
        WHEN value = 'desabilitado' THEN 'desabilitado'
        ELSE 'sem_info' END;
$function$;

-- Municípios atendidos (qualquer carteira ativa de qualquer grupo).
CREATE FUNCTION naap_auth.fiscal_targets()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(DISTINCT municipality_code), '[]'::jsonb) FROM naap_auth.company_clients();
$function$;

-- Quem acompanha o município: carteiras ativas que o incluem (município inteiro ou entidade dele) e diretores.
CREATE FUNCTION naap_auth.fiscal_watchers(city_code text)
    RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT DISTINCT c.username
    FROM naap_portfolio.assignment AS s
    JOIN naap_auth.credential AS c ON c.tenant_id = s.tenant_id AND c.account_id = s.account_id
    JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
    LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
    WHERE s.municipality_code = city_code AND s.revoked_at IS NULL AND c.enabled AND NOT c.general_admin
      AND c.temporary_admin_until IS NULL AND m.archived_at IS NULL AND o.archived_at IS NULL
    UNION
    SELECT d.username FROM naap_auth.company_directors() AS d(username)
    WHERE EXISTS (SELECT 1 FROM naap_auth.company_clients() AS k WHERE k.municipality_code = city_code);
$function$;

-- Legenda do arquivo: [{"code": "1.1", "section": "...", "label": "..."}]. Item sem seção conhecida é ignorado.
CREATE FUNCTION naap_auth.fiscal_cauc_legend(legend jsonb)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    changed integer;
BEGIN
    INSERT INTO naap_fiscal.cauc_item (code, section, label, position)
    SELECT e->>'code', left(e->>'section', 160), left(e->>'label', 300), naap_auth.cauc_item_position(e->>'code')
    FROM jsonb_array_elements(legend) AS x(e)
    WHERE e->>'code' ~ '^[1-9](\.[0-9]{1,2}){1,2}$' AND char_length(e->>'section') >= 3 AND char_length(e->>'label') >= 3
    ON CONFLICT (code) DO UPDATE SET section = EXCLUDED.section, label = EXCLUDED.label, position = EXCLUDED.position;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed;
END;
$function$;

-- Carga de um lote do CAUC. rows: [{"ibge","uf","name","population","items":{...}}].
-- Primeira carga de um município só registra (sem alerta). Mesmo dia de pesquisa: ignora (idempotente).
-- Devolve quantos alertas novos foram criados.
CREATE FUNCTION naap_auth.fiscal_cauc_ingest(searched date, rows jsonb)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    entry jsonb;
    code text := '';
    before naap_fiscal.cauc_status;
    fresh jsonb;
    pending text[];
    solved text[];
    expiring text[];
    title text;
    body text;
    watcher text;
    raised integer := 0;
    city text;
BEGIN
    FOR entry IN SELECT * FROM jsonb_array_elements(rows) LOOP
        code := entry->>'ibge';
        IF code !~ '^[0-9]{7}$' OR entry->>'uf' !~ '^[A-Z]{2}$' OR jsonb_typeof(entry->'items') <> 'object' THEN
            CONTINUE;
        END IF;
        fresh := entry->'items';
        SELECT * INTO before FROM naap_fiscal.cauc_status WHERE ibge = code;
        IF FOUND AND before.searched_on >= searched THEN
            CONTINUE;
        END IF;
        INSERT INTO naap_fiscal.cauc_status AS s (ibge, uf, name, population, searched_on, items)
        VALUES (code, entry->>'uf', left(entry->>'name', 120),
                CASE WHEN entry->>'population' ~ '^[0-9]{1,9}$' THEN (entry->>'population')::integer END,
                searched, fresh)
        ON CONFLICT (ibge) DO UPDATE SET uf = EXCLUDED.uf, name = EXCLUDED.name, population = EXCLUDED.population,
            searched_on = EXCLUDED.searched_on, items = EXCLUDED.items, updated_at = clock_timestamp();
        IF before.ibge IS NULL THEN
            CONTINUE;
        END IF;

        SELECT array_agg(k.key ORDER BY i.position NULLS LAST, k.key)
               FILTER (WHERE naap_auth.cauc_state(k.value, searched) = 'pendente'
                         AND naap_auth.cauc_state(before.items->>k.key, before.searched_on) <> 'pendente'),
               array_agg(k.key ORDER BY i.position NULLS LAST, k.key)
               FILTER (WHERE naap_auth.cauc_state(k.value, searched) IN ('regular', 'vencendo')
                         AND naap_auth.cauc_state(before.items->>k.key, before.searched_on) = 'pendente'),
               array_agg(k.key ORDER BY i.position NULLS LAST, k.key)
               FILTER (WHERE naap_auth.cauc_state(k.value, searched) = 'vencendo'
                         AND (naap_auth.cauc_state(before.items->>k.key, before.searched_on) <> 'vencendo'
                              OR before.items->>k.key IS DISTINCT FROM k.value))
        INTO pending, solved, expiring
        FROM jsonb_each_text(fresh) AS k(key, value)
        LEFT JOIN naap_fiscal.cauc_item AS i ON i.code = k.key;

        INSERT INTO naap_fiscal.cauc_change (ibge, item, kind, previous, current, searched_on)
        SELECT code, x.item, 'pendente', before.items->>x.item, fresh->>x.item, searched
        FROM unnest(coalesce(pending, '{}')) AS x(item)
        UNION ALL
        SELECT code, x.item, 'regularizado', before.items->>x.item, fresh->>x.item, searched
        FROM unnest(coalesce(solved, '{}')) AS x(item);

        IF coalesce(cardinality(pending), 0) + coalesce(cardinality(solved), 0) + coalesce(cardinality(expiring), 0) = 0 THEN
            CONTINUE;
        END IF;
        city := (entry->>'name') || '-' || (entry->>'uf');
        title := 'CAUC · ' || city || ': ' || concat_ws(', ',
            CASE cardinality(pending) WHEN 1 THEN '1 nova pendência' ELSE cardinality(pending) || ' novas pendências' END,
            CASE cardinality(solved) WHEN 1 THEN '1 regularizada' ELSE cardinality(solved) || ' regularizadas' END,
            CASE cardinality(expiring) WHEN 1 THEN '1 vence em até 15 dias' ELSE cardinality(expiring) || ' vencem em até 15 dias' END);
        body := concat_ws(E'\n',
            CASE WHEN cardinality(pending) > 0 THEN 'Pendente: ' || (
                SELECT string_agg(x.item || ' ' || coalesce(i.label, ''), '; ' ORDER BY x.n)
                FROM unnest(pending) WITH ORDINALITY AS x(item, n) LEFT JOIN naap_fiscal.cauc_item AS i ON i.code = x.item) END,
            CASE WHEN cardinality(solved) > 0 THEN 'Regularizada: ' || (
                SELECT string_agg(x.item || ' ' || coalesce(i.label, ''), '; ' ORDER BY x.n)
                FROM unnest(solved) WITH ORDINALITY AS x(item, n) LEFT JOIN naap_fiscal.cauc_item AS i ON i.code = x.item) END,
            CASE WHEN cardinality(expiring) > 0 THEN 'Vence em breve: ' || (
                SELECT string_agg(x.item || ' até ' || to_char((fresh->>x.item)::date, 'DD/MM/YYYY'), '; ' ORDER BY x.n)
                FROM unnest(expiring) WITH ORDINALITY AS x(item, n)) END);
        FOR watcher IN SELECT * FROM naap_auth.fiscal_watchers(code) LOOP
            IF naap_auth.raise_alert(watcher, 'fiscal', 'cauc:' || code || ':' || searched, title, body, city,
                                     '/situacao-fiscal') THEN
                raised := raised + 1;
            END IF;
        END LOOP;
    END LOOP;
    RETURN raised;
END;
$function$;

-- Extrato do Siconfi já resumido pelo monitor: [{"institution","deliverable","period","periodicity","status","date","form"}].
CREATE FUNCTION naap_auth.fiscal_siconfi_store(city_code text, reference_year integer, deliveries jsonb)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_fiscal.siconfi_extract (ibge, year, deliveries) VALUES (city_code, reference_year, deliveries)
    ON CONFLICT (ibge, year) DO UPDATE SET deliveries = EXCLUDED.deliveries, fetched_at = clock_timestamp();
$function$;

CREATE FUNCTION naap_auth.fiscal_source_report(source_key text, ok boolean, new_marker text, searched date, error text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    UPDATE naap_fiscal.fiscal_source_run SET
        marker = CASE WHEN ok THEN coalesce(left(new_marker, 200), marker) ELSE marker END,
        searched_on = CASE WHEN ok THEN coalesce(searched, searched_on) ELSE searched_on END,
        last_ok_at = CASE WHEN ok THEN clock_timestamp() ELSE last_ok_at END,
        last_error = CASE WHEN ok THEN NULL ELSE left(error, 300) END,
        last_error_at = CASE WHEN ok THEN last_error_at ELSE clock_timestamp() END
    WHERE source = source_key;
$function$;

CREATE FUNCTION naap_auth.fiscal_source_state()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_object_agg(source, jsonb_build_object('marker', marker, 'searched_on', searched_on,
                                                      'last_ok_at', last_ok_at, 'last_error', last_error,
                                                      'last_error_at', last_error_at))
    FROM naap_fiscal.fiscal_source_run;
$function$;

CREATE FUNCTION naap_auth.fiscal_housekeeping()
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    DELETE FROM naap_fiscal.cauc_change WHERE created_at < clock_timestamp() - interval '400 days';
    DELETE FROM naap_fiscal.siconfi_extract AS e
    WHERE NOT EXISTS (SELECT 1 FROM naap_auth.company_clients() AS k WHERE k.municipality_code = e.ibge)
      AND e.fetched_at < clock_timestamp() - interval '30 days';
$function$;

-- ---------- Leitura para a tela ----------

-- Painel de situação fiscal de uma lista de municípios (com os grupos que os atendem).
CREATE FUNCTION naap_auth.fiscal_overview(scope jsonb)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    WITH cities AS (
        SELECT x->>'code' AS code, x->>'name' AS local_name, x->'groups' AS groups
        FROM jsonb_array_elements(scope) AS x
    ), detail AS (
        SELECT c.code, c.local_name, c.groups, s.uf, s.name, s.population, s.searched_on, s.items,
               (SELECT jsonb_object_agg(k.key, jsonb_build_object('value', k.value,
                                                                  'state', naap_auth.cauc_state(k.value, s.searched_on)))
                FROM jsonb_each_text(s.items) AS k(key, value)) AS states
        FROM cities AS c LEFT JOIN naap_fiscal.cauc_status AS s ON s.ibge = c.code
    )
    SELECT jsonb_build_object(
        'sources', naap_auth.fiscal_source_state(),
        'items', (SELECT jsonb_agg(jsonb_build_object('code', code, 'section', section, 'label', label) ORDER BY position)
                  FROM naap_fiscal.cauc_item),
        'municipalities', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'code', d.code, 'name', coalesce(d.name, d.local_name), 'uf', d.uf, 'population', d.population,
            'groups', d.groups, 'searched_on', d.searched_on, 'items', coalesce(d.states, '{}'::jsonb),
            'counts', jsonb_build_object(
                'pendente', (SELECT count(*) FROM jsonb_each(d.states) AS e WHERE e.value->>'state' = 'pendente'),
                'vencendo', (SELECT count(*) FROM jsonb_each(d.states) AS e WHERE e.value->>'state' = 'vencendo'),
                'regular', (SELECT count(*) FROM jsonb_each(d.states) AS e WHERE e.value->>'state' = 'regular')),
            'changes', coalesce((SELECT jsonb_agg(jsonb_build_object('item', h.item, 'kind', h.kind, 'previous', h.previous,
                                                                    'current', h.current, 'searched_on', h.searched_on)
                                                  ORDER BY h.change_id DESC)
                                 FROM (SELECT * FROM naap_fiscal.cauc_change AS ch WHERE ch.ibge = d.code
                                       ORDER BY ch.change_id DESC LIMIT 20) AS h), '[]'::jsonb),
            'siconfi', coalesce((SELECT jsonb_agg(jsonb_build_object('year', e.year, 'fetched_at', e.fetched_at,
                                                                    'deliveries', e.deliveries) ORDER BY e.year DESC)
                                 FROM naap_fiscal.siconfi_extract AS e WHERE e.ibge = d.code), '[]'::jsonb)
        ) ORDER BY (SELECT count(*) FROM jsonb_each(d.states) AS e WHERE e.value->>'state' = 'pendente') DESC,
                   coalesce(d.name, d.local_name)) FROM detail AS d), '[]'::jsonb));
$function$;

-- Municípios da empresa (diretor e administração) com os grupos que os atendem.
CREATE FUNCTION naap_auth.fiscal_company_scope()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'groups', groups)), '[]'::jsonb)
    FROM (SELECT municipality_code AS code, min(city) AS name,
                 to_jsonb(array_agg(DISTINCT group_name ORDER BY group_name)) AS groups
          FROM naap_auth.company_clients() GROUP BY municipality_code) AS x;
$function$;

CREATE FUNCTION naap_auth.member_fiscal_overview(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    scope jsonb;
    company boolean := actor.temporary_admin_until IS NOT NULL
                       OR naap_auth.access_profile_of(actor) = 'diretor-financeiro';
BEGIN
    IF actor.temporary_admin_until IS NULL AND NOT naap_auth.feature_allowed(actor.username, 'situacao-fiscal') THEN
        RAISE EXCEPTION 'A situação fiscal não está liberada para o seu perfil.' USING ERRCODE = '42501';
    END IF;
    IF company THEN
        scope := naap_auth.fiscal_company_scope();
    ELSE
        SELECT coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'groups', jsonb_build_array(x.grp))),
                        '[]'::jsonb)
        INTO scope
        FROM (SELECT DISTINCT s.municipality_code AS code, m.name, t.name AS grp
              FROM naap_portfolio.assignment AS s
              JOIN naap_portfolio.municipality AS m ON m.tenant_id = s.tenant_id AND m.ibge_code = s.municipality_code
              JOIN naap_portfolio.tenant AS t ON t.tenant_id = s.tenant_id
              LEFT JOIN naap_portfolio.organization AS o ON o.tenant_id = s.tenant_id AND o.cnpj = s.cnpj
              WHERE s.tenant_id = actor.tenant_id AND s.account_id = actor.account_id AND s.revoked_at IS NULL
                AND m.archived_at IS NULL AND o.archived_at IS NULL) AS x;
    END IF;
    RETURN naap_auth.fiscal_overview(scope) || jsonb_build_object('scope', CASE WHEN company THEN 'empresa' ELSE 'carteira' END);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_fiscal_overview(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN naap_auth.fiscal_overview(naap_auth.fiscal_company_scope()) || jsonb_build_object('scope', 'empresa');
END;
$function$;

REVOKE ALL ON FUNCTION naap_auth.cauc_state(text, date), naap_auth.cauc_item_position(text), naap_auth.fiscal_targets(), naap_auth.fiscal_watchers(text),
    naap_auth.fiscal_cauc_legend(jsonb), naap_auth.fiscal_cauc_ingest(date, jsonb),
    naap_auth.fiscal_siconfi_store(text, integer, jsonb), naap_auth.fiscal_source_report(text, boolean, text, date, text),
    naap_auth.fiscal_source_state(), naap_auth.fiscal_housekeeping(), naap_auth.fiscal_overview(jsonb),
    naap_auth.fiscal_company_scope(), naap_auth.member_fiscal_overview(text),
    naap_auth.general_admin_fiscal_overview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.fiscal_targets(), naap_auth.fiscal_cauc_legend(jsonb),
    naap_auth.fiscal_cauc_ingest(date, jsonb), naap_auth.fiscal_siconfi_store(text, integer, jsonb),
    naap_auth.fiscal_source_report(text, boolean, text, date, text), naap_auth.fiscal_source_state(),
    naap_auth.fiscal_housekeeping() TO naap_notifier;
GRANT EXECUTE ON FUNCTION naap_auth.member_fiscal_overview(text) TO naap_portfolio_api;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_fiscal_overview(text) TO naap_general_admin_api;
