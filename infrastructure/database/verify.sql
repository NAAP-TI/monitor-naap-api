DO $test$
BEGIN
    INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name)
    VALUES ('00000000-0000-4000-a000-000000000001', '0000003', 'Secondary municipality A');

    BEGIN
        INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
        VALUES ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', '0000003', '00000000000101');
        RAISE EXCEPTION 'An organization was assigned to the wrong municipality';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code)
        VALUES ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000002', '0000001');
        RAISE EXCEPTION 'Cross-tenant account assignment was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO naap_portfolio.procurement (tenant_id, pncp_control, organization_cnpj, title)
        VALUES ('00000000-0000-4000-a000-000000000001', 'other', '000000TEST0202', 'Invalid organization');
        RAISE EXCEPTION 'Cross-tenant organization was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code)
        VALUES ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', '0000001');
        RAISE EXCEPTION 'Duplicate active municipality assignment was accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
    WHERE tenant_id = '00000000-0000-4000-a000-000000000001';
    INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code)
    VALUES ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', '0000001');
END;
$test$;

BEGIN;
SET LOCAL ROLE naap_portfolio_runtime;
SET LOCAL naap.tenant_id = '00000000-0000-4000-a000-000000000001';

DO $test$
BEGIN
    IF (SELECT array_agg(title) FROM naap_portfolio.procurement) IS DISTINCT FROM ARRAY['Procurement A'] THEN
        RAISE EXCEPTION 'Tenant A did not read exactly its procurement';
    END IF;
    IF (SELECT array_agg(name) FROM naap_portfolio.organization) IS DISTINCT FROM ARRAY['Organization A'] THEN
        RAISE EXCEPTION 'Tenant A did not read exactly its organization';
    END IF;
    IF (SELECT count(*) FROM naap_portfolio.assignment) <> 2 THEN
        RAISE EXCEPTION 'Tenant A did not read its active and revoked assignment history';
    END IF;

    BEGIN
        INSERT INTO naap_portfolio.procurement (tenant_id, pncp_control, organization_cnpj, title)
        VALUES ('00000000-0000-4000-a000-000000000002', 'unauthorized', '000000TEST0202', 'Invalid tenant');
        RAISE EXCEPTION 'Cross-tenant write was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    UPDATE naap_portfolio.procurement SET title = 'Changed outside its scope'
    WHERE tenant_id = '00000000-0000-4000-a000-000000000002';
    IF FOUND THEN
        RAISE EXCEPTION 'Cross-tenant update was accepted';
    END IF;

    BEGIN
        UPDATE naap_portfolio.procurement SET organization_cnpj = '00000000000101';
        RAISE EXCEPTION 'Runtime was allowed to change the organization of a procurement';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    IF has_table_privilege('naap_portfolio.audit_event', 'SELECT')
        OR has_table_privilege('naap_portfolio.audit_event', 'UPDATE')
        OR has_table_privilege('naap_portfolio.audit_event', 'DELETE') THEN
        RAISE EXCEPTION 'Runtime has excess audit privileges';
    END IF;

    INSERT INTO naap_portfolio.audit_event (
        tenant_id, actor_account_id, action, resource_type, resource_key, outcome
    ) VALUES (
        '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001',
        'portfolio.checked', 'procurement', 'synthetic-control', 'success'
    );
END;
$test$;

COMMIT;

BEGIN;
SET LOCAL ROLE naap_portfolio_runtime;

DO $test$
BEGIN
    IF EXISTS (SELECT 1 FROM naap_portfolio.procurement) OR EXISTS (SELECT 1 FROM naap_portfolio.tenant) THEN
        RAISE EXCEPTION 'Missing tenant context exposed rows';
    END IF;
    BEGIN
        INSERT INTO naap_portfolio.procurement (tenant_id, pncp_control, organization_cnpj, title)
        VALUES ('00000000-0000-4000-a000-000000000001', 'missing-context', '00000000000101', 'Invalid context');
        RAISE EXCEPTION 'A write without tenant context was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END;
$test$;

SET LOCAL naap.tenant_id = '00000000-0000-4000-a000-000000000002';

DO $test$
BEGIN
    IF (SELECT array_agg(title) FROM naap_portfolio.procurement) IS DISTINCT FROM ARRAY['Procurement B'] THEN
        RAISE EXCEPTION 'Tenant B did not read exactly its procurement';
    END IF;
    IF (SELECT array_agg(cnpj) FROM naap_portfolio.organization) IS DISTINCT FROM ARRAY['000000TEST0202'] THEN
        RAISE EXCEPTION 'Tenant B alphanumeric CNPJ did not round trip';
    END IF;
END;
$test$;

COMMIT;

DO $test$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM naap_portfolio.audit_event
        WHERE actor_account_id = '00000000-0000-4000-b000-000000000001'
            AND tenant_id = '00000000-0000-4000-a000-000000000001'
            AND action = 'portfolio.checked' AND resource_type = 'procurement'
            AND resource_key = 'synthetic-control' AND outcome = 'success'
            AND occurred_at <= clock_timestamp()
    ) THEN
        RAISE EXCEPTION 'Audit event was not persisted with actor, resource, action, time and outcome';
    END IF;
END;
$test$;

\echo PASS: composite foreign keys, one active assignment, RLS, transaction cleanup, append-only audit privileges.
