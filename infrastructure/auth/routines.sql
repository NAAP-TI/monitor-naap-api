-- Migração 0023: rotinas, checklists, POPs e base de conhecimento.
-- Biblioteca (naap_auth.routine) com três tipos: checklist (passos a marcar), POP (procedimento escrito, com passos
-- opcionais) e dúvida frequente (pergunta e resposta com a base normativa). Cada item tem um alcance:
--   pessoal  só o autor vê (contador ou líder);
--   grupo    o grupo inteiro vê e usa (só o contador-líder publica);
--   padrao   todos os grupos veem: o líder propõe e a administração geral aprova.
-- Execuções (naap_auth.routine_run) guardam uma cópia dos passos com o que foi marcado, para o próprio contador ou
-- atribuídas pelo líder a pessoas do grupo (aviso no sino). As perguntas feitas à IA ficam em routine_question,
-- e o líder vê as do grupo para transformar as recorrentes em dúvidas frequentes.

CREATE TABLE naap_auth.routine (
    routine_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('checklist', 'pop', 'faq')),
    category text NOT NULL CHECK (category IN ('fechamento_mensal', 'fechamento_anual', 'conferencia',
                                               'prestacao_contas', 'licitacoes', 'pessoal', 'outro')),
    title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
    summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 600),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
    reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 300),
    items jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 80),
    -- Sem grupo/autor apenas nos modelos que acompanham o sistema (alcance padrão).
    tenant_id uuid REFERENCES naap_portfolio.tenant,
    account_id uuid,
    author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 200),
    scope text NOT NULL CHECK (scope IN ('pessoal', 'grupo', 'padrao')),
    proposal text NOT NULL DEFAULT 'nenhuma' CHECK (proposal IN ('nenhuma', 'pendente', 'recusada')),
    review_note text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 1000),
    proposed_at timestamptz,
    reviewed_at timestamptz,
    revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    archived_at timestamptz,
    CHECK (kind <> 'checklist' OR jsonb_array_length(items) > 0),
    CHECK (kind <> 'faq' OR char_length(btrim(body)) > 0),
    CHECK (scope = 'padrao' OR tenant_id IS NOT NULL),
    CHECK (proposal = 'nenhuma' OR scope = 'grupo'),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id)
        ON DELETE SET NULL (account_id)
);
CREATE INDEX routine_library ON naap_auth.routine (scope, tenant_id) WHERE archived_at IS NULL;
CREATE INDEX routine_review ON naap_auth.routine (proposal) WHERE proposal = 'pendente' AND archived_at IS NULL;

CREATE TABLE naap_auth.routine_run (
    run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    routine_id uuid REFERENCES naap_auth.routine ON DELETE SET NULL,
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
    reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 160),
    due_on date,
    items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 80),
    assigned_by text CHECK (char_length(assigned_by) <= 200),
    assigned_by_account uuid,
    status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'concluida')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    CHECK ((status = 'concluida') = (completed_at IS NOT NULL)),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE
);
CREATE INDEX routine_run_owner ON naap_auth.routine_run (tenant_id, account_id, status, created_at DESC);
CREATE INDEX routine_run_group ON naap_auth.routine_run (tenant_id, created_at DESC);

CREATE TABLE naap_auth.routine_question (
    question_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    question text NOT NULL CHECK (char_length(question) BETWEEN 5 AND 2000),
    answer jsonb NOT NULL CHECK (jsonb_typeof(answer) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, account_id) REFERENCES naap_portfolio.account (tenant_id, account_id) ON DELETE CASCADE
);
CREATE INDEX routine_question_recent ON naap_auth.routine_question (tenant_id, created_at DESC);

-- O sino ganha o tópico das rotinas (atribuições e respostas da Gestão às propostas). Só sino.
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
ALTER TABLE naap_auth.alert ADD CONSTRAINT alert_topic_check CHECK (topic IN (
    'publications', 'changes', 'deadlines', 'contracts', 'notices', 'requests', 'suggestions', 'routines', 'test'));

-- ---------- Funções comuns ----------

CREATE FUNCTION naap_auth.routine_visible(actor naap_auth.credential, item naap_auth.routine)
    RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
    SELECT item.archived_at IS NULL AND (
        item.scope = 'padrao'
        OR (item.scope = 'grupo' AND item.tenant_id = actor.tenant_id)
        OR (item.scope = 'pessoal' AND item.tenant_id = actor.tenant_id AND item.account_id = actor.account_id));
$function$;

-- Quem edita: o autor (itens pessoais e do grupo) ou o líder do grupo (itens do grupo). Padrão só a Gestão retira.
CREATE FUNCTION naap_auth.routine_editable(actor naap_auth.credential, item naap_auth.routine)
    RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
    SELECT item.archived_at IS NULL AND item.scope <> 'padrao' AND item.tenant_id = actor.tenant_id AND (
        item.account_id = actor.account_id OR (item.scope = 'grupo' AND actor.team_lead));
