INSERT INTO naap_portfolio.tenant (tenant_id, name) VALUES
    ('00000000-0000-4000-a000-000000000001', 'Synthetic group A'),
    ('00000000-0000-4000-a000-000000000002', 'Synthetic group B');

INSERT INTO naap_portfolio.account (tenant_id, account_id, display_name) VALUES
    ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', 'Account A'),
    ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-b000-000000000002', 'Account B');

INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name) VALUES
    ('00000000-0000-4000-a000-000000000001', '0000001', 'Municipality A'),
    ('00000000-0000-4000-a000-000000000002', '0000002', 'Municipality B');

INSERT INTO naap_portfolio.organization (tenant_id, municipality_code, cnpj, name) VALUES
    ('00000000-0000-4000-a000-000000000001', '0000001', '00000000000101', 'Organization A'),
    ('00000000-0000-4000-a000-000000000002', '0000002', '000000TEST0202', 'Organization B');

INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj) VALUES
    ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', '0000001', NULL),
    ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-b000-000000000002', '0000002', '000000TEST0202');

INSERT INTO naap_portfolio.procurement (tenant_id, pncp_control, organization_cnpj, title) VALUES
    ('00000000-0000-4000-a000-000000000001', 'synthetic-control', '00000000000101', 'Procurement A'),
    ('00000000-0000-4000-a000-000000000002', 'synthetic-control', '000000TEST0202', 'Procurement B');
