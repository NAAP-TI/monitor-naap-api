-- Migração 0046: editar grupos, mover colaboradores entre grupos e transferir carteiras.
-- Renomear e excluir grupo (só vazio), levar uma pessoa para outro grupo e passar a carteira de uma pessoa
-- para outra do mesmo grupo (demissão, troca de grupo). Os dados são de cada perfil: quem assume uma
-- carteira recebe só as atribuições de clientes, nunca as análises, notas, anotações, sugestões ou tarefas
-- de quem saiu. Quem muda de grupo leva os próprios dados; os clientes desses documentos entram arquivados
-- no grupo de destino (sem carteira e sem monitor PNCP), só para manter o vínculo dos documentos. A liderança
-- de cada grupo continua vendo a carteira completa do próprio grupo, como antes.

-- Nome de grupo de trabalho único (sem diferenciar maiúsculas e espaços), entre os grupos da Gestão.
CREATE FUNCTION naap_auth.group_name_taken(candidate text, except_tenant uuid, admin_tenant uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT EXISTS (SELECT 1 FROM naap_portfolio.tenant AS t
                   WHERE lower(regexp_replace(btrim(t.name), '\s+', ' ', 'g'))
                         = lower(regexp_replace(btrim(candidate), '\s+', ' ', 'g'))
                     AND t.tenant_id IS DISTINCT FROM except_tenant AND NOT t.directorate
                     AND naap_auth.operational_group(t.tenant_id, admin_tenant));
$function$;

-- Usada pela API antes de criar um grupo.
CREATE FUNCTION naap_auth.general_admin_group_name_taken(session_digest text, candidate text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN naap_auth.group_name_taken(candidate, NULL, actor.tenant_id);
END;
$function$;

-- Grupo de trabalho no escopo do administrador (a Diretoria não entra aqui).
CREATE FUNCTION naap_auth.require_work_group(actor naap_auth.credential, target_tenant uuid)
    RETURNS naap_portfolio.tenant LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    item naap_portfolio.tenant;
BEGIN
    IF target_tenant IS NULL OR NOT naap_auth.operational_group(target_tenant, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group outside scope' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO item FROM naap_portfolio.tenant WHERE tenant_id = target_tenant FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Group not found' USING ERRCODE = 'P0002';
    END IF;
    IF item.directorate THEN
        RAISE EXCEPTION 'The directorate is not a work group' USING ERRCODE = '55000';
    END IF;
    RETURN item;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_rename_group(session_digest text, target_tenant uuid, new_name text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    item naap_portfolio.tenant := naap_auth.require_work_group(actor, target_tenant);
    cleaned text := regexp_replace(btrim(coalesce(new_name, '')), '\s+', ' ', 'g');
BEGIN
    IF cleaned = '' OR char_length(cleaned) > 100 THEN
        RAISE EXCEPTION 'Invalid group name' USING ERRCODE = '22023';
    END IF;
    IF cleaned = item.name THEN
        RETURN;
    END IF;
    IF naap_auth.group_name_taken(cleaned, item.tenant_id, actor.tenant_id) THEN
        RAISE EXCEPTION 'Group name taken' USING ERRCODE = '23505';
    END IF;
    UPDATE naap_portfolio.tenant SET name = cleaned WHERE tenant_id = item.tenant_id;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (item.tenant_id, 'general-admin:' || actor.account_id, 'group.renamed', 'tenant', item.tenant_id::text, 'success');
END;
$function$;

-- Exclui um grupo vazio: sem contas (ativas ou desativadas), sem clientes (nem arquivados) e sem documentos
-- pessoais. Comunicados, rotinas e modelos do grupo e o histórico de quem já saiu vão junto.
CREATE FUNCTION naap_auth.general_admin_delete_group(session_digest text, target_tenant uuid, typed_name text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    item naap_portfolio.tenant := naap_auth.require_work_group(actor, target_tenant);
BEGIN
    IF lower(btrim(coalesce(typed_name, ''))) <> lower(btrim(item.name)) THEN
        RAISE EXCEPTION 'Typed name does not match' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM naap_auth.credential WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_portfolio.municipality WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_auth.note_document WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_auth.suggestion WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_auth.routine_run WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_auth.routine_question WHERE tenant_id = item.tenant_id)
       OR EXISTS (SELECT 1 FROM naap_auth.ai_usage WHERE tenant_id = item.tenant_id) THEN
        RAISE EXCEPTION 'Group not empty' USING ERRCODE = '55000';
    END IF;
    DELETE FROM naap_auth.notice WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_auth.routine WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_auth.note_template WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_auth.ai_quota WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_portfolio.audit_event WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_portfolio.account WHERE tenant_id = item.tenant_id;
    DELETE FROM naap_portfolio.tenant WHERE tenant_id = item.tenant_id;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (actor.tenant_id, 'general-admin:' || actor.account_id, 'group.deleted', 'tenant', item.name, 'success');
END;
$function$;

-- Passa as atribuições ativas de uma pessoa para outra do mesmo grupo (todas ou as escolhidas). Quem entrega
-- pode estar desativado (demissão); quem recebe precisa estar ativo. Só a atribuição muda de dono.
CREATE FUNCTION naap_auth.transfer_portfolio(actor naap_auth.credential, target_tenant uuid, from_user text,
                                             to_user text, chosen uuid[])
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    giver naap_auth.credential;
    taker naap_auth.credential;
    moved integer := 0;
    item naap_portfolio.assignment;
BEGIN
    SELECT * INTO giver FROM naap_auth.credential
    WHERE tenant_id = target_tenant AND username = from_user AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found in group' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO taker FROM naap_auth.credential
    WHERE tenant_id = target_tenant AND username = to_user AND enabled AND NOT general_admin
      AND temporary_admin_until IS NULL AND username <> giver.username
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Choose an active colleague in the same group' USING ERRCODE = '55000';
    END IF;
    FOR item IN SELECT * FROM naap_portfolio.assignment
                WHERE tenant_id = target_tenant AND account_id = giver.account_id AND revoked_at IS NULL
                  AND (chosen IS NULL OR assignment_id = ANY (chosen))
                ORDER BY assigned_at FOR UPDATE LOOP
        UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
        WHERE tenant_id = item.tenant_id AND assignment_id = item.assignment_id;
        INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
        SELECT target_tenant, taker.account_id, item.municipality_code, item.cnpj
        WHERE NOT EXISTS (SELECT 1 FROM naap_portfolio.assignment AS s
                          WHERE s.tenant_id = target_tenant AND s.account_id = taker.account_id
                            AND s.municipality_code = item.municipality_code
                            AND s.cnpj IS NOT DISTINCT FROM item.cnpj AND s.revoked_at IS NULL);
        moved := moved + 1;
    END LOOP;
    IF moved = 0 THEN
        RAISE EXCEPTION 'Nothing to transfer' USING ERRCODE = '55000';
    END IF;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (target_tenant, 'general-admin:' || actor.account_id, 'portfolio.transferred', 'account',
            giver.account_id::text || '>' || taker.account_id::text, 'success');
    RETURN moved;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_transfer_portfolio(session_digest text, target_tenant uuid, from_user text,
                                                          to_user text, chosen uuid[])
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    PERFORM naap_auth.require_work_group(actor, target_tenant);
    RETURN naap_auth.transfer_portfolio(actor, target_tenant, from_user, to_user, chosen);
END;
$function$;

-- Leva os dados pessoais da conta para o novo grupo. Os clientes citados nos documentos entram no destino
-- arquivados (se ainda não existem lá), para os documentos continuarem ligados ao cadastro.
CREATE FUNCTION naap_auth.carry_personal_data(subject naap_auth.credential, destination uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    source uuid := subject.tenant_id;
    new_cities text[];
    new_entities text[];
BEGIN
    INSERT INTO naap_portfolio.account (tenant_id, account_id, display_name)
    SELECT destination, a.account_id, a.display_name FROM naap_portfolio.account AS a
    WHERE a.tenant_id = source AND a.account_id = subject.account_id
    ON CONFLICT (tenant_id, account_id) DO UPDATE SET display_name = EXCLUDED.display_name;
    WITH used AS (
        SELECT municipality_code FROM naap_auth.balance_analysis WHERE tenant_id = source AND account_id = subject.account_id
        UNION SELECT municipality_code FROM naap_auth.note_document
              WHERE tenant_id = source AND account_id = subject.account_id AND municipality_code IS NOT NULL
        UNION SELECT municipality_code FROM naap_auth.portfolio_note WHERE tenant_id = source AND account_id = subject.account_id
    ), added AS (
        INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name)
        SELECT destination, m.ibge_code, m.name FROM naap_portfolio.municipality AS m JOIN used ON used.municipality_code = m.ibge_code
        WHERE m.tenant_id = source
          AND NOT EXISTS (SELECT 1 FROM naap_portfolio.municipality AS d WHERE d.tenant_id = destination AND d.ibge_code = m.ibge_code)
        RETURNING ibge_code
    )
    SELECT coalesce(array_agg(ibge_code), '{}') INTO new_cities FROM added;

    WITH used AS (
        SELECT cnpj FROM naap_auth.balance_analysis WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL
        UNION SELECT cnpj FROM naap_auth.note_document
              WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL AND municipality_code IS NOT NULL
        UNION SELECT cnpj FROM naap_auth.portfolio_note WHERE tenant_id = source AND account_id = subject.account_id AND cnpj IS NOT NULL
    ), added AS (
        INSERT INTO naap_portfolio.organization (tenant_id, cnpj, municipality_code, name, monitoring_enabled)
        SELECT destination, o.cnpj, o.municipality_code, o.name, false
        FROM naap_portfolio.organization AS o JOIN used ON used.cnpj = o.cnpj
        WHERE o.tenant_id = source
          AND NOT EXISTS (SELECT 1 FROM naap_portfolio.organization AS d WHERE d.tenant_id = destination AND d.cnpj = o.cnpj)
        RETURNING cnpj
    )
    SELECT coalesce(array_agg(cnpj), '{}') INTO new_entities FROM added;

    UPDATE naap_portfolio.organization SET archived_at = clock_timestamp()
    WHERE tenant_id = destination AND cnpj = ANY (new_entities);
    UPDATE naap_portfolio.municipality SET archived_at = clock_timestamp()
    WHERE tenant_id = destination AND ibge_code = ANY (new_cities);

    UPDATE naap_auth.balance_analysis SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.note_document SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.portfolio_note SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.suggestion SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.routine_run SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.routine_question SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    UPDATE naap_auth.ai_usage SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
    DELETE FROM naap_auth.ai_quota AS q WHERE q.tenant_id = destination AND q.account_id = subject.account_id
        AND EXISTS (SELECT 1 FROM naap_auth.ai_quota AS s WHERE s.tenant_id = source AND s.account_id = subject.account_id);
    UPDATE naap_auth.ai_quota SET tenant_id = destination WHERE tenant_id = source AND account_id = subject.account_id;
END;
$function$;

-- Muda a pessoa de grupo. A carteira fica no grupo de origem: passa para quem foi escolhido ou fica sem
-- responsável. No destino a pessoa entra como contador ou líder, conforme a escolha.
CREATE FUNCTION naap_auth.general_admin_move_member(session_digest text, source uuid, target_user text,
                                                   destination uuid, successor text, as_lead boolean)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    subject naap_auth.credential;
BEGIN
    IF source = destination THEN
        RAISE EXCEPTION 'Same group' USING ERRCODE = '55000';
    END IF;
    PERFORM naap_auth.require_work_group(actor, source);
    PERFORM naap_auth.require_work_group(actor, destination);
    SELECT * INTO subject FROM naap_auth.credential
    WHERE tenant_id = source AND username = target_user AND NOT general_admin AND temporary_admin_until IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found in group' USING ERRCODE = 'P0002';
    END IF;
    IF successor IS NOT NULL AND EXISTS (
        SELECT 1 FROM naap_portfolio.assignment
        WHERE tenant_id = source AND account_id = subject.account_id AND revoked_at IS NULL) THEN
        PERFORM naap_auth.transfer_portfolio(actor, source, subject.username, successor, NULL);
    END IF;
    PERFORM naap_auth.carry_personal_data(subject, destination);
    PERFORM naap_auth.move_account(subject.username, destination, 'general-admin:' || actor.account_id);
    UPDATE naap_auth.credential SET team_lead = coalesce(as_lead, false) WHERE username = subject.username;
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_service, action, resource_type, resource_key, outcome)
    VALUES (source, 'general-admin:' || actor.account_id, 'account.moved_out', 'account', subject.account_id::text, 'success');
END;
$function$;

-- Mapa de grupos: indica se o grupo pode ser excluído (vazio) e quantas contas desativadas ainda guarda.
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
            'disabled', (SELECT count(*) FROM naap_auth.credential AS c
                         WHERE c.tenant_id = t.tenant_id AND NOT c.enabled AND NOT c.general_admin
                           AND c.temporary_admin_until IS NULL),
            'deletable', NOT t.directorate
                AND NOT EXISTS (SELECT 1 FROM naap_auth.credential WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_portfolio.municipality WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_auth.note_document WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_auth.suggestion WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_auth.routine_run WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_auth.routine_question WHERE tenant_id = t.tenant_id)
                AND NOT EXISTS (SELECT 1 FROM naap_auth.ai_usage WHERE tenant_id = t.tenant_id),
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

REVOKE ALL ON FUNCTION naap_auth.group_name_taken(text, uuid, uuid),
    naap_auth.general_admin_group_name_taken(text, text),
    naap_auth.require_work_group(naap_auth.credential, uuid),
    naap_auth.general_admin_rename_group(text, uuid, text),
    naap_auth.general_admin_delete_group(text, uuid, text),
    naap_auth.transfer_portfolio(naap_auth.credential, uuid, text, text, uuid[]),
    naap_auth.general_admin_transfer_portfolio(text, uuid, text, text, uuid[]),
    naap_auth.carry_personal_data(naap_auth.credential, uuid),
    naap_auth.general_admin_move_member(text, uuid, text, uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION naap_auth.general_admin_group_name_taken(text, text),
    naap_auth.general_admin_rename_group(text, uuid, text),
    naap_auth.general_admin_delete_group(text, uuid, text),
    naap_auth.general_admin_transfer_portfolio(text, uuid, text, text, uuid[]),
    naap_auth.general_admin_move_member(text, uuid, text, uuid, text, boolean) TO naap_general_admin_api;

