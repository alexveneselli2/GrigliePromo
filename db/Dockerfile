# Il Postgres di Griglie Promo: postgres:16 con gli script di avvio (db/init/), eseguiti una volta sola, alla prima
# creazione del database (volume griglie-promo-pgdata vuoto). deploy.sh costruisce e avvia questa immagine.
# Le password non sono qui: arrivano dal file ~/griglie-promo-db.env che deploy.sh genera sul server.
FROM postgres:16
ENV POSTGRES_DB=griglie \
    POSTGRES_USER=postgres
COPY init/ /docker-entrypoint-initdb.d/
