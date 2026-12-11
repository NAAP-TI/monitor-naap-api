-- Cache das consultas de CNPJ (Receita via BrasilAPI ou PNCP) usado para validar o município de sede
-- antes de cadastrar uma entidade. Dado público; expira em 30 dias pela própria consulta.
CREATE TABLE naap_auth.cnpj_directory (
    cnpj text PRIMARY KEY CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
    name text NOT NULL CHECK (btrim(name) <> ''),
    ibge_codes text[] NOT NULL CHECK (cardinality(ibge_codes) > 0),
    source text NOT NULL CHECK (source IN ('receita', 'pncp', 'teste')),
    fetched_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

GRANT SELECT, INSERT, UPDATE ON naap_auth.cnpj_directory TO naap_portfolio_api;
