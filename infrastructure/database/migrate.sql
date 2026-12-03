\set ON_ERROR_STOP on

BEGIN;
SELECT pg_advisory_xact_lock(737773730003::bigint);

CREATE SCHEMA IF NOT EXISTS naap_portfolio;
REVOKE ALL ON SCHEMA naap_portfolio FROM PUBLIC;
SET LOCAL search_path TO pg_catalog, naap_portfolio;

CREATE TABLE IF NOT EXISTS naap_portfolio.schema_migration (
    version integer PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

SELECT EXISTS (
    SELECT 1 FROM naap_portfolio.schema_migration WHERE version = 1
) AS portfolio_v1_applied \gset

\if :portfolio_v1_applied
    \echo Migration 0001 already applied.
\else
    \ir migrations/0001_portfolio.sql
    INSERT INTO naap_portfolio.schema_migration (version) VALUES (1);
\endif

COMMIT;
