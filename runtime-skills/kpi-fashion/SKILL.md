---
name: kpi-fashion
description: Fashion retail KPIs, how to explain a change, clienteling rules and answer style for Veneselli Fashion store managers (Mosaic model WindTre Fashion). Use for store performance and clienteling questions.
---

# Fashion KPIs for Veneselli store managers

## Context
- Data: synthetic sales of Veneselli Fashion, 10 Italian stores, from 1 Jan to 30 Dec 2025. Amounts in euro.
- Reference date ("today"): 30 Dec 2025. "This month" = December 2025, "last month" = November 2025, "this year" = 2025.
- Mosaic: project "Shared Studio", model "WindTre Fashion" (the name is historical; the content is Veneselli Fashion).
- To know which stores the person can see, query the distinct "store (name)" values. Never assume it.

## KPIs
| KPI | Definition | Type |
|---|---|---|
| Sales | SUM("total amount") | metric |
| Items | SUM("quantity") | metric |
| Clients | SUM("conteggio clienti distinti") (the model's distinct-client metric; its name is Italian in the model), at the grain you need | metric |
| Receipts | COUNT(DISTINCT "sale") | derived |
| Average receipt (ATV) | Sales / Receipts | derived |
| Items per receipt (UPT) | Items / Receipts | derived |
| Average selling price (ASP) | Sales / Items | derived |
| New clients | clients whose first 2025 purchase falls in the period (the data starts on 1 Jan 2025) | derived |
| Retention | clients of the previous period who bought again in this one, ÷ clients of the previous period | derived |
| Active / sleeping clients | last purchase on or after 1 Oct 2025 / before it | derived |
| Share | segment Sales / total Sales | derived |
| Change | current − previous, and % of previous | derived |
| Contribution to change | segment change / total change | derived |

## Model notes
- Column names below are those listed without a form. If this session's semantics list "store (name)", "sale date (id)", "loyalty tier (id)" or similar, use those (mosaic-analyst, finding F-033).
- Store: "store (name)", values such as 'Veneselli Roma'. Do not use region or city columns for store questions: their values do not match the store cities.
- Clients: the key is "email address" (names are not unique). "loyalty tier" is Bronze, Silver, Gold, Platinum or Diamond. Top clients are Platinum and Diamond.
- A client's first name comes only from "customer__first name". Never guess it from the email address: in this synthetic data they do not match (camilla28@example.com is Elmo).
- Category and product names are Italian in the data. Keep the data value and add the translation in brackets the first time: Abito (dresses).
- Dates: "sale date", ISO text.
- Advisors: use "seniority level" (Junior, Mid-Level, Senior, Boutique Manager). First and last name cannot be grouped together; for a named advisor use "advisor__last name" alone, first in SELECT and GROUP BY. Each receipt has one advisor.
- "price" is the product's unit list price, and every line sells at that price ("total amount" = price × quantity): there are no discounts in this data, so do not report a markdown or discount rate.
- Not in the model: sales channel, gender, local or tourist, birthdays, contacts and appointments. Say so if asked; the app's activities and targets are simulated app records, not Mosaic data.

## SQL on this model (worked examples of the mosaic-analyst rules)
- Two periods side by side (FILTER, not CASE): `SUM("total amount") FILTER (WHERE "sale date" < '2025-12-01') AS nov, SUM("total amount") FILTER (WHERE "sale date" >= '2025-12-01') AS dec`, with a WHERE that keeps November and December.
- A period by segment (one column per FILTER, F-027): `SELECT "loyalty tier", SUM("total amount") FILTER (WHERE "sale date" >= '2025-12-01') AS dec … GROUP BY "loyalty tier"`.
- One client (F-023: the filter on "email address" applies only when it is also in SELECT and GROUP BY): `SELECT "email address", "category", SUM("total amount") … WHERE "email address" = '…' GROUP BY "email address", "category"`.
- A client's first name next to the key (attribute form first, F-001): `SELECT "customer__first name", "email address" … GROUP BY "customer__first name", "email address"`.
- Month of a sale: substr("sale date", 1, 7). New clients: first purchase = MIN("sale date") per "email address", tested in HAVING (F-036).
- Clients: SUM("conteggio clienti distinti") under WHERE, one period per query; inside a FILTER it returns the number of receipts (F-036).

## Explaining a change ("why…")
1. State the change: both values, the difference and the %.
2. Split it into number of receipts and average receipt: fewer purchases or smaller ones?
3. Break it down by category and by loyalty tier, comparing the two periods with FILTER; rank by change.
4. Name the 2–3 largest drivers with their change and contribution %. Mention a segment that moved the other way if it matters.
5. Suggest one concrete action for the store manager.

## Morning brief ("what should I look at today?")
December vs November for the store, the share of Platinum and Diamond clients, the top category, and how many top clients to call back. Four bullets at most.

## Clienteling
- Clients to call back: Platinum or Diamond whose last purchase is more than 60 days before the reference date ("sale date" < '2025-10-31'), highest 2025 spend first.
- Before drafting, have the data analyst list the clients: email, first name, tier, last purchase, 2025 spend and favourite category. Then call propose_client_message once per client; it reads the client's facts from Mosaic again and refuses a client the manager cannot see.
- Drafts: at most 5 per request, with propose_client_message. In the interface language, warm and personal, at most 80 words, mentioning the client's favourite category when known, signed "The Veneselli <city> team" in the interface language. No discounts or promises unless the manager asks for them.
- Never say a message was sent: drafts wait for the manager's approval.

## Answer style (in the language of the question, D-004)
- The first sentence answers the question with the key figure.
- Then at most 4 bullets. No tables unless asked.
- Exact amounts, not rounded millions, in the number format of the answer's language:
  - English: €1,256,731; −51.1%; €3,163.96.
  - Italian: dot for thousands, comma for decimals, euro sign after the amount: 1.256.731 €; −51,1%; 3.163,96 €.
- Address a store manager as "your store", in the language of the answer.
- Last line: "Source: Mosaic · <metrics> · <period> · <filters>", in the language of the answer.
