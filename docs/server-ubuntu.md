# GrigliePromo su server Ubuntu

**Aggiornamento (D-048):** lo sviluppo avviene in una sessione cloud di Claude Code, sul modello finto; il server Ubuntu di Dimar ospita solo il container Docker e gli script di verifica (login dei test user, identity check, `discover`, `eval`) contro lo Strategy reale. Le sezioni 1–3 restano valide per questi script; la sezione 4 diventerà la guida di deploy.

In origine sviluppo e produzione stavano sullo stesso server Ubuntu (D-047). Render **non** si usa: il repository è collegato a un servizio Render che serve la vecchia app React, e non va mai sincronizzato né toccato.

## 1. Preparare il server (una volta)

Node 22 o successivo, git, keyutils (per i login salvati degli script, F-250) e Docker:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git keyutils
```

```bash
sudo apt-get install -y docker.io && sudo usermod -aG docker $USER
```

Dopo `usermod` esci e rientra via SSH. Poi installa Claude Code sul server e clona il repository:

```bash
git clone https://github.com/alexveneselli2/GrigliePromo.git && cd GrigliePromo && git checkout claude/affectionate-bohr-4yd95f
```

```bash
npm ci && npm run check
```

Rete in uscita necessaria: HTTPS verso l'ambiente Strategy e verso `api.anthropic.com`; verso il database solo se l'app salva (write-back).

## 2. Configurazione locale

```bash
cp .env.example .env.local && chmod 600 .env.local
```

Modifica `.env.local` con un editor (non incollarlo nella chat di Claude Code: Claude non può leggerlo, regola 7 del kit): `STRATEGY_BASE_URL`, `ANTHROPIC_API_KEY`, `PORT=3000`. **Non** impostare `MIA_LISTEN_HOST` fuori da un container: aprirebbe l'app alla rete.

## 3. Lavorare dal tuo computer

Il login Strategy torna su `http://127.0.0.1:<porta>/`, quindi il browser del tuo computer deve raggiungere le porte del server attraverso un tunnel SSH. Apri la connessione così:

```bash
ssh -L 3000:127.0.0.1:3000 -L 3100:127.0.0.1:3100 utente@server
```

- **L'app:** sul server `npm run dev`, poi sul tuo computer apri http://127.0.0.1:3000 (usa 127.0.0.1, non localhost).
- **I login dei test user** (per `ask`, `eval`, `mosaic`, `discover`): sul server `npm run login -- --user <id> --port 3100`, poi apri sul tuo computer l'indirizzo stampato. Usa una finestra del browser dove nessun altro utente Strategy è collegato.
- `npm run login -- --status` controlla tutti i login salvati.

Con VS Code Remote-SSH le porte vengono inoltrate da sole: basta aprire il terminale integrato.

I login degli script stanno nel keyring del kernel (solo in memoria, mai su file). Si perdono al riavvio del server o dopo 3 giorni senza uso: in quel caso rifai `npm run login`.

## 4. Produzione in Docker (più avanti)

Quando l'app sarà pronta si copiano i file della skill `docker-deploy` nella root del repo e si usa `./package.sh` e `./deploy.sh` (vedi `.claude/skills/docker-deploy/assets/DEPLOY.md`). Per l'indirizzo pubblico servono:

- un nome DNS e un certificato HTTPS, con nginx che inoltra alla porta 3000, passa `Host` e `X-Forwarded-Proto` e non bufferizza le risposte (`proxy_buffering off;`: MIA Assistant risponde in streaming);
- `PUBLIC_URL=https://<indirizzo>` nel file env del container;
- un amministratore Strategy che autorizza quell'indirizzo come callback in Workstation (sezione Model Context Protocol), da verificare con `npm run probe -- --callback <PUBLIC_URL>`.

Il container di sviluppo e quello di produzione non possono usare la stessa porta: se `npm run dev` è attivo sulla 3000, avvia il container su un'altra porta.