$function$;

CREATE FUNCTION naap_auth.routine_json(item naap_auth.routine, actor naap_auth.credential, full_detail boolean)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', item.routine_id, 'kind', item.kind, 'category', item.category, 'title', item.title,
        'summary', item.summary, 'reference', item.reference, 'scope', item.scope, 'proposal', item.proposal,
        'review_note', item.review_note, 'author', item.author_name, 'steps', jsonb_array_length(item.items),
        'revision', item.revision, 'updated_at', item.updated_at,
        'group', (SELECT t.name FROM naap_portfolio.tenant AS t WHERE t.tenant_id = item.tenant_id),
        'mine', actor.username IS NOT NULL AND item.tenant_id = actor.tenant_id AND item.account_id = actor.account_id,
        'editable', actor.username IS NOT NULL AND naap_auth.routine_editable(actor, item))
    || CASE WHEN full_detail THEN jsonb_build_object('body', item.body, 'items', item.items) ELSE '{}'::jsonb END;
$function$;

CREATE FUNCTION naap_auth.routine_run_json(run naap_auth.routine_run)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', run.run_id, 'routine_id', run.routine_id, 'title', run.title, 'reference', run.reference,
        'due_on', run.due_on, 'items', run.items, 'status', run.status, 'assigned_by', run.assigned_by,
        'total', jsonb_array_length(run.items),
        'done', (SELECT count(*) FROM jsonb_array_elements(run.items) AS i WHERE (i->>'done')::boolean),
        'created_at', run.created_at, 'updated_at', run.updated_at, 'completed_at', run.completed_at,
        'owner', (SELECT split_part(a.display_name, '·', 1) FROM naap_portfolio.account AS a
                  WHERE a.tenant_id = run.tenant_id AND a.account_id = run.account_id));
$function$;

CREATE FUNCTION naap_auth.routine_notify(target_tenant uuid, target_account uuid, key text, headline text,
                                         detail text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_auth.alert (username, topic, dedupe_key, title, body, link)
    SELECT c.username, 'routines', key, left(headline, 200), left(coalesce(detail, ''), 1000), '/rotinas'
    FROM naap_auth.credential AS c
    WHERE c.tenant_id = target_tenant AND c.account_id = target_account AND c.enabled
    ON CONFLICT (username, dedupe_key) DO NOTHING;
$function$;

-- Passos chegam já validados pela API (id, text, hint); aqui só se garante o formato da cópia da execução.
CREATE FUNCTION naap_auth.routine_run_items(steps jsonb)
    RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', s->>'id', 'text', s->>'text', 'hint', coalesce(s->>'hint', ''),
                                                 'done', false, 'note', '', 'done_at', NULL, 'done_by', NULL)
                              ORDER BY n), '[]'::jsonb)
    FROM jsonb_array_elements(steps) WITH ORDINALITY AS e(s, n);
$function$;

-- ---------- Biblioteca ----------

CREATE FUNCTION naap_auth.routine_library(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(naap_auth.routine_json(r, actor, false)
                                            ORDER BY r.kind, r.category, lower(r.title))
                           FROM naap_auth.routine AS r WHERE naap_auth.routine_visible(actor, r)), '[]'::jsonb),
        'team', CASE WHEN actor.team_lead THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('username', c.username, 'name', split_part(a.display_name, '·', 1),
                                                'lead', c.team_lead) ORDER BY a.display_name)
            FROM naap_auth.credential AS c JOIN naap_portfolio.account AS a USING (tenant_id, account_id)
            WHERE c.tenant_id = actor.tenant_id AND c.enabled AND NOT c.general_admin
              AND c.temporary_admin_until IS NULL), '[]'::jsonb) ELSE '[]'::jsonb END);
END;
$function$;

