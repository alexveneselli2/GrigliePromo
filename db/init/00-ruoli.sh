#!/bin/sh
# Postgres di Griglie Promo: i ruoli (eseguito una volta sola, alla prima creazione del database; immagine postgres:16).
# APP_DB_PASSWORD arriva dal file ~/griglie-promo-db.env che deploy.sh genera: mai in git, mai nell'immagine.
#   griglie_app      l'utente dell'app (DATABASE_URL): legge tutto, scrive solo le versioni delle griglie
#   griglie_lettore  per Strategy (il modello Mosaic): solo lettura; NOLOGIN finché un amministratore non gli dà una password
set -eu
case "${APP_DB_PASSWORD:-}" in
  ""|*[!0-9a-f]*) echo "APP_DB_PASSWORD mancante o non esadecimale" >&2; exit 1 ;;
esac
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE griglie_app LOGIN PASSWORD '$APP_DB_PASSWORD';
CREATE ROLE griglie_lettore NOLOGIN;
SQL
