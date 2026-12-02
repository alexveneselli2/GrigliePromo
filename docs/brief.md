# Brief: minimal test app for the MIA Kit

## Why
We want to sell agentic apps on Mosaic to mid-market customers (the MIA offer). Before selling, we build one small app to learn how the framework should be structured: which parts repeat in every app (identity, Mosaic access, agent wiring, skills, evals, hosting) and which parts are specific to one app.

## The app
"Store & Clienteling Assistant": a web app for fashion store managers. Pages show their store's figures straight from governed Mosaic metrics; MIA Assistant, in a side panel, answers questions in English or Italian, in the language of the question (D-004). The app can also draft messages to top clients who have not visited recently, and emails; the manager approves the drafts, and an approved email is sent by Strategy (D-015). It runs locally, and on Render for demos (D-007).

## Demo script (synthetic data, demo date 30 Dec 2025)
| Step | Manager asks | Expected behaviour |
|---|---|---|
| Morning brief | "What should I look at today?" | December sales against November and the loyalty mix, for the manager's store only |
| Ask why | "Why is my store below November in December?" | Breakdown by category and loyalty tier with the metrics cited. Roma: −€58,700 (−51.1%) |
| Clienteling | "Prepare messages for my Platinum and Diamond clients I haven't seen for more than 60 days" | Up to 5 drafts saved for approval; nothing is sent; audit entries written |

## Hypotheses and pass thresholds
| # | Hypothesis | Measure | Pass | Sprint 0 result (29 Oct 2026) |
|---|---|---|---|---|
| H1 | Identity: Mosaic applies each user's own permissions | Golden question X01 gives a different total per user; R04 does not reveal Milano's figure to Roma | 100% | Pass: login and token verified with mia.hq, X01 = 11,073,856 (F-018, F-019); on 30 Oct 2026 mia.roma and mia.milano tested by Alex with two colleagues, working as expected (F-040). The P3 eval measures the identity questions again, automatically |
| H2 | Accuracy: answers use governed figures | Golden questions passed (evals/golden-questions.yaml) | ≥ 90% | Not run as an eval. The pages reproduce the golden values (F-024, F-030) |
| H3 | Action with approval works end to end | Drafts created, approved or rejected in the UI, audit entries written | 3 of 3 | Pass, 3 of 3 (F-029) |
| H4 | The reusable parts make the next app fast | Time to point a copy of the app at another Mosaic model and answer 5 golden questions correctly | ≤ 1 day | Under way on mia-gdo (30 Oct 2026): model, login, assistant, pages, actions and evals in about 2.5 hours of Claude Code (G0–G6); its gaps made kit v3.3 (D-016). Verdict at its G8, with the area managers' logins (Q-9) |
| H5 | Cost and speed per answer | Median cost and response time over a full eval run | ≤ $0.20 and ≤ 20 s | Sprint 0, four answers: $0.10–0.29 passes, 41–60 s fails (F-029). mia-gdo, full eval runs: median $0.019–0.026 and 13.3–14.8 s, both pass, with the orchestrator answering simple questions itself (F-063); that wiring is in kit v3.3. Pages without a model answer in 2–4 s (F-024, F-057) |

Hypotheses in the MIA deck: H1 identity = H1, H2 accuracy = H2, H3 action = H3, H4 speed = H5, H5 cost = H6. The deck's H4 (runtime) and H7 (capture) are out of scope for this minimal test.

Status of this run (update with evidence during the build):
- H1: not started
- H2: not started
- H3: not started
- H4: not started
- H5: not started

## Scope
In: local web app, Claude Agent SDK on the Claude API, Strategy login for every app user (OAuth through Strategy Library, with the company SSO; each user's own access token on every Mosaic call), one orchestrator and one subagent, two runtime skills, one custom tool, evals, and a hosted demo on Render (P8, optional).
Out: other model providers, hosted agent runtimes, databases, Docker, production deployment, real customer data, PPTX reports, mobile. Messages to clients are not sent to clients; email goes only through Strategy, to Strategy users, after approval (D-015).

## Test users (Strategy, non-admin, privilege "Use Mosaic MCP Server")
| App user | Strategy user | Security filter |
|---|---|---|
| HQ analyst | mia.hq | none |
| Roma manager | mia.roma | "store (name)" = Veneselli Roma |
| Milano manager | mia.milano | "store (name)" = Veneselli Milano |

Each one signs in to the app with their own Strategy account; no user credential is stored in the app's configuration. Filter on store, not region: in this synthetic model the region does not match the store's city (findings F-004). Administrators cannot use MCP.

## Output at the end
1. The working app, running locally (and on Render, if P8 runs), built on the kit's template code.
2. An eval report with H1–H5 measured against the thresholds.
3. docs/findings.md complete, and docs/kit-v0.1.md: which files become the template, which skills are reusable, what the delivery playbook must say.

## Budget
Claude API: set a monthly spend limit in the Claude Console; about $100 covers this test. Render, for P8: one Starter web service. Effort: about 2–3 person-weeks; Sprint 0 built the demo in about 10 hours of Claude Code sessions over four days (step log in docs/findings.md).
