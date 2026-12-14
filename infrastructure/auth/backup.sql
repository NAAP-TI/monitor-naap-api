-- Migração 0018: cópias de segurança e restauração pela Gestão.
-- A cópia é um retrato lógico (JSON) de todas as tabelas de naap_portfolio e naap_auth, menos sessões,
-- fila de entrega e as próprias cópias. Serve para recuperar incidentes e para migrar de servidor:
-- baixe o arquivo, suba a mesma versão do sistema no destino e envie o arquivo em Gestão > Cópias de segurança.
-- A lista de tabelas é lida do catálogo, então tabelas criadas por migrações futuras entram sozinhas.

CREATE TABLE naap_auth.backup (
    backup_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind text NOT NULL CHECK (kind IN ('manual', 'scheduled', 'safety', 'uploaded')),
    -- Sem chave estrangeira: a restauração recria as credenciais e o histórico precisa sobreviver.
    created_by text,
    note text CHECK (char_length(note) <= 200),
    schema_version integer NOT NULL,
    source_created_at timestamptz NOT NULL,
    summary jsonb NOT NULL,
    size_bytes bigint NOT NULL,
    payload jsonb NOT NULL,
    restored_at timestamptz,
    restored_by text
);
CREATE INDEX backup_recent ON naap_auth.backup (kind, created_at DESC);

CREATE TABLE naap_auth.backup_setting (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled boolean NOT NULL DEFAULT true,
    run_hour integer NOT NULL DEFAULT 2 CHECK (run_hour BETWEEN 0 AND 23),
    keep_scheduled integer NOT NULL DEFAULT 14 CHECK (keep_scheduled BETWEEN 1 AND 90),
    updated_by text,
    updated_at timestamptz
);
INSERT INTO naap_auth.backup_setting DEFAULT VALUES;

-- Tabelas copiadas, em ordem de dependência (pais antes dos filhos).
CREATE FUNCTION naap_auth.backup_tables()
    RETURNS regclass[] LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE
    pending regclass[];
    ordered regclass[] := '{}';
    ready regclass[];
BEGIN
    SELECT array_agg(c.oid::regclass ORDER BY c.oid::regclass::text) INTO pending
    FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('naap_portfolio', 'naap_auth') AND c.relkind = 'r'
      AND format('%I.%I', n.nspname, c.relname) <> ALL (ARRAY[
          'naap_portfolio.schema_migration', 'naap_auth.session', 'naap_auth.general_session',
          'naap_auth.alert_delivery', 'naap_auth.backup', 'naap_auth.backup_setting']);
    WHILE cardinality(pending) > 0 LOOP
        SELECT array_agg(t ORDER BY t::text) INTO ready
        FROM unnest(pending) AS t
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_constraint AS k
            WHERE k.contype = 'f' AND k.conrelid = t AND k.confrelid <> t AND k.confrelid = ANY (pending)
        );
        IF ready IS NULL THEN
            RAISE EXCEPTION 'Circular dependency between backup tables';
        END IF;
        ordered := ordered || ready;
        pending := ARRAY(SELECT t FROM unnest(pending) AS t WHERE t <> ALL (ready));
    END LOOP;
    RETURN ordered;
END;
$function$;

CREATE FUNCTION naap_auth.backup_schema_version()
    RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
    SELECT max(version) FROM naap_portfolio.schema_migration;
$function$;

-- STABLE: todas as consultas usam o mesmo snapshot, então a cópia é consistente.
CREATE FUNCTION naap_auth.backup_snapshot()
    RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE
    t regclass;
    table_rows jsonb;
    tables jsonb := '{}';
BEGIN
    FOREACH t IN ARRAY naap_auth.backup_tables() LOOP
        EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r)), ''[]'') FROM %s AS r', t) INTO table_rows;
        tables := tables || jsonb_build_object(t::text, table_rows);
    END LOOP;
    RETURN jsonb_build_object(
        'format', 'naap-monitor-backup', 'format_version', 1,
        'schema_version', naap_auth.backup_schema_version(),
        'created_at', clock_timestamp(), 'tables', tables);
END;
$function$;