CREATE FUNCTION naap_auth.routine_get(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.routine;
BEGIN
    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = target;
    IF NOT FOUND OR NOT naap_auth.routine_visible(actor, item) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN naap_auth.routine_json(item, actor, true);
END;
$function$;

-- Até 300 itens ativos por conta. Alcance 'grupo' só para o contador-líder.
CREATE FUNCTION naap_auth.routine_save(session_digest text, target uuid, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.routine;
    wanted text := data->>'scope';
BEGIN
    IF wanted NOT IN ('pessoal', 'grupo') OR (wanted = 'grupo' AND NOT actor.team_lead) THEN
        RAISE EXCEPTION 'Scope not allowed' USING ERRCODE = '42501';
    END IF;
    IF target IS NULL THEN
        IF (SELECT count(*) FROM naap_auth.routine WHERE tenant_id = actor.tenant_id
              AND account_id = actor.account_id AND archived_at IS NULL) >= 300 THEN
            RAISE EXCEPTION 'Routine limit reached' USING ERRCODE = '54000';
        END IF;
        INSERT INTO naap_auth.routine (kind, category, title, summary, body, reference, items, tenant_id, account_id,
                                       author_name, scope)
        VALUES (data->>'kind', data->>'category', data->>'title', coalesce(data->>'summary', ''),
                coalesce(data->>'body', ''), coalesce(data->>'reference', ''), coalesce(data->'items', '[]'),
                actor.tenant_id, actor.account_id, naap_auth.suggestion_actor_name(actor), wanted)
        RETURNING * INTO item;
        INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
        VALUES (actor.tenant_id, actor.account_id, 'routine.created', 'routine', item.routine_id::text, 'success');
        RETURN naap_auth.routine_json(item, actor, true);
    END IF;

    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = target FOR UPDATE;
    IF NOT FOUND OR NOT naap_auth.routine_visible(actor, item) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT naap_auth.routine_editable(actor, item) THEN
        RAISE EXCEPTION 'Routine not editable' USING ERRCODE = '42501';
    END IF;
    IF (data->>'revision')::integer IS DISTINCT FROM item.revision THEN
        RAISE EXCEPTION 'Routine changed elsewhere' USING ERRCODE = '40001';
    END IF;
    -- O item do grupo de outra pessoa continua no grupo; voltar para pessoal só o próprio autor.
    IF wanted = 'pessoal' AND item.account_id IS DISTINCT FROM actor.account_id THEN
        RAISE EXCEPTION 'Scope not allowed' USING ERRCODE = '42501';
    END IF;
    UPDATE naap_auth.routine SET
        kind = data->>'kind', category = data->>'category', title = data->>'title',
        summary = coalesce(data->>'summary', ''), body = coalesce(data->>'body', ''),
        reference = coalesce(data->>'reference', ''), items = coalesce(data->'items', '[]'), scope = wanted,
        proposal = CASE WHEN wanted = 'grupo' THEN proposal ELSE 'nenhuma' END,
        revision = revision + 1, updated_at = clock_timestamp()
    WHERE routine_id = target
    RETURNING * INTO item;
    RETURN naap_auth.routine_json(item, actor, true);
END;
$function$;

CREATE FUNCTION naap_auth.routine_archive(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.routine;
BEGIN
    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = target FOR UPDATE;
    IF NOT FOUND OR NOT naap_auth.routine_visible(actor, item) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT naap_auth.routine_editable(actor, item) THEN
        RAISE EXCEPTION 'Routine not editable' USING ERRCODE = '42501';
    END IF;
    UPDATE naap_auth.routine SET archived_at = clock_timestamp(), proposal = 'nenhuma' WHERE routine_id = target;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id, 'routine.archived', 'routine', target::text, 'success');
END;
$function$;

-- O líder propõe (ou desiste de propor) que um item do grupo vire procedimento padrão de todos os grupos.
CREATE FUNCTION naap_auth.routine_propose(session_digest text, target uuid, wanted boolean)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.routine;
BEGIN
    IF NOT actor.team_lead THEN
        RAISE EXCEPTION 'Team lead required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = target FOR UPDATE;
    IF NOT FOUND OR NOT naap_auth.routine_visible(actor, item) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    IF item.scope <> 'grupo' OR NOT naap_auth.routine_editable(actor, item) THEN
        RAISE EXCEPTION 'Only group items can be proposed' USING ERRCODE = '55000';
    END IF;
    UPDATE naap_auth.routine SET
        proposal = CASE WHEN wanted THEN 'pendente' ELSE 'nenhuma' END,
        proposed_at = CASE WHEN wanted THEN clock_timestamp() ELSE proposed_at END,
        review_note = CASE WHEN wanted THEN '' ELSE review_note END
    WHERE routine_id = target
    RETURNING * INTO item;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id,
            CASE WHEN wanted THEN 'routine.proposed' ELSE 'routine.proposal_withdrawn' END,
            'routine', target::text, 'success');
    RETURN naap_auth.routine_json(item, actor, true);
END;
$function$;

-- ---------- Execuções ----------

-- data: routine (uuid), reference, due_on e usernames (vazio = para mim). Atribuir a outras pessoas: só o líder,
-- e só para o próprio grupo. Até 200 execuções abertas por pessoa.
CREATE FUNCTION naap_auth.routine_run_start(session_digest text, data jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    item naap_auth.routine;
    people text[] := ARRAY(SELECT DISTINCT jsonb_array_elements_text(coalesce(data->'usernames', '[]')));
    person naap_auth.credential;
    run naap_auth.routine_run;
    steps jsonb;
    created jsonb := '[]';
    assigner text;
BEGIN
    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = (data->>'routine')::uuid;
    IF NOT FOUND OR NOT naap_auth.routine_visible(actor, item) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    steps := CASE WHEN jsonb_array_length(item.items) > 0 THEN item.items
                  ELSE jsonb_build_array(jsonb_build_object('id', 'leitura', 'text', 'Ler e aplicar o procedimento',
                                                            'hint', '')) END;
    IF item.kind = 'faq' THEN
        RAISE EXCEPTION 'Questions cannot be run' USING ERRCODE = '55000';
    END IF;
    IF cardinality(people) = 0 THEN
        people := ARRAY[actor.username];
    ELSIF NOT actor.team_lead AND people <> ARRAY[actor.username] THEN
        RAISE EXCEPTION 'Team lead required' USING ERRCODE = '42501';
    ELSIF cardinality(people) > 40 THEN
        RAISE EXCEPTION 'Too many people' USING ERRCODE = '54000';
    END IF;
    FOREACH assigner IN ARRAY people LOOP
        SELECT * INTO person FROM naap_auth.credential
        WHERE username = assigner AND tenant_id = actor.tenant_id AND enabled AND NOT general_admin
          AND temporary_admin_until IS NULL;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Person outside the group' USING ERRCODE = 'P0002';
        END IF;
        IF (SELECT count(*) FROM naap_auth.routine_run WHERE tenant_id = person.tenant_id
              AND account_id = person.account_id AND status = 'aberta') >= 200 THEN
            RAISE EXCEPTION 'Run limit reached' USING ERRCODE = '54000';
        END IF;
        INSERT INTO naap_auth.routine_run (routine_id, tenant_id, account_id, title, reference, due_on, items,
                                           assigned_by, assigned_by_account)
        VALUES (item.routine_id, person.tenant_id, person.account_id, item.title,
                btrim(coalesce(data->>'reference', '')), nullif(data->>'due_on', '')::date,
                naap_auth.routine_run_items(steps),
                CASE WHEN person.username <> actor.username THEN naap_auth.suggestion_actor_name(actor) END,
                CASE WHEN person.username <> actor.username THEN actor.account_id END)
        RETURNING * INTO run;
        IF person.username <> actor.username THEN
            PERFORM naap_auth.routine_notify(person.tenant_id, person.account_id, 'rotina:' || run.run_id,
                'Nova rotina atribuída: ' || run.title,
                concat_ws(' · ', nullif(run.reference, ''), 'por ' || run.assigned_by,
                          CASE WHEN run.due_on IS NOT NULL THEN 'prazo ' || to_char(run.due_on, 'DD/MM/YYYY') END));
        END IF;
        created := created || naap_auth.routine_run_json(run);
    END LOOP;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, actor.account_id,
            CASE WHEN people = ARRAY[actor.username] THEN 'routine.run_started' ELSE 'routine.assigned' END,
            'routine', item.routine_id::text, 'success');
    RETURN created;
END;
$function$;

-- Minhas execuções (abertas e as 50 últimas concluídas) e, para o líder, as do grupo nos últimos 120 dias.
CREATE FUNCTION naap_auth.routine_runs(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'mine', coalesce((SELECT jsonb_agg(naap_auth.routine_run_json(r) ORDER BY r.status, r.due_on NULLS LAST,
                                                                                  r.created_at DESC)
                          FROM (SELECT * FROM naap_auth.routine_run
                                WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id
                                  AND (status = 'aberta' OR completed_at > clock_timestamp() - interval '120 days')
                                ORDER BY status, created_at DESC LIMIT 250) AS r), '[]'::jsonb),
        'team', CASE WHEN actor.team_lead THEN coalesce((
            SELECT jsonb_agg(naap_auth.routine_run_json(r) ORDER BY r.status, r.due_on NULLS LAST, r.created_at DESC)
            FROM (SELECT * FROM naap_auth.routine_run
                  WHERE tenant_id = actor.tenant_id AND account_id <> actor.account_id
                    AND (status = 'aberta' OR completed_at > clock_timestamp() - interval '120 days')
                  ORDER BY status, created_at DESC LIMIT 500) AS r), '[]'::jsonb) END);
END;
$function$;

CREATE FUNCTION naap_auth.routine_run_owned(actor naap_auth.credential, target uuid)
    RETURNS naap_auth.routine_run LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    run naap_auth.routine_run;
BEGIN
    SELECT * INTO run FROM naap_auth.routine_run
    WHERE run_id = target AND tenant_id = actor.tenant_id AND account_id = actor.account_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Run not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN run;
END;
$function$;

-- Marca ou desmarca um passo (com observação). Com todos marcados, a execução fica concluída; desmarcar reabre.
CREATE FUNCTION naap_auth.routine_run_check(session_digest text, target uuid, step text, checked boolean, note text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    run naap_auth.routine_run := naap_auth.routine_run_owned(actor, target);
    updated jsonb;
    remaining bigint;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(run.items) AS i WHERE i->>'id' = step) THEN
        RAISE EXCEPTION 'Step not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT jsonb_agg(CASE WHEN i->>'id' = step THEN i || jsonb_build_object(
                         'done', checked, 'note', coalesce(btrim(note), i->>'note', ''),
                         'done_at', CASE WHEN checked THEN to_jsonb(clock_timestamp()) END,
                         'done_by', CASE WHEN checked THEN naap_auth.suggestion_actor_name(actor) END)
                     ELSE i END ORDER BY n)
    INTO updated FROM jsonb_array_elements(run.items) WITH ORDINALITY AS e(i, n);
    SELECT count(*) INTO remaining FROM jsonb_array_elements(updated) AS i WHERE NOT (i->>'done')::boolean;
    UPDATE naap_auth.routine_run SET items = updated, updated_at = clock_timestamp(),
        status = CASE WHEN remaining = 0 THEN 'concluida' ELSE 'aberta' END,
        completed_at = CASE WHEN remaining = 0 THEN coalesce(completed_at, clock_timestamp()) END
    WHERE run_id = target
    RETURNING * INTO run;
    RETURN naap_auth.routine_run_json(run);
