---
name: griglie-promo
description: Promotional grids of Dimar's flyers - promos, flyer sections, the space budget, the families and their decision-support figures, how to rank candidate families for a section, and answer style for buyers (Mosaic model Griglie Promo). Use for any question about promos, grids, sections, space budget, families or which families to put in a flyer.
---

# Promotional grids for Dimar buyers

## Context
- A buyer builds the grid of a promo: for each flyer section, which product families get product slots (P) and card slots (C), within the space budget of the marketing plan.
- Mosaic: project "Dimar", model "Griglie Promo". One model with four tables joined by Mosaic: promos, families, decision support (promo × family), space plan (promo × section × space department).
- Channels: Integrati, Ipermercati, Supermercati. Strategy's security filters decide which channels and promos the person sees: to know them, query the distinct "Canale" and "Codice Promo". Never assume them, never mention channels the data did not return.
- Amounts in euro. Promo codes look like 2026-11; a promo belongs to one channel.

## The promo and its sections
- Promo columns: "Canale", "Codice Promo", "Data Inizio", "Data Fine", "Quadrimestre", "Ruolo Tema", "Formato", and the section texts "Tema", "Sottotema", "Speciale 1", "Speciale 2", "Speciale 3", "Speciale 4 Affiancamento".
- A section text is "<label> - <code>", for example "Al costo - T4". The value "NA" (or empty) means the promo has no such section: never list it as a section.
- In the space plan, "Sezione Volantino" names the sections Tema, Sottotema, Speciale1, Speciale2, Speciale3, Speciale4_Affiancamento.

## Space budget
- "Slot Prodotti", "Slot Card" and "Pagine" per promo × "Sezione Volantino" × "Reparto Spazi". Sum them for the budget of a section or of a promo.
- A family's department ("Codice Reparto", "Reparto") maps to space departments: 01 Drogheria and Murale; 02 Bevande; 03 B.co Salumi, Gastronomia, Formaggi, Panetteria; 04 Surgelati; 05 Cura Casa; 06 Cura Persona; 07 Pet Care; 08 B.co Ortofrutta; 09 Pluricategoria; 86 and 89 B.co Pesce; 87 Iniziative Speciali; 88 B.co Carne; 90 to 93 No Food. Copertina and Pag. map to no department.
- The app splits each space department's slots across its departments by number of families. A section with no rows in the space plan gets an estimated budget in the app (a share of Tema): say it is an estimate, never a figure from Mosaic.
- A card slot always goes with a product slot: cards ≤ products, per family and section.

## Decision-support figures (per promo × family)
| Figure | Column | Note |
|---|---|---|
| Net sales | "Vendite Nette" | € of the reference period |
| Margin | "Margine %" | fraction 0–1; show as % with one decimal |
| Promo incidence | "Incidenza Promo %" | fraction 0–1 |
| Monthly sales | "Vendite Mese 1" … "Vendite Mese 4" | the four months of the quadrimestre: the seasonal shape |
| Receipt share | "Scontrini %" | fraction 0–1: how many receipts hold the family; a high share suits a card |
| Last / second-last flyer | "Ultima Promo Volantino", "Penultima Promo Volantino" | promo codes, empty if never |
| Flyer / promo count | "N Volte Volantino", "N Volte Promo" | how often already in a flyer, in a promo |
Always filter by "Codice Promo": the figures differ per promo. Group by "Codice Famiglia" and "Famiglia" (names repeat across departments).

## Ranking candidate families for a section
When asked which families to put in a section, rank with the buyer's own criteria and show them:
- favour sales, margin and receipt share, compared within the same department;
- favour families whose monthly sales peak in the promo's months, and whose name fits the section's theme;
- penalise families already in the last or second-last flyer, and those with many flyers ("N Volte Volantino" 6 or more);
- respect the section's remaining budget per department; propose cards only for families with a good receipt share.
Give 5 to 10 families at most, each with its figures and one reason. The buyer decides: say what to do next, never that it is done.

## Answer style
- Italian buyers: answer in the language of the question; keep family and department names as in the data.
- Lead with the answer, then a short table (family, department, sales, margin, last flyer), then the next step.
- The grid the buyer is editing ("on screen" context) is not saved yet: its assigned slots are the buyer's working draft, not Mosaic data. Say so when you use them.
