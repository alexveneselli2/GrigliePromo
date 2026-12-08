# Griglie Promo: installazione sul server Ubuntu

Due container Docker: l'app (`griglie-promo`) e il suo database Postgres (`griglie-promo-db`, con dati di TEST). Tutto si fa con `./deploy.sh`. Sul server serve solo Docker: niente Node, niente Claude Code.

Ogni comando va in un terminale sul server, salvo dove è scritto **(sul tuo PC)**.

## Prova sul tuo Mac, prima del server

Si usa lo stesso pacchetto con lo stesso `./deploy.sh`, ma senza tunnel SSH: il browser è sullo stesso computer. Fai i passi A e B **prima di collegarti alla VPN**.

**A. Docker senza Docker Desktop (Colima)**, una volta sola. Ti serve Homebrew (https://brew.sh):

```bash
brew install colima docker
```

```bash
colima start --cpu 2 --memory 4 --disk 20
```

Controlla con `docker ps`: deve rispondere senza errori. Dopo un riavvio del Mac basta `colima start`.

**B. Estrai il pacchetto** (dalla cartella Download):

```bash
tar -xzf ~/Downloads/griglie-promo-<versione>.tar.gz -C ~ && cd ~/griglie-promo-<versione>
```

**C. Demo con dati finti, senza Strategy:**

```bash
./deploy.sh --demo
```

La prima volta ci vogliono alcuni minuti. Poi apri http://127.0.0.1:3001/harness/login.

**D. Installazione vera, app e database.** Crea `~/griglie-promo.env` come al passo 3 qui sotto, poi:

```bash
./deploy.sh
```

```bash
./deploy.sh --status
```

Apri http://127.0.0.1:3000 e fai login con Strategy. Se Strategy di Dimar si raggiunge solo in VPN, il container potrebbe non trovarne il nome: Colima non usa il DNS della VPN del Mac. In quel caso la demo (C) resta la prova da fare sul Mac, e il login lo provi sul server.

**E. Pulizia, quando hai finito:**

```bash
docker rm -f griglie-promo griglie-promo-db griglie-promo-demo
```

```bash
docker volume rm griglie-promo-data griglie-promo-pgdata && rm -f ~/griglie-promo-db.env ~/griglie-promo-dburl.env
```

```bash
colima stop
```

Se la porta 3000 è già occupata da un'altra app: `DEPLOY_PUBLISH=127.0.0.1:3010:3000 ./deploy.sh`, poi apri http://127.0.0.1:3010.

## 0. Una volta sola: Docker

```bash
sudo apt-get update && sudo apt-get install -y docker.io
```

```bash
sudo usermod -aG docker $USER
```

Esci dalla sessione SSH e rientra, poi controlla con `docker ps`: deve rispondere senza errori.

Il server deve poter scaricare da Docker Hub (`node:22-slim`, `postgres:16`) e da npm.

## 1. Copiare il pacchetto sul server

**(sul tuo PC)**, dalla cartella dove hai scaricato il file:

```bash
scp griglie-promo-<versione>.tar.gz <utente>@<server>:~
```

Sul server:

```bash
tar -xzf griglie-promo-<versione>.tar.gz && cd griglie-promo-<versione>
```

## 2. Prova senza Strategy (demo con dati finti)

```bash
./deploy.sh --demo
```

La prima volta ci vogliono alcuni minuti. Alla fine deve stampare `Demo attiva ...`.

**(sul tuo PC)**, apri il tunnel e lascia aperta la finestra:

```bash
ssh -L 3001:127.0.0.1:3001 <utente>@<server>
```

Nel browser apri http://127.0.0.1:3001/harness/login: si apre la pagina Griglia con dati di prova.

Per fermare la demo: `docker rm -f griglie-promo-demo`.

## 3. Installazione vera (app + database)

Crea il file con le impostazioni, che contiene anche segreti:

```bash
nano ~/griglie-promo.env
```

Scrivi queste righe, senza virgolette e senza spazi:

```
STRATEGY_BASE_URL=https://<host di Strategy Dimar>
ANTHROPIC_API_KEY=<chiave Claude API>
```

`STRATEGY_BASE_URL` è solo `https://host`, senza `/MicroStrategyLibrary` e senza `/` finale. Senza `ANTHROPIC_API_KEY` l'app parte lo stesso, ma MIA Assistant resta spento. Salva con Ctrl+O, Invio, Ctrl+X, poi:

```bash
chmod 600 ~/griglie-promo.env
```

```bash
./deploy.sh
```

Deve finire con `griglie-promo <versione> è attiva`. Alla prima installazione crea anche il database con i dati di test e ne genera le password in `~/griglie-promo-db.env` e `~/griglie-promo-dburl.env`: non cancellarli e non condividerli.

## 4. Login

**(sul tuo PC)**:

```bash
ssh -L 3000:127.0.0.1:3000 <utente>@<server>
```

Nel browser apri http://127.0.0.1:3000. Scrivi proprio `127.0.0.1`: con `localhost` il login di Strategy viene rifiutato. Poi clicca "Accedi con Strategy Mosaic" e usa le tue credenziali Strategy.

Finché in Strategy non esiste il modello Mosaic "Griglie Promo", la pagina Griglia mostra un errore: è normale. La pagina "Verifica identità" dice con quale utente Mosaic ti vede.

## 5. Controllare

```bash
./deploy.sh --status
```

Mostra lo stato dei tre container e le righe nel database. Con i dati di test: promo 9, famiglia 307, kpi_famiglia 2763, spazi 1026, reparto_spazi 21.

Il log dell'app: `docker logs griglie-promo`. Quello del database: `docker logs griglie-promo-db`.

## 6. Aggiornare, tornare indietro, ripartire da zero

- **Nuova versione:** copia il nuovo pacchetto, estrailo, entra nella sua cartella ed esegui `./deploy.sh`. Database e dati restano.
- **Tornare alla versione di prima:** `./deploy.sh --rollback`.
- **Ricaricare i dati di test:** `./deploy.sh --reset-db`, poi scrivi `SI`. Cancella TUTTO il database, comprese le griglie salvate.

## 7. Il database

Entrare con psql:

```bash
docker exec -it griglie-promo-db psql -U postgres -d griglie
```

Le tabelle sono nello schema `griglie`: `promo`, `famiglia`, `kpi_famiglia`, `spazi`, `reparto_spazi` (le sorgenti) e `griglia_versione` (le griglie salvate dall'app; le viste sono `griglia_corrente` e `griglia_righe_correnti`). Le strutture sono di test: si cambiano in `db/init/` e si ricaricano con `--reset-db`.

Gli utenti del database:
- `griglie_app`: lo usa l'app. Legge tutto e può solo inserire nuove versioni delle griglie.
- `griglie_lettore`: è pensato per Strategy (il modello Mosaic), solo lettura. Ancora non può collegarsi.

**Perché Strategy possa leggere il database:**

1. Dai una password all'utente di sola lettura (scegline una tu):

   ```bash
   docker exec -it griglie-promo-db psql -U postgres -d griglie -c "ALTER ROLE griglie_lettore LOGIN PASSWORD '<password>'"
   ```

2. Rendi Postgres raggiungibile dalla rete. Di default risponde solo dal server stesso, sulla porta 5433. Ricrea il container del database (i dati restano):

   ```bash
   docker rm -f griglie-promo-db && DEPLOY_DB_PUBLISH=5432:5432 ./deploy.sh
   ```

   Poi apri la porta 5432 nel firewall solo verso il server Strategy.

3. In Strategy, l'amministratore crea la connessione PostgreSQL: host del server, porta 5432, database `griglie`, utente `griglie_lettore`. Su quella connessione costruisce il modello Mosaic "Griglie Promo" (vedi docs/mosaic-contract.md).

## Problemi comuni

| Messaggio | Cosa fare |
|---|---|
| `permission denied ... docker.sock` | Rifai il passo 0 (`usermod`), poi esci e rientra. |
| `manca ~/griglie-promo.env` | Passo 3. |
| `STRATEGY_BASE_URL deve essere solo https://<host>` | Togli il percorso e la `/` finale. |
| `429 Too Many Requests` durante la build | Docker Hub limita i download: riprova dopo qualche minuto. |
| `port is already allocated` | La porta 3000, 3001 o 5433 è già usata da un altro programma: `DEPLOY_PUBLISH=127.0.0.1:3010:3000 ./deploy.sh`, e nel tunnel usa 3010. |
| Il login torna con un errore di redirect | Usa http://127.0.0.1:3000, non localhost, e controlla che il tunnel sia aperto. |