CREATE FUNCTION naap_auth.backup_summary(payload jsonb)
    RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
    WITH t AS (SELECT payload -> 'tables' AS tables),
    staff AS (
        SELECT c ->> 'tenant_id' AS tenant_id,
               coalesce((c ->> 'general_admin')::boolean, false) OR c ->> 'temporary_admin_until' IS NOT NULL AS admin
        FROM t, jsonb_array_elements(coalesce(t.tables -> 'naap_auth.credential', '[]')) AS c
    )
    SELECT jsonb_build_object(
        'people', (SELECT count(*) FROM staff WHERE NOT admin),
        'administrators', (SELECT count(*) FROM staff WHERE admin),
        'groups', (
            SELECT count(*) FROM t, jsonb_array_elements(coalesce(t.tables -> 'naap_portfolio.tenant', '[]')) AS g
            WHERE NOT EXISTS (SELECT 1 FROM staff WHERE staff.tenant_id = g ->> 'tenant_id' AND staff.admin)
              AND NOT EXISTS (
                  SELECT 1 FROM jsonb_array_elements(coalesce(t.tables -> 'naap_auth.demo_group', '[]')) AS d
                  WHERE d ->> 'tenant_id' = g ->> 'tenant_id')),
        'municipalities', jsonb_array_length(coalesce(tables -> 'naap_portfolio.municipality', '[]')),
        'entities', jsonb_array_length(coalesce(tables -> 'naap_portfolio.organization', '[]')),
        'assignments', jsonb_array_length(coalesce(tables -> 'naap_portfolio.assignment', '[]')),
        'notices', jsonb_array_length(coalesce(tables -> 'naap_auth.notice', '[]')),
        'notes', jsonb_array_length(coalesce(tables -> 'naap_auth.portfolio_note', '[]')),
        'requests', jsonb_array_length(coalesce(tables -> 'naap_auth.access_request', '[]')),
        'tables', coalesce((SELECT jsonb_object_agg(key, jsonb_array_length(value)) FROM jsonb_each(tables)), '{}'))
    FROM t;
$function$;

CREATE FUNCTION naap_auth.backup_store(backup_kind text, author text, backup_note text, payload jsonb)
    RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog
AS $function$
DECLARE
    new_backup uuid;
    keep integer;
BEGIN
    INSERT INTO naap_auth.backup (kind, created_by, note, schema_version, source_created_at, summary, size_bytes, payload)
    VALUES (backup_kind, author, nullif(btrim(backup_note), ''), (payload ->> 'schema_version')::integer,
            coalesce((payload ->> 'created_at')::timestamptz, clock_timestamp()),
            naap_auth.backup_summary(payload), octet_length(payload::text), payload)
    RETURNING backup_id INTO new_backup;
    -- Retenção: cópias automáticas e de segurança giram; manuais e enviadas ficam até alguém apagar.
    SELECT keep_scheduled INTO keep FROM naap_auth.backup_setting;
    DELETE FROM naap_auth.backup WHERE backup_id IN (
        SELECT backup_id FROM naap_auth.backup WHERE kind = 'scheduled'
        ORDER BY created_at DESC OFFSET keep);
    DELETE FROM naap_auth.backup WHERE backup_id IN (
        SELECT backup_id FROM naap_auth.backup WHERE kind = 'safety'
        ORDER BY created_at DESC OFFSET 5);
    RETURN new_backup;
END;
$function$;

CREATE FUNCTION naap_auth.backup_audit(actor naap_auth.credential, audit_action text, resource text)
    RETURNS void LANGUAGE sql SET search_path = pg_catalog
AS $function$
    INSERT INTO naap_portfolio.audit_event (tenant_id, actor_account_id, action, resource_type, resource_key, outcome)
    SELECT actor.tenant_id, actor.account_id, audit_action, 'backup', resource, 'success'
    WHERE EXISTS (SELECT 1 FROM naap_portfolio.account AS a
                  WHERE a.tenant_id = actor.tenant_id AND a.account_id = actor.account_id);
$function$;

CREATE FUNCTION naap_auth.backup_item(b naap_auth.backup)
    RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
    SELECT jsonb_build_object(
        'id', b.backup_id, 'created_at', b.created_at, 'kind', b.kind, 'created_by', b.created_by,
        'author', (SELECT a.display_name FROM naap_auth.credential AS c
                   JOIN naap_portfolio.account AS a USING (tenant_id, account_id) WHERE c.username = b.created_by),
        'note', b.note, 'schema_version', b.schema_version, 'source_created_at', b.source_created_at,
        'summary', b.summary - 'tables', 'size_bytes', b.size_bytes,
        'restored_at', b.restored_at, 'restored_by', b.restored_by,
        'compatible', b.schema_version = naap_auth.backup_schema_version());
