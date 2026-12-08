-- Postgres di Griglie Promo: strutture DI TEST, da rivedere con Dimar (docs/mosaic-contract.md).
-- Eseguito una volta sola, alla prima creazione del database. Due parti:
--   1. le tabelle sorgente che Strategy legge per il modello Mosaic "Griglie Promo" (promo, famiglie, KPI, spazi);
--   2. le griglie salvate dall'app (write-back del kit, versioni complete: mai UPDATE né DELETE).
-- L'app non legge queste tabelle direttamente: legge Mosaic con il token di chi ha fatto login (regole 1, 2 e 8).

CREATE SCHEMA griglie;
SET search_path TO griglie;

-- 1. Tabelle sorgente --------------------------------------------------------------------------------------------

-- Brief promo: una riga per promozione. "NA" in una sezione = la promo non ha quella sezione
CREATE TABLE promo (
  codice_promo                       varchar(20) PRIMARY KEY,
  canale                             varchar(40) NOT NULL,      -- il filtro di sicurezza Strategy va su questo attributo
  numero_promo                       integer     NOT NULL,
  anno                               integer     NOT NULL,
  quadrimestre                       integer     NOT NULL CHECK (quadrimestre BETWEEN 1 AND 3),
  data_inizio                        date        NOT NULL,
  data_fine                          date        NOT NULL,
  tema                               text        NOT NULL DEFAULT 'NA',
  sottotema                          text        NOT NULL DEFAULT 'NA',
  speciale_1                         text        NOT NULL DEFAULT 'NA',
  speciale_2                         text        NOT NULL DEFAULT 'NA',
  speciale_3                         text        NOT NULL DEFAULT 'NA',
  speciale_4_affiancamento           text        NOT NULL DEFAULT 'NA',
  ruolo_tema                         text        NOT NULL DEFAULT 'NA',
  formato                            text        NOT NULL DEFAULT 'NA',
  ags_sconti                         text        NOT NULL DEFAULT 'NA',
  punti_jolly                        text        NOT NULL DEFAULT 'NA',
  tema_aggiuntivo_no_food            text        NOT NULL DEFAULT 'NA',
  tema_volantino_extra               text        NOT NULL DEFAULT 'NA',
  tema_volantino_stagionale_no_food  text        NOT NULL DEFAULT 'NA'
);

-- Anagrafica famiglie (IV livello ECR)
CREATE TABLE famiglia (
  codice_famiglia  varchar(8)   PRIMARY KEY,
  famiglia         varchar(120) NOT NULL,
  codice_reparto   varchar(2)   NOT NULL,
  reparto          varchar(80)  NOT NULL,
  codice_gruppo    varchar(4)   NOT NULL,
  gruppo           varchar(120) NOT NULL,
  codice_settore   varchar(6)   NOT NULL,
  settore          varchar(120) NOT NULL
);

-- Reparto merceologico → reparti del piano spazi (oggi anche in src/app/rules.ts; da decidere dove vive)
CREATE TABLE reparto_spazi (
  codice_reparto  varchar(2)  NOT NULL,
  reparto_spazi   varchar(40) NOT NULL,
  PRIMARY KEY (codice_reparto, reparto_spazi)
);

-- Supporto alla decisione: promo × famiglia
CREATE TABLE kpi_famiglia (
  codice_promo                 varchar(20)   NOT NULL REFERENCES promo,
  codice_famiglia              varchar(8)    NOT NULL REFERENCES famiglia,
  vendite_nette                numeric(14,2) NOT NULL DEFAULT 0,
  margine                      numeric(9,6)  NOT NULL DEFAULT 0,   -- frazione 0–1
  incidenza_promo              numeric(9,6)  NOT NULL DEFAULT 0,
  vendite_mese_1               numeric(14,2) NOT NULL DEFAULT 0,
  vendite_mese_2               numeric(14,2) NOT NULL DEFAULT 0,
  vendite_mese_3               numeric(14,2) NOT NULL DEFAULT 0,
  vendite_mese_4               numeric(14,2) NOT NULL DEFAULT 0,
  scontrini                    numeric(9,6)  NOT NULL DEFAULT 0,   -- quota di scontrini, frazione 0–1
  penultima_promo_volantino    varchar(20),
  ultima_promo_volantino       varchar(20),
  n_volte_volantino            integer       NOT NULL DEFAULT 0,
  n_volte_promo                integer       NOT NULL DEFAULT 0,
  storico_tema_prodotti        integer       NOT NULL DEFAULT 0,
  storico_tema_card            integer       NOT NULL DEFAULT 0,
  storico_sottotema_prodotti   integer       NOT NULL DEFAULT 0,
  storico_sottotema_card       integer       NOT NULL DEFAULT 0,
  storico_speciale_1_prodotti  integer       NOT NULL DEFAULT 0,
  storico_speciale_1_card      integer       NOT NULL DEFAULT 0,
  storico_speciale_2_prodotti  integer       NOT NULL DEFAULT 0,
  storico_speciale_2_card      integer       NOT NULL DEFAULT 0,
  storico_speciale_3_prodotti  integer       NOT NULL DEFAULT 0,
  storico_speciale_3_card      integer       NOT NULL DEFAULT 0,
  storico_speciale_4_prodotti  integer       NOT NULL DEFAULT 0,
  storico_speciale_4_card      integer       NOT NULL DEFAULT 0,
  PRIMARY KEY (codice_promo, codice_famiglia)
);

