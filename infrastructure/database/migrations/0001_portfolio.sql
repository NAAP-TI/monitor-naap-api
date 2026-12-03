DO $roles$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'naap_portfolio_runtime') THEN
        RAISE EXCEPTION 'Role naap_portfolio_runtime already exists; verify its ownership before migration';
    END IF;

    CREATE ROLE naap_portfolio_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
        NOREPLICATION NOBYPASSRLS;
END;
$roles$;

CREATE TABLE naap_portfolio.tenant (
    tenant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (btrim(name) <> '')
);

CREATE TABLE naap_portfolio.account (
    tenant_id uuid NOT NULL REFERENCES naap_portfolio.tenant,
    account_id uuid NOT NULL DEFAULT gen_random_uuid(),
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    PRIMARY KEY (tenant_id, account_id)
);

CREATE TABLE naap_portfolio.municipality (
    tenant_id uuid NOT NULL REFERENCES naap_portfolio.tenant,
    ibge_code text NOT NULL CHECK (ibge_code ~ '^[0-9]{7}$'),
    name text NOT NULL CHECK (btrim(name) <> ''),
    PRIMARY KEY (tenant_id, ibge_code)
);

CREATE TABLE naap_portfolio.organization (
    tenant_id uuid NOT NULL,
    cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    municipality_code text NOT NULL,
    name text NOT NULL CHECK (btrim(name) <> ''),
    monitoring_enabled boolean NOT NULL DEFAULT false,
    PRIMARY KEY (tenant_id, cnpj),
    UNIQUE (tenant_id, municipality_code, cnpj),
    FOREIGN KEY (tenant_id, municipality_code)
        REFERENCES naap_portfolio.municipality (tenant_id, ibge_code)
);

CREATE TABLE naap_portfolio.assignment (
    tenant_id uuid NOT NULL,
    assignment_id uuid NOT NULL DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL,
    municipality_code text NOT NULL,
    cnpj text,
    assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz CHECK (revoked_at >= assigned_at),
    PRIMARY KEY (tenant_id, assignment_id),
    FOREIGN KEY (tenant_id, account_id)
        REFERENCES naap_portfolio.account (tenant_id, account_id),
    FOREIGN KEY (tenant_id, municipality_code)
        REFERENCES naap_portfolio.municipality (tenant_id, ibge_code),
    FOREIGN KEY (tenant_id, municipality_code, cnpj)
        REFERENCES naap_portfolio.organization (tenant_id, municipality_code, cnpj)
);

CREATE UNIQUE INDEX assignment_active
    ON naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
    NULLS NOT DISTINCT WHERE revoked_at IS NULL;

CREATE TABLE naap_portfolio.procurement (
    tenant_id uuid NOT NULL,
    pncp_control text NOT NULL CHECK (btrim(pncp_control) <> ''),
    organization_cnpj text NOT NULL,
    title text NOT NULL CHECK (btrim(title) <> ''),
    source_published_at timestamptz,
    source_updated_at timestamptz,
    PRIMARY KEY (tenant_id, pncp_control),
    FOREIGN KEY (tenant_id, organization_cnpj)
        REFERENCES naap_portfolio.organization (tenant_id, cnpj)
);

CREATE TABLE naap_portfolio.procurement_event (
    tenant_id uuid NOT NULL,
    pncp_control text NOT NULL,
    event_key text NOT NULL CHECK (btrim(event_key) <> ''),
    event_kind text NOT NULL CHECK (event_kind IN ('publication', 'rectification', 'suspension', 'update')),
    observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, pncp_control, event_key),
    FOREIGN KEY (tenant_id, pncp_control)
        REFERENCES naap_portfolio.procurement (tenant_id, pncp_control)
);

CREATE TABLE naap_portfolio.audit_event (
    tenant_id uuid NOT NULL REFERENCES naap_portfolio.tenant,
    audit_id uuid NOT NULL DEFAULT gen_random_uuid(),
    actor_account_id uuid,
    actor_service text CHECK (btrim(actor_service) <> ''),
    action text NOT NULL CHECK (btrim(action) <> ''),
    resource_type text NOT NULL CHECK (btrim(resource_type) <> ''),
    resource_key text NOT NULL CHECK (btrim(resource_key) <> ''),
    outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, audit_id),
    FOREIGN KEY (tenant_id, actor_account_id)
        REFERENCES naap_portfolio.account (tenant_id, account_id),
    CHECK ((actor_account_id IS NULL) <> (actor_service IS NULL))
);

GRANT USAGE ON SCHEMA naap_portfolio TO naap_portfolio_runtime;
GRANT SELECT ON naap_portfolio.tenant, naap_portfolio.account, naap_portfolio.municipality,
    naap_portfolio.organization, naap_portfolio.assignment, naap_portfolio.procurement,
    naap_portfolio.procurement_event TO naap_portfolio_runtime;
GRANT INSERT ON naap_portfolio.procurement, naap_portfolio.procurement_event,
    naap_portfolio.audit_event TO naap_portfolio_runtime;
GRANT UPDATE (title, source_published_at, source_updated_at) ON naap_portfolio.procurement
    TO naap_portfolio_runtime;

DO $policies$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'tenant', 'account', 'municipality', 'organization', 'assignment',
        'procurement', 'procurement_event', 'audit_event'
    ] LOOP
        EXECUTE format('ALTER TABLE naap_portfolio.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE naap_portfolio.%I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format($policy$
            CREATE POLICY tenant_scope ON naap_portfolio.%I TO naap_portfolio_runtime
                USING (tenant_id = nullif(current_setting('naap.tenant_id', true), '')::uuid)
                WITH CHECK (tenant_id = nullif(current_setting('naap.tenant_id', true), '')::uuid)
        $policy$, table_name);
    END LOOP;
END;
$policies$;
