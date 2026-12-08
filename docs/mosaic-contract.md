# Il modello Mosaic di Griglie Promo

Cosa l'app legge da Strategy Mosaic: da pubblicare sull'ambiente Strategy di Dimar. È ciò che serviva prima come `docs/INTEGRATION.md` (lettura via Trino), ma come **un modello Mosaic certificato**, letto con l'utente che ha fatto login e i suoi filtri di sicurezza.

I nomi qui sotto sono quelli che l'app usa oggi (sul Mosaic finto, con i dati del vecchio Excel). Se il modello reale usa nomi diversi, si cambia **un solo file**: `src/app/model.ts`.

## Il modello

- **Progetto**: `Dimar` (da confermare)
- **Modello**: `Griglie Promo` (da confermare), un unico modello Mosaic con le quattro tabelle qui sotto collegate tra loro. Mosaic non unisce due modelli in una query: le quattro tabelle devono stare nello stesso modello.

### 1. Promozioni (brief) — una riga per promozione
Chiave `Codice Promo`. Sorgente: brief promo (Excel `Riepilogo_Promo`).

| Colonna | Tipo | Esempio |
|---|---|---|
| Canale | attributo | Ipermercati |
| Codice Promo | attributo (chiave) | 2026-11 |
| Numero Promo, Anno, Quadrimestre | attributi | 11, 2026, 1 |
| Data Inizio, Data Fine | date | 2026-02-05 |
| Tema, Sottotema, Speciale 1, Speciale 2, Speciale 3, Speciale 4 Affiancamento | attributi (testo con codice) | "Al costo - T4"; "NA" se la sezione non c'è |
| Ruolo Tema, Formato | attributi | "A - RT1", "Tabloid 36 pagine - FV19" |
| AGS Sconti, Punti Jolly, Tema Aggiuntivo No Food, Tema Volantino Extra, Tema Volantino Stagionale No Food | attributi | |

### 2. Famiglie (anagrafica merceologica, IV livello ECR) — una riga per famiglia
Chiave `Codice Famiglia`. Sorgente: `AnagraficaFamiglie`.

| Colonna | Esempio |
|---|---|
| Codice Famiglia, Famiglia | 01060501, TONNO SOTT'OLIO LATTA |
| Codice Reparto, Reparto | 01, DROGHERIA ALIMENTARE |
| Codice Gruppo, Gruppo | 0106, CONSERVE ANIMALI E FORMAGGI |
| Codice Settore, Settore | 010605, TONNO SOTT'OLIO |

### 3. Supporto alla decisione — promozione × famiglia (metriche)
Sorgente: `DB_Griglia` (2.763 righe nel vecchio file).

| Metrica | Significato |
|---|---|
| Vendite Nette | vendite nette € del periodo di riferimento |
| Margine % | margine medio, frazione 0–1 |
| Incidenza Promo % | incidenza delle vendite in promo |
| Vendite Mese 1 … Vendite Mese 4 | vendite € per mese del quadrimestre |
| Scontrini % | quota di scontrini con la famiglia, 0–1 |
| Ultima Promo Volantino, Penultima Promo Volantino | codice dell'ultima e penultima promo a volantino (attributi) |
| N Volte Volantino, N Volte Promo | quante volte a volantino e in promo |
| Storico Tema Prodotti / Card, … Storico Speciale 4 Prodotti / Card | slot avuti nella stessa promo dell'anno prima (riferimento) |

### 4. Budget spazi — promozione × sezione × reparto spazi (metriche)
Sorgente: piano spazi marketing (`DB_Spazi`, 1.026 righe).

| Colonna | Esempio |
|---|---|
| Sezione Volantino | Tema, Sottotema, Speciale1, Speciale2, Speciale3, Speciale4_Affiancamento |
| Reparto Spazi | Drogheria, Murale, B.co Salumi, Copertina, … (19 valori) |
| Pagine, Slot Prodotti, Slot Card | metriche |

## Filtri di sicurezza
L'app non filtra nulla nel codice: ogni utente vede ciò che i filtri di sicurezza Strategy gli danno. Il filtro naturale è sul **Canale** (un buyer degli Ipermercati vede solo le promo Ipermercati). Per i test servono tre utenti non amministratori con il privilegio "Use Mosaic MCP Server": uno senza filtro e due con canali diversi.

## Da decidere con Dimar
1. **Reparto → reparti spazi.** La corrispondenza tra reparto merceologico e reparto spazi (01 → Drogheria + Murale, 03 → i banchi freschi, 90–93 → No Food, …) oggi è una tabella dentro l'app (`src/app/rules.ts`). Meglio un attributo nel modello, se esiste nel DWH.
2. **Budget mancanti.** Una sezione senza budget negli spazi riceve un budget stimato dal Tema (30% Sottotema, 45% Speciale 1, …): regola della vecchia app, da confermare.
3. **Dove si salvano le griglie** (Salva / Invia): il kit scrive su **PostgreSQL**; Netezza non è supportato. Opzioni: una tabella Postgres che il DWH poi carica su Netezza, oppure estendere il write-back.

## Il database dell'app (D-049)
Le quattro tabelle sopra esistono già, con dati di test, nel Postgres che `./deploy.sh` installa sul server (`db/init/`, schema `griglie`). Strategy si collega con l'utente `griglie_lettore` (DEPLOY.md, sezione 7) e costruisce il modello su queste tabelle, con i nomi della colonna "Mosaic":

| Tabella Postgres | Chiave | Nel modello Mosaic |
|---|---|---|
| `promo` | `codice_promo` | Promozioni: `canale` → "Canale", `codice_promo` → "Codice Promo", `data_inizio` → "Data Inizio", `speciale_4_affiancamento` → "Speciale 4 Affiancamento", … (i nomi di `src/app/model.ts`) |
| `famiglia` | `codice_famiglia` | Famiglie: "Codice Famiglia", "Famiglia", "Codice Reparto", "Reparto", … |
| `kpi_famiglia` | `codice_promo`, `codice_famiglia` | Supporto alla decisione: `vendite_nette` → "Vendite Nette", `margine` → "Margine %", `scontrini` → "Scontrini %", `n_volte_volantino` → "N Volte Volantino", … |
| `spazi` | `codice_promo`, `sezione_volantino`, `reparto_spazi` | Budget spazi: "Sezione Volantino", "Reparto Spazi", "Pagine", "Slot Prodotti", "Slot Card" |
| `reparto_spazi` | `codice_reparto`, `reparto_spazi` | La corrispondenza del punto 1 qui sotto, se Dimar la vuole nel modello |
| `griglia_righe_correnti` (vista) | `codice_promo`, `codice_famiglia`, `sezione` | Le griglie salvate dall'app, una riga per famiglia × sezione (per Mosaic e per il DWH) |

Il filtro di sicurezza va sull'attributo "Canale" (`promo.canale`). Quando i dati veri arriveranno dal DWH, queste tabelle si riempiono da lì (o si sostituiscono con viste sul DWH) e l'app non cambia.