-- Piano spazi marketing: promo × sezione × reparto spazi
CREATE TABLE spazi (
  codice_promo       varchar(20)  NOT NULL REFERENCES promo,
  sezione_volantino  varchar(40)  NOT NULL
                     CHECK (sezione_volantino IN ('Tema', 'Sottotema', 'Speciale1', 'Speciale2', 'Speciale3', 'Speciale4_Affiancamento')),
  reparto_spazi      varchar(40)  NOT NULL,
  pagine             numeric(8,2) NOT NULL DEFAULT 0,
  slot_prodotti      integer      NOT NULL DEFAULT 0,
  slot_card          integer      NOT NULL DEFAULT 0,
  PRIMARY KEY (codice_promo, sezione_volantino, reparto_spazi)
);

-- 2. Griglie salvate (write-back, versioni) ---------------------------------------------------------------------
-- Ogni Salva/Invia approvato inserisce una versione completa della griglia di una promo. Due buyer partiti dalla
-- stessa versione non possono salvare entrambi: il database rifiuta il secondo (nessuna modifica persa).
CREATE TABLE griglia_versione (
  version_id       varchar(40)  PRIMARY KEY,                               -- l'id della bozza approvata
  codice_promo     varchar(20)  NOT NULL REFERENCES promo,                 -- il record: una griglia per promo
  base_version_id  varchar(40)  NULL REFERENCES griglia_versione,          -- la versione di partenza; NULL per la prima
  change_kind      varchar(12)  NOT NULL DEFAULT 'edit' CHECK (change_kind IN ('import', 'edit', 'confirm', 'restore')),
  change_note      varchar(300) NOT NULL DEFAULT '',
  stato            varchar(12)  NOT NULL DEFAULT 'salvata' CHECK (stato IN ('salvata', 'inviata')),  -- inviata = per il DWH
  selezione        jsonb        NOT NULL DEFAULT '[]',                     -- [{codice_famiglia, sezione, prodotti, card}]
  slot_prodotti    integer      NOT NULL DEFAULT 0,
  slot_card        integer      NOT NULL DEFAULT 0,
  famiglie         integer      NOT NULL DEFAULT 0,
  saved_by_user    varchar(64)  NOT NULL,                                  -- l'ID utente Strategy di chi approva
  saved_at         timestamptz  NOT NULL DEFAULT now(),
  source           varchar(30)  NOT NULL
);
CREATE UNIQUE INDEX griglia_versione_one_child ON griglia_versione (base_version_id) WHERE base_version_id IS NOT NULL;
CREATE UNIQUE INDEX griglia_versione_one_root ON griglia_versione (codice_promo) WHERE base_version_id IS NULL;
CREATE INDEX griglia_versione_latest ON griglia_versione (codice_promo, saved_at DESC, version_id DESC);

-- L'ultima versione di ogni promo
CREATE VIEW griglia_corrente AS
SELECT *
FROM (
  SELECT v.*, row_number() OVER (PARTITION BY codice_promo ORDER BY saved_at DESC, version_id DESC) AS rn,
         count(*) OVER (PARTITION BY codice_promo) AS versioni
  FROM griglia_versione v
) ultima
WHERE rn = 1;

-- L'ultima versione riga per riga (famiglia × sezione): quello che Mosaic e il DWH leggono
CREATE VIEW griglia_righe_correnti AS
SELECT c.codice_promo, c.version_id, c.stato, c.saved_by_user, c.saved_at,
       r.codice_famiglia, r.sezione, r.prodotti, r.card
FROM griglia_corrente c
CROSS JOIN LATERAL jsonb_to_recordset(c.selezione) AS r(codice_famiglia text, sezione text, prodotti integer, card integer);
