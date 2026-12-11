-- Remove grupos operacionais inteiros (contas, carteiras, clientes, avisos, alertas e auditoria do grupo)
-- para recadastrar a estrutura do zero. Administradores gerais e grupos de demonstração nunca são tocados.
--
-- Uso no servidor (simulação: mostra o que sairia e desfaz tudo):
--   ~/naap-monitor-homolog/stack/compose.sh exec -T postgres sh -c \
--     'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v grupos="Grupo A,Grupo B,Grupo C,Grupo D"' \
--     < limpar-grupos.sql
-- Para gravar de fato, acrescente  -v confirmar=1  dentro das aspas simples.
\set ON_ERROR_STOP on
\if :{?grupos}
\else
    \echo 'Informe os grupos: -v grupos="Grupo A,Grupo B"'
    \quit
\endif
\if :{?confirmar}
\else
    \set confirmar 0
\endif

BEGIN;
SET LOCAL search_path TO pg_catalog;
SELECT set_config('naap.grupos', :'grupos', true) \gset

CREATE TEMP TABLE alvo ON COMMIT DROP AS
SELECT t.tenant_id, t.name
FROM naap_portfolio.tenant AS t
WHERE lower(btrim(t.name)) IN (SELECT lower(btrim(item)) FROM unnest(string_to_array(:'grupos', ',')) AS item)
  AND NOT EXISTS (SELECT 1 FROM naap_auth.demo_group AS d WHERE d.tenant_id = t.tenant_id)
  AND NOT EXISTS (SELECT 1 FROM naap_auth.credential AS c WHERE c.tenant_id = t.tenant_id
                  AND (c.general_admin OR c.temporary_admin_until IS NOT NULL));

CREATE TEMP TABLE pessoas ON COMMIT DROP AS
SELECT c.username, c.tenant_id FROM naap_auth.credential AS c JOIN alvo USING (tenant_id);

DO $check$
DECLARE
    missing text;
BEGIN
    SELECT string_agg(btrim(item), ', ') INTO missing
    FROM unnest(string_to_array(current_setting('naap.grupos'), ',')) AS item
    WHERE lower(btrim(item)) NOT IN (SELECT lower(btrim(name)) FROM alvo);
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'Grupo não encontrado ou protegido: %. Nada foi alterado.', missing;
    END IF;
    IF EXISTS (SELECT 1 FROM naap_auth.tool_setting WHERE updated_by IN (SELECT username FROM pessoas)) THEN
        RAISE EXCEPTION 'Uma conta destes grupos aparece em tool_setting.updated_by. Nada foi alterado.';
    END IF;
END;
$check$;

\echo
\echo 'Grupos e pessoas que serão removidos:'
SELECT a.name AS grupo, count(p.username) AS pessoas,
       string_agg(p.username, ', ' ORDER BY p.username) AS usuarios
FROM alvo AS a LEFT JOIN pessoas AS p USING (tenant_id)
GROUP BY a.name ORDER BY a.name;

DELETE FROM naap_auth.alert WHERE username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.notification_channel WHERE username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.notification_preference WHERE username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.session WHERE username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.access_request
WHERE requester_username IN (SELECT username FROM pessoas) OR target_username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.notice
WHERE tenant_id IN (SELECT tenant_id FROM alvo) OR author_username IN (SELECT username FROM pessoas);
DELETE FROM naap_auth.portfolio_note WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.procurement_event WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.procurement WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.collection_checkpoint WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.assignment WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.audit_event WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_auth.credential WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.account WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.organization WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.municipality WHERE tenant_id IN (SELECT tenant_id FROM alvo);
DELETE FROM naap_portfolio.tenant WHERE tenant_id IN (SELECT tenant_id FROM alvo);

\if :confirmar
    COMMIT;
    \echo 'Limpeza gravada. Recadastre a estrutura em Gestão > Mapa de grupos > Importar estrutura.'
\else
    ROLLBACK;
    \echo 'Simulação concluída: nada foi gravado. Rode de novo com -v confirmar=1 para aplicar.'
\endif
