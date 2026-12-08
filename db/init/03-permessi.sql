-- Postgres di Griglie Promo: i permessi (dopo schema e dati di test).
-- griglie_app inserisce solo nuove versioni delle griglie: nessun UPDATE, nessun DELETE, nessuna modifica alle sorgenti.
GRANT USAGE ON SCHEMA griglie TO griglie_app, griglie_lettore;
GRANT SELECT ON ALL TABLES IN SCHEMA griglie TO griglie_app, griglie_lettore;
GRANT INSERT ON griglie.griglia_versione TO griglie_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA griglie GRANT SELECT ON TABLES TO griglie_app, griglie_lettore;
ALTER ROLE griglie_app SET search_path TO griglie;
ALTER ROLE griglie_lettore SET search_path TO griglie;