END;
$function$;

-- Excluir: a própria pessoa (quando ela mesma iniciou) ou o líder do grupo.
CREATE FUNCTION naap_auth.routine_run_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    run naap_auth.routine_run;
BEGIN
    SELECT * INTO run FROM naap_auth.routine_run WHERE run_id = target AND tenant_id = actor.tenant_id FOR UPDATE;
    IF NOT FOUND OR NOT (actor.team_lead OR run.account_id = actor.account_id) THEN
        RAISE EXCEPTION 'Run not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT actor.team_lead AND run.assigned_by_account IS NOT NULL THEN
        RAISE EXCEPTION 'Assigned by the team lead' USING ERRCODE = '42501';
    END IF;
    DELETE FROM naap_auth.routine_run WHERE run_id = target;
    DELETE FROM naap_auth.alert WHERE topic = 'routines' AND dedupe_key = 'rotina:' || target;
END;
$function$;

-- Execuções abertas atribuídas por outra pessoa (para o número no menu).
CREATE FUNCTION naap_auth.routine_pending(session_digest text)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN (SELECT count(*) FROM naap_auth.routine_run
            WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id AND status = 'aberta'
              AND assigned_by_account IS NOT NULL);
END;
$function$;

-- ---------- Perguntas à IA ----------

-- Contexto da pergunta: tudo o que a pessoa vê na biblioteca. Até 40 perguntas por conta em 24 h.
CREATE FUNCTION naap_auth.routine_question_context(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    IF (SELECT count(*) FROM naap_auth.routine_question
        WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id
          AND created_at > clock_timestamp() - interval '24 hours') >= 40 THEN
        RAISE EXCEPTION 'Daily limit reached' USING ERRCODE = '54000';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', r.routine_id, 'kind', r.kind, 'title', r.title, 'summary', r.summary, 'body', r.body,
                'reference', r.reference, 'steps', (SELECT coalesce(jsonb_agg(s->>'text'), '[]')
                                                    FROM jsonb_array_elements(r.items) AS s),
                'scope', r.scope) ORDER BY r.kind DESC, r.updated_at DESC)
            FROM naap_auth.routine AS r WHERE naap_auth.routine_visible(actor, r)), '[]'::jsonb);
