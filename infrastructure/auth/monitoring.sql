CREATE ROLE naap_monitoring_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA naap_portfolio TO naap_monitoring_runtime;

CREATE UNIQUE INDEX organization_monitoring_owner ON naap_portfolio.organization (cnpj) WHERE monitoring_enabled;

CREATE TABLE naap_portfolio.collection_checkpoint (
    tenant_id uuid NOT NULL,
    cnpj text NOT NULL,
    window_start date NOT NULL,
    window_end date NOT NULL CHECK (window_end - window_start BETWEEN 0 AND 30),
    modality integer NOT NULL CHECK (modality IN (6, 7, 8, 9)),
    next_page integer DEFAULT 1 CHECK (next_page BETWEEN 1 AND 5000),
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, cnpj, window_start, window_end, modality),
    FOREIGN KEY (tenant_id, cnpj) REFERENCES naap_portfolio.organization (tenant_id, cnpj)
);

ALTER TABLE naap_portfolio.procurement_event ADD COLUMN source_snapshot jsonb;

GRANT SELECT ON naap_portfolio.organization, naap_portfolio.procurement TO naap_monitoring_runtime;
GRANT INSERT ON naap_portfolio.procurement, naap_portfolio.procurement_event,
    naap_portfolio.audit_event, naap_portfolio.collection_checkpoint TO naap_monitoring_runtime;
GRANT SELECT, UPDATE (next_page, last_error, updated_at) ON naap_portfolio.collection_checkpoint
    TO naap_monitoring_runtime;

ALTER TABLE naap_portfolio.collection_checkpoint ENABLE ROW LEVEL SECURITY;
ALTER TABLE naap_portfolio.collection_checkpoint FORCE ROW LEVEL SECURITY;

DO $policies$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'organization', 'procurement', 'procurement_event', 'audit_event', 'collection_checkpoint'
    ] LOOP
        EXECUTE format($policy$
            CREATE POLICY monitoring_scope ON naap_portfolio.%I TO naap_monitoring_runtime
                USING (tenant_id = nullif(current_setting('naap.tenant_id', true), '')::uuid)
                WITH CHECK (tenant_id = nullif(current_setting('naap.tenant_id', true), '')::uuid)
        $policy$, table_name);
    END LOOP;
END;
$policies$;
