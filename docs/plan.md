# Piano: Griglie Promo su MIA Kit 0.6

Aggiornato il 4 dicembre 2026 (D-048).

## Come lavoriamo
- **Sviluppo qui**, in questa sessione cloud di Claude Code (Linux). Sul server di Dimar Claude Code non si può collegare.
- **Dati in sviluppo**: un Mosaic finto (`src/app/fake-griglie.ts`): un vero server MCP che risponde alle query SQL con i dati del vecchio Excel (`src/app/fixtures/griglie.json`). Le pagine si vedono con il banco di prova (`npm run harness`), senza login Strategy.
- **Sul server di Dimar**: solo Docker. Ogni versione arriva come pacchetto `griglie-promo-<data>-<commit>.tar.gz` e si installa con `./deploy.sh` (aggiornamento e rollback compresi).
- **Il collegamento al Mosaic vero** si prova sul server: login Strategy, verifica identità, prime query. Se i nomi del modello differiscono, si corregge `src/app/model.ts` qui e si manda una nuova versione.
- **Render non si tocca mai** (D-047).

## Passi
| # | Passo | Stato |
|---|---|---|
| 1 | Kit 0.6 nel repo, vecchia app in `legacy/`, supporto Linux | fatto |
| 2 | Identità dell'app (nome, marchio Dimar, italiano, menu in alto) | fatto |
| 3 | Contratto dati Mosaic (`docs/mosaic-contract.md`), Mosaic finto, banco di prova | in corso |
| 4 | Pagina **Griglia**: canale e promo, budget per sezione e reparto, famiglie per reparto con slot PROD/CARD per sezione, filtri, semaforo budget | |
| 5 | **Piano suggerito**: il motore euristico della vecchia app (stesse formule, con test), proposte da accettare o rifiutare, applicate solo alla promo scelta | |
| 6 | **MIA Assistant**: skill di dominio, domande di esempio, uno strumento che legge la griglia a schermo; domande golden sui dati di prova | |
| 7 | **Salva / Invia** come azioni con approvazione e write-back su PostgreSQL (versioni complete, storico) | dipende dalla decisione Netezza |
| 8 | **Docker**: immagine, `deploy.sh`, pacchetto, guida all'operatore in italiano | |
| 9 | Sul server: probe, login, verifica identità sul modello vero | serve il modello Dimar |

## Fuori per ora (da decidere)
- **Volantini** (catalogazione PDF): è un'altra applicazione, con un database suo e una coda di analisi; il kit non prevede un database dell'app. Proposta: un secondo progetto, o un secondo modulo più avanti.
- **Pannello Buyer**: nella vecchia app erano dati finti; si rifà quando esiste un modello Mosaic degli articoli.
- **Piano con Claude** (la chiamata `/api/ai/plan`): lo sostituisce MIA Assistant, che vede la griglia e può proporre modifiche.

## Cosa serve da Dimar
1. Il modello Mosaic come in `docs/mosaic-contract.md`, con i nomi reali.
2. Tre utenti di test (uno senza filtro, due con canali diversi).
3. L'indirizzo dell'ambiente Strategy e quello pubblico dell'app sul server (per il callback OAuth).
4. Dove salvare le griglie: PostgreSQL o Netezza.