END;
$function$;

CREATE FUNCTION naap_auth.routine_question_save(session_digest text, p_question text, p_answer jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
    saved naap_auth.routine_question;
BEGIN
    INSERT INTO naap_auth.routine_question (tenant_id, account_id, question, answer)
    VALUES (actor.tenant_id, actor.account_id, btrim(p_question), p_answer)
    RETURNING * INTO saved;
    RETURN jsonb_build_object('id', saved.question_id, 'question', saved.question, 'answer', saved.answer,
                              'created_at', saved.created_at);
END;
$function$;

-- Minhas 30 últimas perguntas e, para o líder, as 60 últimas do grupo (para virar dúvida frequente).
CREATE FUNCTION naap_auth.routine_questions(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_member(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'mine', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.question_id, 'question', q.question,
                                                              'answer', q.answer, 'created_at', q.created_at)
                                           ORDER BY q.created_at DESC)
                          FROM (SELECT * FROM naap_auth.routine_question
                                WHERE tenant_id = actor.tenant_id AND account_id = actor.account_id
                                ORDER BY created_at DESC LIMIT 30) AS q), '[]'::jsonb),
        'team', CASE WHEN actor.team_lead THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', q.question_id, 'question', q.question, 'answer', q.answer,
                                                'created_at', q.created_at,
                                                'author', split_part(a.display_name, '·', 1)) ORDER BY q.created_at DESC)
            FROM (SELECT * FROM naap_auth.routine_question WHERE tenant_id = actor.tenant_id
                  ORDER BY created_at DESC LIMIT 60) AS q
            JOIN naap_portfolio.account AS a USING (tenant_id, account_id)), '[]'::jsonb) END);
