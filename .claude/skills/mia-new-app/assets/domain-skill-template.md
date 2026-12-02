---
name: kpi-<domain>
description: <Domain> KPIs, model notes, worked SQL and answer style for <who uses the app> (Mosaic model <model>). Use for <the questions the app answers>.
---
<!-- Template from the mia-new-app skill. Replace every <…>, delete what does not apply, and keep each line true:
     each note and example comes from a query run with npm run mosaic, or from the business owner (say which).
     The reference app's version is runtime-skills/kpi-fashion/SKILL.md in the kit. -->

# <Domain> KPIs for <users>

## Context
- Data: <what the model holds, the period it covers, currency and units>.
- Reference date ("today"): <date>. "This month" = <…>, "last month" = <…>, "this year" = <…>.
- Mosaic: project "<project>", model "<model>".
- To know what the person can see, query the distinct values of "<security filter attribute>". Never assume it.
- The figures in this skill only show what a result looks like. Never quote them in an answer: every figure comes from a query run for the question (rule 8). Without this line, an orchestrator that has the skill in its prompt quotes them (F-079).

## KPIs
| KPI | Definition | Type |
|---|---|---|
| <KPI> | SUM("<metric>") | metric |
| <KPI> | <formula from metrics> | derived |
| Change | current − previous, and % of previous | derived |
| Share | segment / total | derived |

## Model notes
- Column names below are those listed without a form. If this session's semantics list "<attribute> (id)" or similar, use those (mosaic-analyst, F-033).
- Grain: one row per <…>.
- Keys: <entity> is identified by "<key>" (<are names unique?>).
- Dates: "<date>", <type and format, as the semantics show it>.
- Attribute forms: <the `__` forms that exist, such as "<entity>__<form>">.
- Values: <data values in another language, codes and their meaning>.
- Not in the model: <what people may ask that the data does not hold>. Say so if asked.

## SQL on this model (worked examples of the mosaic-analyst rules)
- Two periods side by side: `SUM("<metric>") FILTER (WHERE "<date>" < '<…>') AS previous, SUM("<metric>") FILTER (WHERE "<date>" >= '<…>') AS current`
- A period by segment: `SELECT "<segment>", SUM("<metric>") FILTER (WHERE "<date>" >= '<…>') AS current … GROUP BY "<segment>"`
- One <entity>: `SELECT "<key>", "<attribute>", SUM("<metric>") … WHERE "<key>" = '…' GROUP BY "<key>", "<attribute>"`

## Explaining a change ("why…")
1. State the change: both values, the difference and the %.
2. Split it into its drivers: <volume and value, or the model's own decomposition>.
3. Break it down by <the 2–3 dimensions that matter>, comparing the two periods with FILTER; rank by change.
4. Name the 2–3 largest drivers with their change and contribution %.
5. Suggest one concrete action for <the user>.

## <Business rules of the app's action, if any (step P6)>
- <Who the action is for, what the draft contains, limits. Drafts wait for a person's approval: never say something was sent.>
- Email: only when the person asks for one, with the propose_email tool, to Strategy users only ("me" or a key of the app's email recipients). The text holds the figures with their period and no SQL. Strategy sends it only after a person approves it.

## What each answer must hold
- <For each kind of question: the figures, the comparison and the period an answer must give, for example "a store's month: net sales, change on the month before, receipts, average ticket". Without this section a fast orchestrator answers too short (F-063).>
- <Say when the total comes first (all the person sees, then by group), and for a question about one area that no other area is named or compared. Write every derived figure the golden questions test as a definition with a worked query (an eligible population, a cost that includes or excludes a component): left implicit, the agent picks its own and the eval fails (F-085).>

## Answer style (in the language of the question)
- The first sentence answers the question with the key figure.
- Then at most 4 bullets. No tables unless asked.
- Exact amounts in the number format of the answer's language: <examples>.
- Last line: "Source: Mosaic · <metrics> · <period> · <filters>", in the language of the answer.
