# The legacy app, as a functional spec

What the React app in `legacy/` does, written on 4 Dec 2026 to rebuild it on the MIA Kit. No React code is reused; this is the reference for the rules and the engine. Main files: `legacy/src/hooks/useGridState.js` (budget, selections), `legacy/src/ai/engine.js` (heuristic plan), `legacy/server/index.js` (Claude plan), `legacy/server/volantini.js`, `routes-volantini.js`, `export-xlsx.js`.

## 1. Screens
- **Header**: logo "D" Dimar, "Griglie Promozionali"; Canale select (Integrati, Ipermercati, Supermercati; default Ipermercati; a change resets the promo to the channel's first); Promozione select (`codice · Q{q} · {tema}`); pills ruoloTema, formato, Q; buttons AI Plan, Buyer, Volantini; Salva | Invia DWH; view toggle Classic (V1) | Nuova UI (V2, default). A second row: period, Tema, Sottotema, Spec.1–3, Aff. ("NA" shown: a bug), "Ultimo invio DWH". Salva and Invia are fake: nothing is persisted.
- **V2 (cards)**: left budget panel (total PROD used/total and %, Card, per section bars `usedProd/prod`, per reparto donut with P x/y, C x/y). Main: search "Cerca famiglia merceologica...", Reparti multi-select, sort (standard, Vendite ↓, Margine ↓, Assegnate prima), Solo assegnate, Espandi/Collassa. Collapsible reparto sections: families, assigned, slots, Copertura % (sales of assigned ÷ reparto sales), Vendite tot., Margine (sales-weighted), Vend. assegn., a mini bar per section. Family card: fn, sn, sales €, margin %, scontrini %, sparkline m1–m4, a P stepper and a C stepper per section (Affiancamento apart), footer "N× vol", "Ultima: X".
- **V1 (table)**: the same budget in a sidebar; a table grouped by reparto: Famiglia (fn over sn), Vendite, Marg., Trend, Scontr., N.V, Ult.Promo, then PROD and CARD per section (CARD max = PROD), Tot. Reparto rows with a traffic light and "PROD used/total | CARD used/total".
- **AI Plan** (modal): engine "Euristico locale" or "AI (Claude)"; tabs Suggerimenti, Pesi KPI, Report dettaglio, Struttura dati, Come funziona. Plan: promo navigator, insights, suggestion cards (section, PROD ×n, CARD ×n, confidence ALTA ≥80 / MEDIA ≥55 / BASSA, score ×100, 6 component bars, up to 4 reasons, warnings, impact, 3 alternatives, Accetta / Rifiuta), filters (section, warnings, confidence, to decide), group by section/reparto; "Applica N proposte".
- **Buyer panel**: mock data only (one sottogruppo, 22 articles, slot picker). Not rebuilt unless asked.
- **Volantini**: flyer PDF cataloguing (section 6).

## 2. Data
- **Promos**: 9, three per channel (Integrati 2026-01/02/03, Ipermercati 2026-11/12/13, Supermercati 2026-21/22/23). Fields: canale, codice (key), numero, anno, quadrimestre 1–3, dataInizio/dataFine, tema, sottotema, speciale1–3, speciale4Aff, ruoloTema (RT1–RT3), formato, agsSconti, puntiJolly, temaAggNoFood, temaVolExtra, temaVolStagNoFood, each with a code. "NA" means the section is absent.
- **Sections** of a promo: those whose text is not "NA" or empty. tema (Tema, red), sotto (Sottotema, orange), s1 (Spec.1), s2 (Spec.2), s3 (Spec.3), s4 (Aff., affiancamento).
- **Families**: 307 `{fc 8 digits, fn, rc, rn, gc, gn, sc, sn}`. **Reparti**: 19 (01–09, 86–93, 95, 99) with a family count.
- **Metrics** promo × family (2,763 rows): v sales €, m margin 0–1, inc, m1–m4 monthly sales, ps scontrini share 0–1, ultima / penultima (promo code or null), nVol, nPromo, historic slots per section (unused).
- **Spaces**: per promo × section (Tema, Sottotema, Speciale1–3, Speciale4_Affiancamento) × space department `{pag, prod, card}`. 19 space departments: Copertina, Pag., Murale, Surgelati, Bevande, Drogheria, Cura Casa, Cura Persona, Pet Care, Pluricategoria, B.co Salumi/Gastronomia/Formaggi/Panetteria/Ortofrutta/Carne/Pesce, No Food, Iniziative Speciali. Copertina and Pag. map to no reparto.
- **Reparto → space departments**: 01 Drogheria + Murale; 02 Bevande; 03 B.co Salumi, Gastronomia, Formaggi, Panetteria; 04 Surgelati; 05 Cura Casa; 06 Cura Persona; 07 Pet Care; 08 B.co Ortofrutta; 09 Pluricategoria; 86 and 89 B.co Pesce; 87 Iniziative Speciali; 88 B.co Carne; 90–93 No Food; 95, 99 none.
- `enriched.js` (family profiles, promo history, reparto benchmarks) is generated from hashes: synthetic, not rebuilt.

## 3. Rules
- **Budget per promo**: (1) for each section and each space department with prod or card > 0, split prod and card apart across the reparti mapped to it, weighted by the reparto's family count (min 1), largest remainder, so the total holds; summed into `byReparto[rc][sec] = {prod, card}`. (2) A section other than tema with no budget at all gets a synthetic one per reparto from its Tema budget: ×0.30 sotto, 0.45 s1, 0.30 s2, 0.25 s3, 0.20 s4 (rounded), marked synthetic. (3) Section totals are the sums.
- **Selections**: `selections[promo][fc][section] = {p, c}`, integers ≥ 0. c above p raises p; p below c lowers c.
- **Over budget** is never blocked, only shown: used/budget < 0.8 green, ≤ 1 yellow, > 1 red, no budget gray.
- Euro in it-IT with 2 decimals; percentages ×100 with 1 decimal.

## 4. Heuristic engine (generateRichPlan)
- Weights: sales 0.22, margin 0.18, scontrini 0.15, seasonality 0.12, themeAffinity 0.18, roleBoost 0.05, recencyPenalty 0.20, saturationPenalty 0.25. Presets volume, margin, seasonal, rotation (values in `legacy/src/ai/engine.js`).
- All promos of the channel by start date; `usage[fc]` carries over. Per reparto, salesNorm, marginNorm, psNorm = value ÷ max in the reparto.
- Seasonality: month of dataInizio; qStart 1/4/8 for Q1/Q2/Q3; monthInQ = clamp(month − qStart, 0, 3); w_i = exp(−0.7(i − monthInQ)²); score = min(1, 4 Σ (m_i/Σm)(w_i/Σw)).
- Theme affinity against the section text: keyword themes (+0.6, first match per theme) and words over 3 letters found in the family name (+0.2), capped at 1. Keywords in engine.js.
- Role: RT1 √sales; RT3 1 − |sales − 0.5|·1.2; else 0.7·sales. Recency: 0.6 if ultima, +0.3 if penultima, + min(nVol/8, 0.4).
- score = ws·sales + wm·margin + wsc·ps + wse·season + wt·aff + wr·role − wrec·recency − wsat·min(usage/4, 1).
- Allocation per section, per reparto with budget: candidates with v > 0 by score; maxPerFamily = max(2, min(5, ceil(0.3·budget))); desired 4 if s > 0.55, 3 > 0.42, 2 > 0.28, else 1; prod = max(1, min(desired, maxPerFamily, left, left − reserve)), reserve = min(2, candidates left). Card if cardLeft > 0 and psNorm > 0.2: max(1, round(prod·min(1, 0.9 psNorm))), ≤ prod, ≤ cardLeft.
- Confidence = clamp(0.4 + 0.4 min(1, 4 max(0, s − alt1)) + 0.2 min(1, 2 max(0, s)), 0.3, 0.99). Reasons and warnings (already in a flyer, nVol ≥ 6, low sales). Impact: revenue v/365·11·(1.15 + 0.6 aff + 0.4 season)·prod; card prob min(0.95, 12 ps + 0.2).
- Applying a plan replaced the selections of every promo of the channel (a bug: manual work lost).

## 5. Claude plan (POST /api/ai/plan)
One call per promo with the top 10 candidates per section × reparto and the locked selections; structured output `{picks[{fc, sectionKey, prodCount, cardCount, score, confidence, reasons, warning, impact}], insight}`; the client clamps every pick to the remaining budget. In the MIA app this becomes MIA Assistant with a read tool on the grid.

## 6. Volantini
PDF flyers uploaded, split in 3-page chunks and read by Claude (articles, price, brand, faro/doppio/cover highlight, Fidelity, supplier zones), matched to the product catalogue by trigram similarity, the rest classified by Claude into ECR reparto/famiglia, reviewed by a person, exported to Excel. Postgres tables `volantini`, `volantino_file_chunk`, `volantino_zone`, `volantino_articoli`, `ecr_albero`, `catalogo_prodotti`. Channels Mercatò, Mercatò Local, Mercatò Big, Mercatò Extra. It is a separate application with a database of its own: outside the MIA Kit's rules (decision pending, docs/plan.md).

## 7. Known bugs not to carry over
"NA" sections shown in the header; "Alta confidenza" labelled ≥80% but filtered at 0.75; V2's card stepper with no maximum; top-K 8/10/15 in three places; an AI apply wiping manual selections of other promos.