END;
$function$;

-- ---------- Gestão: procedimentos padrão ----------

CREATE FUNCTION naap_auth.general_admin_routines(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    nobody naap_auth.credential;
BEGIN
    RETURN coalesce((SELECT jsonb_agg(naap_auth.routine_json(r, nobody, true) || jsonb_build_object(
                                          'proposed_at', r.proposed_at, 'reviewed_at', r.reviewed_at)
                                      ORDER BY r.proposal = 'pendente' DESC, r.proposed_at, lower(r.title))
                     FROM naap_auth.routine AS r
                     WHERE r.archived_at IS NULL AND (r.scope = 'padrao' OR r.proposal = 'pendente')
                       AND (r.tenant_id IS NULL OR naap_auth.operational_group(r.tenant_id, actor.tenant_id))),
                    '[]'::jsonb);
END;
$function$;

-- decision: aprovar (vira padrão), recusar (volta ao grupo com recado) ou retirar (padrão volta ao grupo de origem;
-- os modelos do sistema são arquivados).
CREATE FUNCTION naap_auth.general_admin_routine_review(session_digest text, target uuid, decision text, note text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    nobody naap_auth.credential;
    item naap_auth.routine;
    message text := btrim(coalesce(note, ''));
BEGIN
    SELECT * INTO item FROM naap_auth.routine WHERE routine_id = target AND archived_at IS NULL FOR UPDATE;
    IF NOT FOUND OR (item.tenant_id IS NOT NULL AND NOT naap_auth.operational_group(item.tenant_id, actor.tenant_id)) THEN
        RAISE EXCEPTION 'Routine not found' USING ERRCODE = 'P0002';
    END IF;
    IF decision IN ('aprovar', 'recusar') AND item.proposal <> 'pendente' THEN
        RAISE EXCEPTION 'Nothing to review' USING ERRCODE = '55000';
    ELSIF decision = 'retirar' AND item.scope <> 'padrao' THEN
        RAISE EXCEPTION 'Not a standard' USING ERRCODE = '55000';
    ELSIF decision NOT IN ('aprovar', 'recusar', 'retirar') THEN
        RAISE EXCEPTION 'Unknown decision' USING ERRCODE = '22023';
    END IF;
    UPDATE naap_auth.routine SET
        scope = CASE decision WHEN 'aprovar' THEN 'padrao' WHEN 'retirar' THEN 'grupo' ELSE scope END,
        proposal = CASE WHEN decision = 'recusar' THEN 'recusada' ELSE 'nenhuma' END,
        review_note = left(message, 1000), reviewed_at = clock_timestamp(),
        archived_at = CASE WHEN decision = 'retirar' AND tenant_id IS NULL THEN clock_timestamp() END
    WHERE routine_id = target
    RETURNING * INTO item;
    IF item.account_id IS NOT NULL THEN
        PERFORM naap_auth.routine_notify(item.tenant_id, item.account_id,
            'rotina-padrao:' || target || ':' || extract(epoch FROM item.reviewed_at),
            CASE decision WHEN 'aprovar' THEN 'Aprovado como procedimento padrão: '
                          WHEN 'recusar' THEN 'Proposta de padrão não aprovada: '
                          ELSE 'Retirado dos procedimentos padrão: ' END || item.title,
            nullif(message, ''));
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (coalesce(item.tenant_id, actor.tenant_id), 'general-admin:' || actor.account_id,
            'routine.' || decision, 'routine', target::text, 'success');
    RETURN naap_auth.routine_json(item, nobody, true);
END;
$function$;

-- ---------- Modelos iniciais (alcance padrão, editáveis só pela retirada/arquivamento na Gestão) ----------

INSERT INTO naap_auth.routine (kind, category, title, summary, reference, items, author_name, scope) VALUES
('checklist', 'fechamento_mensal', 'Fechamento contábil mensal',
 'Roteiro básico para encerrar o mês de uma entidade. Duplique e ajuste ao calendário do TCE do estado.',
 'Lei 4.320/1964; LC 101/2000 (LRF); MCASP; Portaria STN da Matriz de Saldos Contábeis',
 '[{"id":"m01","text":"Conciliar todas as contas bancárias com os extratos do último dia do mês","hint":"Inclui contas de aplicação e vinculadas (FUNDEB, saúde, convênios)."},
   {"id":"m02","text":"Conferir a receita arrecadada com os extratos e os repasses (FPM, ICMS, FUNDEB, SUS)","hint":""},
   {"id":"m03","text":"Conferir empenhos, liquidações e pagamentos do mês e baixar pendências de liquidação","hint":"Lei 4.320, arts. 58 a 64."},
   {"id":"m04","text":"Contabilizar a folha e os encargos (INSS/RPPS, PASEP, IRRF, FGTS) e conferir as retenções","hint":""},
   {"id":"m05","text":"Registrar depreciação, amortização e demais lançamentos patrimoniais do mês","hint":"Regime de competência na contabilidade patrimonial (MCASP)."},
   {"id":"m06","text":"Conferir saldos das contas de controle (disponibilidade por fonte/destinação de recursos)","hint":""},
   {"id":"m07","text":"Gerar e validar a Matriz de Saldos Contábeis (MSC) e enviar ao Siconfi","hint":"Conferir o prazo vigente na portaria da STN."},
   {"id":"m08","text":"Enviar a remessa mensal ao sistema do TCE do estado, quando houver","hint":"Prazo e layout conforme o TCE."},
   {"id":"m09","text":"Arquivar extratos, conciliações e relatórios do mês na pasta do cliente","hint":""}]', 'NAAP (modelo inicial)', 'padrao'),
('checklist', 'fechamento_anual', 'Encerramento do exercício',
 'Principais etapas de 31/12 até a prestação de contas anual.',
 'Lei 4.320/1964, arts. 35, 36, 101 a 105; LC 101/2000, arts. 42, 51 e 55; MCASP; NBC TSP',
 '[{"id":"a01","text":"Fazer o inventário de bens móveis, imóveis e almoxarifado e conciliar com a contabilidade","hint":"Lei 4.320, arts. 94 a 96."},
   {"id":"a02","text":"Conciliar todas as contas bancárias em 31/12","hint":""},
   {"id":"a03","text":"Anular empenhos sem condição de liquidação e inscrever os restos a pagar processados e não processados","hint":"Lei 4.320, art. 36."},
   {"id":"a04","text":"Conferir a disponibilidade de caixa por fonte para os restos a pagar (fim de mandato: LRF, art. 42)","hint":""},
   {"id":"a05","text":"Registrar provisões, depreciação, ajustes de dívida ativa e passivos do exercício","hint":"NBC TSP e MCASP Parte II."},
   {"id":"a06","text":"Executar o encerramento das contas orçamentárias e de controle no sistema","hint":""},
   {"id":"a07","text":"Gerar e conferir os anexos 12 (BO), 13 (BF), 14 (BP), 15 (DVP) e 18 (DFC)","hint":"Use a Análise de balanços para cruzar os quadros."},
   {"id":"a08","text":"Redigir as notas explicativas","hint":""},
   {"id":"a09","text":"Enviar a DCA ao Siconfi (municípios até 30 de abril)","hint":"LRF, art. 51, § 1º."},
   {"id":"a10","text":"Montar e enviar a prestação de contas anual ao TCE no prazo do estado","hint":""}]', 'NAAP (modelo inicial)', 'padrao'),
('checklist', 'conferencia', 'Conferência do RREO e do RGF',
 'Antes de publicar e homologar os relatórios fiscais no Siconfi.',
 'CF, art. 165, § 3º; LC 101/2000, arts. 52 a 55 e 63; Manual de Demonstrativos Fiscais (STN)',
 '[{"id":"r01","text":"RREO: publicar até 30 dias após o fim do bimestre","hint":"LRF, art. 52."},
   {"id":"r02","text":"RGF: publicar até 30 dias após o fim do quadrimestre (ou semestre, para quem optou pelo art. 63)","hint":"LRF, art. 55, § 2º."},
   {"id":"r03","text":"Conferir a receita corrente líquida com a soma dos últimos 12 meses","hint":""},
   {"id":"r04","text":"Conferir despesa com pessoal e os limites (alerta, prudencial e máximo)","hint":"LRF, arts. 19, 20, 22 e 59."},
   {"id":"r05","text":"Conferir aplicação mínima em saúde e educação (MDE e FUNDEB)","hint":""},
   {"id":"r06","text":"Cruzar os valores com o balancete e a MSC do período","hint":""},
   {"id":"r07","text":"Homologar no Siconfi e guardar o comprovante","hint":""}]', 'NAAP (modelo inicial)', 'padrao');

INSERT INTO naap_auth.routine (kind, category, title, reference, body, author_name, scope) VALUES
('faq', 'outro', 'Qual a diferença entre empenho, liquidação e pagamento?', 'Lei 4.320/1964, arts. 58 a 64',
    'Empenho é o ato da autoridade que cria para o Estado a obrigação de pagamento, pendente ou não de condição '
    || '(art. 58), e nenhuma despesa pode ser realizada sem prévio empenho (art. 60). Liquidação é a verificação '
    || 'do direito adquirido pelo credor, com base nos títulos e documentos que comprovam o crédito, como contrato, '
    || 'nota de empenho e comprovante da entrega ou do serviço (art. 63). O pagamento só é feito depois da '
    || 'regular liquidação (art. 62), por ordem de pagamento da autoridade competente (art. 64).',
 'NAAP (modelo inicial)', 'padrao'),
('faq', 'fechamento_anual', 'O que são restos a pagar processados e não processados?', 'Lei 4.320/1964, art. 36; MCASP',
    'São as despesas empenhadas e não pagas até 31 de dezembro (art. 36). Processados são os já liquidados: a '
    || 'obrigação foi cumprida pelo credor e falta só o pagamento. Não processados são os empenhados que ainda '
    || 'não passaram pela liquidação. A inscrição exige disponibilidade de caixa por fonte, e nos dois últimos '
    || 'quadrimestres do mandato vale a vedação do art. 42 da LRF.',
 'NAAP (modelo inicial)', 'padrao'),
('faq', 'outro', 'Receita e despesa orçamentárias seguem qual regime?', 'Lei 4.320/1964, art. 35; MCASP; NBC TSP Estrutura Conceitual',
    'Pelo art. 35 da Lei 4.320, pertencem ao exercício as receitas nele arrecadadas e as despesas nele legalmente '
    || 'empenhadas. Esse é o enfoque orçamentário. Na contabilidade patrimonial, o MCASP e as NBC TSP exigem o '
    || 'reconhecimento de receitas e despesas pelo regime de competência, independentemente da execução '
    || 'orçamentária.',
 'NAAP (modelo inicial)', 'padrao'),
('faq', 'conferencia', 'Quais os prazos do RREO e do RGF?', 'CF, art. 165, § 3º; LC 101/2000, arts. 52, 55 e 63',
    'O RREO é publicado até 30 dias após o encerramento de cada bimestre (CF, art. 165, § 3º, e LRF, art. 52). O '
    || 'RGF é publicado até 30 dias após o fim de cada quadrimestre (LRF, art. 55, § 2º). Municípios com menos de '
    || '50 mil habitantes podem optar por divulgar o RGF e alguns demonstrativos do RREO semestralmente (LRF, art. '
    || '63). Confira também o calendário do Siconfi e do TCE do estado.',
 'NAAP (modelo inicial)', 'padrao'),
('faq', 'licitacoes', 'Onde estão os limites de dispensa por valor na Lei 14.133?', 'Lei 14.133/2021, art. 75, I e II, e art. 182',
    'No art. 75: inciso I para obras e serviços de engenharia e manutenção de veículos, inciso II para outros '
    || 'serviços e compras. Os valores são atualizados todo ano por decreto (art. 182), por isso use a ferramenta '
    || '"Limites de dispensa" do Monitor ou o decreto vigente, e não um valor decorado.',
 'NAAP (modelo inicial)', 'padrao');

DO $grants$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'routine_visible(naap_auth.credential, naap_auth.routine)',
        'routine_editable(naap_auth.credential, naap_auth.routine)',
        'routine_json(naap_auth.routine, naap_auth.credential, boolean)', 'routine_run_json(naap_auth.routine_run)',
        'routine_notify(uuid, uuid, text, text, text)', 'routine_run_items(jsonb)', 'routine_library(text)',
        'routine_get(text, uuid)', 'routine_save(text, uuid, jsonb)', 'routine_archive(text, uuid)',
        'routine_propose(text, uuid, boolean)', 'routine_run_start(text, jsonb)', 'routine_runs(text)',
        'routine_run_owned(naap_auth.credential, uuid)', 'routine_run_check(text, uuid, text, boolean, text)',
        'routine_run_delete(text, uuid)', 'routine_pending(text)', 'routine_question_context(text)',
        'routine_question_save(text, text, jsonb)', 'routine_questions(text)', 'general_admin_routines(text)',
        'general_admin_routine_review(text, uuid, text, text)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION naap_auth.%s FROM PUBLIC', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY[
        'routine_library(text)', 'routine_get(text, uuid)', 'routine_save(text, uuid, jsonb)',
        'routine_archive(text, uuid)', 'routine_propose(text, uuid, boolean)', 'routine_run_start(text, jsonb)',
        'routine_runs(text)', 'routine_run_check(text, uuid, text, boolean, text)', 'routine_run_delete(text, uuid)',
        'routine_pending(text)', 'routine_question_context(text)', 'routine_question_save(text, text, jsonb)',
        'routine_questions(text)']
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_portfolio_api', signature);
    END LOOP;
    FOREACH signature IN ARRAY ARRAY['general_admin_routines(text)', 'general_admin_routine_review(text, uuid, text, text)']
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION naap_auth.%s TO naap_general_admin_api', signature);
    END LOOP;
END;
$grants$;