$function$;

-- ---------- Funções da Gestão ----------

CREATE FUNCTION naap_auth.general_admin_backups(session_digest text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    RETURN jsonb_build_object(
        'schema_version', naap_auth.backup_schema_version(),
        'settings', (SELECT jsonb_build_object('enabled', enabled, 'hour', run_hour, 'keep', keep_scheduled,
                                               'updated_at', updated_at)
                     FROM naap_auth.backup_setting),
        'backups', coalesce((SELECT jsonb_agg(naap_auth.backup_item(b) ORDER BY b.created_at DESC)
                             FROM naap_auth.backup AS b), '[]'));
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_backup_create(session_digest text, backup_note text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    new_backup uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(737773730018::bigint);
    new_backup := naap_auth.backup_store('manual', actor.username, backup_note, naap_auth.backup_snapshot());
    PERFORM naap_auth.backup_audit(actor, 'backup.created', new_backup::text);
    RETURN (SELECT naap_auth.backup_item(b) FROM naap_auth.backup AS b WHERE backup_id = new_backup);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_backup_payload(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    content jsonb;
BEGIN
    SELECT payload INTO content FROM naap_auth.backup WHERE backup_id = target;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Backup not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM naap_auth.backup_audit(actor, 'backup.downloaded', target::text);
    RETURN content;
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_backup_upload(session_digest text, payload jsonb, backup_note text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    new_backup uuid;
BEGIN
    IF jsonb_typeof(payload) IS DISTINCT FROM 'object'
       OR payload ->> 'format' IS DISTINCT FROM 'naap-monitor-backup'
       OR payload ->> 'format_version' IS DISTINCT FROM '1'
       OR jsonb_typeof(payload -> 'schema_version') IS DISTINCT FROM 'number'
       OR jsonb_typeof(payload -> 'created_at') IS DISTINCT FROM 'string'
       OR jsonb_typeof(payload -> 'tables') IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(payload -> 'tables') WHERE jsonb_typeof(value) <> 'array') THEN
        RAISE EXCEPTION 'Invalid backup file' USING ERRCODE = '22023';
    END IF;
    new_backup := naap_auth.backup_store('uploaded', actor.username, backup_note, payload);
    PERFORM naap_auth.backup_audit(actor, 'backup.uploaded', new_backup::text);
    RETURN (SELECT naap_auth.backup_item(b) FROM naap_auth.backup AS b WHERE backup_id = new_backup);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_backup_delete(session_digest text, target uuid)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    DELETE FROM naap_auth.backup WHERE backup_id = target;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Backup not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM naap_auth.backup_audit(actor, 'backup.deleted', target::text);
END;
$function$;

CREATE FUNCTION naap_auth.general_admin_backup_settings(session_digest text, is_enabled boolean,
                                                        hour integer, keep integer)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
BEGIN
    UPDATE naap_auth.backup_setting
    SET enabled = is_enabled, run_hour = hour, keep_scheduled = keep,
        updated_by = actor.username, updated_at = clock_timestamp();
    DELETE FROM naap_auth.backup WHERE backup_id IN (
        SELECT backup_id FROM naap_auth.backup WHERE kind = 'scheduled'
        ORDER BY created_at DESC OFFSET keep);
    PERFORM naap_auth.backup_audit(actor, 'backup.settings', 'backup_setting');
END;
$function$;

-- Restaura uma cópia: guarda antes uma cópia de segurança do estado atual, apaga os dados e
-- recarrega tudo em ordem de dependência, com chaves e restrições conferidas pelo banco.
-- Todas as sessões caem; a do administrador que restaurou continua se a conta dele existir na cópia.
CREATE FUNCTION naap_auth.general_admin_backup_restore(session_digest text, target uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    actor naap_auth.credential := naap_auth.require_general_admin(session_digest);
    source naap_auth.backup;
    tables regclass[] := naap_auth.backup_tables();
    t regclass;
    columns text;
    safety uuid;
    kept naap_auth.general_session;
    session_kept boolean := false;
BEGIN
    PERFORM pg_advisory_xact_lock(737773730018::bigint);
    SELECT * INTO source FROM naap_auth.backup WHERE backup_id = target FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Backup not found' USING ERRCODE = 'P0002';
    END IF;
    IF source.schema_version <> naap_auth.backup_schema_version() THEN
        RAISE EXCEPTION 'Backup schema version % differs from %', source.schema_version,
            naap_auth.backup_schema_version() USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(source.payload -> 'tables') AS k
               WHERE k <> ALL (SELECT unnest(tables)::text)) THEN
        RAISE EXCEPTION 'Backup has unknown tables' USING ERRCODE = '22023';
    END IF;

    safety := naap_auth.backup_store('safety', actor.username,
        'Estado anterior à restauração de ' || to_char(source.source_created_at AT TIME ZONE 'America/Sao_Paulo',
                                                        'DD/MM/YYYY HH24:MI'),
        naap_auth.backup_snapshot());
    SELECT * INTO kept FROM naap_auth.general_session WHERE token_digest = session_digest;

    EXECUTE 'TRUNCATE ' || array_to_string(tables, ', ') || ' CASCADE';
    FOREACH t IN ARRAY tables LOOP
        SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO columns
        FROM pg_attribute WHERE attrelid = t AND attnum > 0 AND NOT attisdropped AND attgenerated = '';
        -- Gatilhos de alerta não devem disparar ao recarregar avisos e solicitações antigos.
        EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', t);
        EXECUTE format('INSERT INTO %1$s (%2$s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$s, $1)', t, columns)
            USING coalesce(source.payload -> 'tables' -> (t::text), '[]');
        EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', t);
    END LOOP;

    IF kept.token_digest IS NOT NULL AND EXISTS (
        SELECT 1 FROM naap_auth.credential WHERE username = kept.username AND enabled AND general_admin
    ) THEN
        INSERT INTO naap_auth.general_session VALUES (kept.*);
        session_kept := true;
    END IF;

    UPDATE naap_auth.backup SET restored_at = clock_timestamp(), restored_by = actor.username
    WHERE backup_id = target;
    PERFORM naap_auth.backup_audit(actor, 'backup.restored', target::text);
    RETURN jsonb_build_object('safety_backup', safety, 'session_kept', session_kept,
                              'summary', source.summary - 'tables');
END;
$function$;

-- Chamada pelo agendador da API (sem sessão): cria no máximo uma cópia automática por dia,
-- depois do horário configurado (horário de Brasília).
CREATE FUNCTION naap_auth.backup_scheduled_run()
    RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
    setting naap_auth.backup_setting;
    local_now timestamp := clock_timestamp() AT TIME ZONE 'America/Sao_Paulo';
BEGIN
    IF NOT pg_try_advisory_xact_lock(737773730018::bigint) THEN
        RETURN NULL;
    END IF;
    SELECT * INTO setting FROM naap_auth.backup_setting;
    IF NOT setting.enabled OR extract(hour FROM local_now) < setting.run_hour OR EXISTS (
        SELECT 1 FROM naap_auth.backup
        WHERE kind = 'scheduled' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date = local_now::date
    ) THEN
        RETURN NULL;
    END IF;
    RETURN naap_auth.backup_store('scheduled', NULL, NULL, naap_auth.backup_snapshot());
END;
$function$;

REVOKE ALL ON FUNCTION
    naap_auth.backup_tables(),
    naap_auth.backup_schema_version(),
    naap_auth.backup_snapshot(),
    naap_auth.backup_summary(jsonb),
    naap_auth.backup_store(text, text, text, jsonb),
    naap_auth.backup_audit(naap_auth.credential, text, text),
    naap_auth.backup_item(naap_auth.backup),
    naap_auth.general_admin_backups(text),
    naap_auth.general_admin_backup_create(text, text),
    naap_auth.general_admin_backup_payload(text, uuid),
    naap_auth.general_admin_backup_upload(text, jsonb, text),
    naap_auth.general_admin_backup_delete(text, uuid),
    naap_auth.general_admin_backup_settings(text, boolean, integer, integer),
    naap_auth.general_admin_backup_restore(text, uuid),
    naap_auth.backup_scheduled_run()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
    naap_auth.general_admin_backups(text),
    naap_auth.general_admin_backup_create(text, text),
    naap_auth.general_admin_backup_payload(text, uuid),
    naap_auth.general_admin_backup_upload(text, jsonb, text),
    naap_auth.general_admin_backup_delete(text, uuid),
    naap_auth.general_admin_backup_settings(text, boolean, integer, integer),
    naap_auth.general_admin_backup_restore(text, uuid),
    naap_auth.backup_scheduled_run()
TO naap_general_admin_api;
