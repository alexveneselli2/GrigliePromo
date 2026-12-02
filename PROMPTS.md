# Prompts for Claude Code

Paste one prompt at a time, in order. Start each step in a fresh conversation (/clear): CLAUDE.md, docs/ and the code carry the context. When Claude Code proposes a plan, read it before you accept. Each step ends with the kit-harvest skill; then commit.

Everyone signs in with Strategy (OAuth through Strategy Library, with the company SSO); nobody uses Strategy API keys (decisions D-001 and D-011 in docs/findings.md). Scripts that act as a test user (ask, eval, the mosaic CLI) use that user's stored login: `npm run login -- --user <id>` once per user, then automatic refresh, with the refresh token in the macOS Keychain (decision D-002).

Since kit v3.1 the template code for the shared layers is already in the pack (CLAUDE.md, Layout): P0 and P1 configure and verify it, and the other steps build on it. Since v3.2 the template works on any Mosaic model (D-013): the pack ships the reference app on the Veneselli Fashion model, and step PM moves it to yours. Since v3.3 the shell, MIA Assistant, the eval runner and email through Strategy are template code too (D-016): P2 and P3 configure and measure, P4 writes only the app's pages, P6 only the app's actions. Kit v0.4 adds email test mode and the write-back, which P6 configures, and files on a persistent disk, which P8 sets up (D-017 to D-019). The "Earlier runs" column says what Sprint 0 (the reference app), mia-gdo (the second app, H4) and the Claims Desk (the third, which made kit v0.4) found at each step.

| Step | Result | Hypotheses | Effort | Earlier runs |
|---|---|---|---|---|
| P0 Setup | Template installed and checked, settings in place | | ¼ day | Sprint 0 F-014; mia-gdo G0, 44 min of which 34 waiting on iCloud (F-041); Claims Desk I0, 6 min |
| PM Your Mosaic model (optional) | The app's config, test users, identity question, domain skill and first golden questions on another model | H1, H4 | ½–1 day | mia-gdo G1, 15 min (hq only); Claims Desk I1, 18 min (hq only) |
| P1 Strategy login | The probe on your environment; every test user signs in and passes the identity check; scripts use a stored login | H1 with a real login | ½ day | Sprint 0: H1 passed (F-040); mia-gdo G2, 10 min; Claims Desk I2, 4 min |
| P2 MIA Assistant | MIA Assistant set up for the app and answering in the terminal and in the app's panel | | ½ day | mia-gdo G3, 22 min (F-052–F-055); Claims Desk I3, 17 min (F-077–F-080) |
| P3 Evals | Golden questions through MIA Assistant, with the report | H1, H2, H5 | ½–1 day | mia-gdo G6: H2 100%, H5 13–15 s (F-063); Claims Desk I7, 12 min: H2 80% then 100%, H5 11.8 s (F-085) |
| P4 The app's pages | The app's own pages in the shell, with figures straight from Mosaic | | 1 day | Sprint 0 D-005, D-006, F-030; mia-gdo G4, 18 min (F-057); Claims Desk I4, 54 min (F-081, F-082) |
| P5 Strategy login | Merged into P1 | | | |
| P6 Actions and email | The app's actions, proposed by MIA Assistant and approved in the UI; email through Strategy, in test mode while needed; the write-back, if the app has a table for it | H3 | ½–1 day | H3 passed on all three apps (F-029, F-060); email sent by Strategy (F-068); Claims Desk I5 and I6, 23 and 9 min, which built test mode and the write-back |
| P7 Kit write-up | Template, skills, playbook; another model | H4 | 1–2 days | mia-gdo and the Claims Desk are the second and third models; their harvests made kit v3.3 and v0.4 |
| P8 Hosted demo on Render | The same app on a public HTTPS address, for demos only, its files on a persistent disk | | ¼ day | Sprint 0: D-007, F-031–F-034; Claims Desk I8 part A, 3 min, which built the data folder |

P0–P3 are the core: a few days, and enough to decide whether the approach holds on your environment. PM is for an app on a model other than the reference one: run P0, then part A of P1 (the probe, which needs no model), then PM, then parts B and C of P1 with your own test users. P8 is optional: run it when people away from your computer need to try the app.

---

## P0 Setup

```text
Read CLAUDE.md and docs/brief.md. The template code is already here: do not rewrite it.

1. Run npm install and npm run check, and show me the result.
2. Explain in a few lines what the template covers (CLAUDE.md, Layout) and what this app will add.
3. Check that .gitignore keeps .env.local and var/ out of git, and that .claude/settings.json keeps .env.local out of your reach, in this folder and any subfolder.
4. If this folder is inside iCloud Drive or another synced folder (for example ~/Documents with "Desktop & Documents" on), keep node_modules local before the first check: rm -rf node_modules, mkdir node_modules, xattr -w 'com.apple.fileprovider.ignore#P' 1 node_modules, then npm ci (F-041). Do the same for .git and var/ before git init and the first run. To move a folder that already exists out of the sync (.git above all), make the new folder, mark it, copy the old one's items with `/*` (never `<old>/.`, which copies the old folder's own attributes and drops the mark), then check the mark on all three folders with `xattr -l` (F-157).

Done when npm run check passes.
```

## PM Your Mosaic model (optional)

Skip this step to build the reference app on the Veneselli Fashion model. Prerequisites: P0 done, and part A of P1 (`npm run probe`) shows that this environment's login behaves as in Sprint 0.

An app that reads no Mosaic model, only Strategy's metadata or other Library REST calls (kit v0.6, F-158): the mia-new-app skill's "An app without a Mosaic model" and the strategy-rest-api skill replace points 2 to 4 below; the identity check and `npm run login` then take the user from Library.

```text
Use the mia-new-app skill. Plan this step and wait for my OK. Goal: the app on the Mosaic model I name, changing only the app's four places (src/app.config.ts, src/app/ and its own files in public/, the domain skill, evals/golden-questions.yaml) and the "This app" section of CLAUDE.md.

Project: <project>. Model: <model>. Test users: <id> = <Strategy login> (no security filter), <id> = <login> (<filter> = <value>), <id> = <login> (<filter> = <value>). The app is for <who> and answers questions such as <two or three examples>.

1. Note the start time. Set the app identity in src/app.config.ts, with a new keychainService.
2. I run npm run login -- --user <id> for each test user. Then run npm run discover -- --list and npm run discover, and tell me what the semantics say: grain, keys, dates, metrics, column differences between users.
3. Propose the metric for the identity question; after my OK run npm run discover -- --metric "<metric>" and start evals/golden-questions.yaml from the draft.
4. Remove the reference app's files, write the domain skill from the skill's template and 5 golden questions with reference SQL run as their user.
5. Rewrite docs/brief.md and the "This app" section of CLAUDE.md for this app.

Done when npm run check passes and npm run login -- --status prints ok for every test user. Record the elapsed time and every change you had to make outside the four places in docs/findings.md: each one is a gap in the kit (H4).
```

## P1 Strategy login and identity check

```text
Use the strategy-mcp-auth skill. Goal: on this Strategy environment, real users sign in with their Strategy identity (Strategy Library brings the customer's SSO), and every Mosaic call carries their own access token. The login code is in the template (src/mosaic/oauth.ts, src/web/server.ts): verify it, change it only if this environment behaves differently, and say so in the findings.

Part A, probe, with no credentials:
1. Run npm run probe. Compare the result with findings F-010 to F-013 and F-017 (Sprint 0, studio.strategy.com) and write any difference in docs/findings.md with the evidence.
2. Run npm run probe -- --callback: the probe registers no client, and this checks with no login whether Library accepts the callback built from PORT (F-090).
3. Do not register a client or start a login. Stop and wait for my OK.

Part B, the login:
1. I run npm run dev and open http://127.0.0.1:3000 (127.0.0.1, not localhost: F-016). The welcome page's "Log in with Strategy Mosaic" button starts the Strategy login; the callback is the app's root (F-017).
2. I sign in as each test user (reference app: mia.hq, mia.roma, mia.milano) in separate browser sessions (another browser or profile: Library keeps the first user signed in) and open the identity check page (/check) each time. The totals of the identity question (X01) must differ and match evals/golden-questions.yaml. That is H1 with a real login.
3. If the login stops on Library's redirect_uri error, or the client must be registered by hand, stop and write exactly what to ask the administrator.

Part C, stored login for scripts (D-002, macOS only):
1. I run npm run login -- --user <id> for each test user (reference app: hq, roma, milano). If PM already stored them, skip this.
2. Done when npm run login -- --status prints ok for each test user, from a new terminal, and npm run mosaic -- --user <a filtered user> --semantics lists the model's columns.

Record the outcome in findings, and the status of H1 in docs/brief.md.
```

## P2 MIA Assistant

```text
Plan this step and wait for my OK. Goal: MIA Assistant set up for this app, answering in the language of the question (D-004), from the terminal and in the app's panel. The wiring is in the template (src/agent/: assistant.ts, prompts.ts, chat.ts): configure it, do not rewrite it.

Prerequisites: ANTHROPIC_API_KEY in .env.local (I add it; never ask me for it), and a stored login for each test user you run as (npm run login -- --status; D-002).

1. In src/app.config.ts, `assistant`: the persona and tone for this app's users, three or four sample questions per language (from docs/brief.md), and the subagents, each with a description and a focus. Start with one subagent; add one only for a kind of analysis the questions really split into. Everything else stays generic: no name of the model, its columns or its data in src/agent/ (npm run check tests it).
2. If the agents need dates or a reference period, add sessionContext to src/app/module.ts: read once per session with the user's token, facts only, never permissions.
3. Check the domain skill has a section "What each answer must hold": a fast orchestrator answers short without it (F-063).
4. Run npm run ask -- --user <id> "<question>" for the demo questions as two filtered test users (reference app: --user roma "Why is my store below November in December?"). Show me the answers, the SQL, cost and time, and the tools and skills in the init message.
5. Start npm run dev, sign in, and ask the same question in the MIA Assistant panel.

Done when the demo questions in evals/golden-questions.yaml (reference app: R01–R03) come out right, and the init message lists only the Mosaic tools, the "mia" tools, Agent (`Task` in the init) and Skill, and the app's runtime skills.
```

## P3 Evals

```text
Goal: measure H1, H2 and H5 with npm run eval (scripts/eval.ts, in the template), on evals/golden-questions.yaml.

Prerequisite: stored logins for every test user (npm run login -- --status; D-002). Two scripts cannot run at once as one test user (F-062). Each question opens Mosaic connections of its own: many runs in a short time can hit Strategy's limit of interactive sessions per user and project, which then refuses that user's queries for several minutes, Strategy's own clients included (F-235). Space out full runs, and run them when nobody needs the account.

1. npm run eval -- --truth-only: each question's SQL as its user, with no model. A mismatch means the data or the permissions changed: report it and fix the golden file only if the data really changed.
2. npm run eval -- --label baseline: every question through MIA Assistant. Read the report in evals/reports/: H1 = runs tagged identity (must be 100%); H2 = pass rate (at least 90%); H5 = median cost and duration (at most $0.20 and 20 s).
3. Improve the domain skill and the persona (never the expected values) until H1 and H2 pass or you can explain each failure. Run again with a new --label each time. Log every rule you add in the right skill and in findings.
4. When the answers quote real customer data (names, amounts), keep the reports out of git (`evals/reports/20*` in .gitignore) and put only the figures of the result in findings; a speed report with times only can be committed (CS-D-016).

If H5 fails on time: the orchestrator already answers simple questions itself (F-063). Next, measure claude-haiku-5-5 for the subagents (MIA_ANALYST_MODEL).
```

## P4 The app's pages

```text
Use the mia-ui skill. Plan this step and wait for my OK. Goal: the app's own pages in the kit's shell: fixed views that query Mosaic directly, next to MIA Assistant's panel. The shell is template code (public/index.html, public/assets/shell.js): do not change it. The app's pages are public/assets/views.js and views.css, which replace the kit's starter page.

1. Propose the pages from docs/brief.md: the sections in the sidebar, the record pages that open as tabs (a store, a client, an item…), and for each the figures it shows. Wait for my OK.
2. The app's routes go in src/app/module.ts, through h.api and h.asUser. Fixed views query Mosaic with the user's token and no model (D-005, F-024): every figure keeps its SQL through h.queries and shows it under "Source" (rule 8), and column names follow the session's semantics (F-033).
3. In views.js, register the views in Shell (sections, records, views), what each page tells MIA Assistant (Shell.context: context, never a permission, D-005) and, if the app has records, Shell.search. Keep the call to Shell.start() at the end.
4. Every string in app.config.ts, in each language (D-004), the shell's own strings included (test/ui-strings.test.ts). Styles only in views.css, on the tokens and blocks of app.css.
5. Kit v0.5.1 (mia-ui): a record's key facts as `.facts` with its AI actions in `.ai-row`; a list's figures as `.figures`, with Group by and Export where people work through it; History as a table (history-table.js) for a versioned record. If the app has two modules, give each module's sections a `group` and the module its `Shell.groups` entry. A choice a person should find again (the period a page opens on) is a preference (`prefs` in the app module). Choose the `effects` level with me: on, "subtle" or off.

Done when I can sign in as a filtered test user (reference app: mia.roma), see that user's figures on the page with their SQL, open a record in a tab, ask the demo questions in one conversation from the panel, and you show me how you verified that no token reaches the browser.
```

## P5 Strategy login

Merged into P1 (decision D-001): the Strategy login is how every app user signs in, from the start.

## P6 Actions with approval, and email

```text
Plan this step and wait for my OK. Goal: the app's actions with human approval (H3), on the kit's generic approvals (src/approvals/, D-012), email through Strategy (D-015) and, if the app has a table for it, the write-back (D-018).

Part A, email, which the kit already has:
1. With MIA_EMAIL_DELIVERY=simulated, on the starter page or by asking MIA Assistant "email me a short summary of …": a draft appears in Approvals; I approve it; show me the line in var/outbox.jsonl.
2. I run npm run library-probe -- --user <id>, then with --try-email. If the test email arrives, I set MIA_EMAIL_DELIVERY=strategy and restart, and approve one email from the app ("Approve and send"). Show me the Library calls in the audit: method, path, status, no token.
3. Test mode (D-017): I set MIA_EMAIL_TEST_TO_ME=true and restart. Every approved email now goes only to me, whatever its recipients, with "[TEST]" before the subject and the intended recipients on its first line; the button says "Approve and send a test to me". Show me one in my inbox and its audit line. Keep it on while the recipients are not Strategy users, and for demos.
4. If the app must write to colleagues, I give you their names: find their Strategy IDs with npm run library-probe -- --user <id> --find <name> and add them under email.recipients in src/app.config.ts, with a label per language.

Part B, the app's own action:
1. In src/app/module.ts, the action: its labels in the app's languages, its editable fields (and `clearable`, those a person may empty), and onEdit if an edit must be checked against the record (it gets the whole draft and may give it a new title). If approving it should send an email, give it email(draft). Reference app: "client-message", subject 200 and body 2000 characters.
2. Its "mia" tool for MIA Assistant, defined with ProposalTool (src/approvals/tool.ts) and returned by tools in the app module: its prepare step reads the facts again with the session's own token and returns nothing when the record is not visible to this user, so no draft is saved. At most 5 drafts per request.
3. The domain skill says when to propose it, following the app's business rules (reference app: the clienteling rules in kpi-fashion). A tool that drafts from the person's own words checks the draft against them (ToolDeps.message()), not against the model's copy (F-099). A recipient that only the app's own action may use (a summary checked against its data) gets `offerToAssistant: false` in email.recipients, so propose_email never offers it.
4. H3, 3 of 3: drafts created; one approved and in the outbox; one rejected and not in it. Add tests for the prepare step, and record the evidence in findings.

Part C, the write-back (optional: only if the customer's database has a table for the app's rows, which the Mosaic model reads live). I add DATABASE_URL to .env.local myself; never ask me for it. If the table is not in the main model's source, it needs a live model of its own, and the app reads a model built in Mosaic from both (F-102, F-105; mia-new-app, "When the app writes"). For records people edit, keep every version (versioned-table.sql, src/writeback/versioned.ts), and save the person's own edit in one click (mia-ui, "Saving, speed and testing").
1. Read the table's columns and comments from its schema, not from the database. The action declares writeBack in src/app/module.ts (src/writeback/writeback.ts): table, the columns it may write, the key column (the draft's id), row (or rows, for a draft that decides several items) from the approved draft and the approver, and readBack, the Mosaic SQL that finds the row by its key.
2. Run npm run db-role -- --table <table>: may the database user create a role that can only insert there? If it may not, record a kit question: a pilot needs an insert-only account from the customer.
3. As a test user, I approve one draft: the row is written before the email, Approvals says "Saved" (the audit records when Mosaic sees it), approving again writes nothing, and nothing secret is in the data folder or the audit. Show me the read-back query and its delay.
4. If the app reads its own rows back (a decision already taken, a page mark), it reads them through Mosaic with the user's token, never from the database.
5. A refused row: the action's onRefused puts it in the person's words (a save that lost a race to another: "Changed by … at …: reload"), the audit keeping the database's message; onApproved keeps the pages' cache ahead of Mosaic. Test both on test/fake-database.ts.
6. Kit v0.5.1 (mia-new-app): a draft that saves several records at once (a save-all, a confirmation) uses `versionedManyTarget`, all or none; declare `oneRoot`; a rule on saving (only a record's owner) is checked again at approval inside the target and refused with `Refusal.status` 403.
```

## P7 Kit write-up and another model

```text
Use the kit-harvest skill on the whole repo.

1. Write docs/kit.md: which template files stayed as they were, which you had to change and why, which app files could become template; the skills worth keeping (build-time and runtime) and what to change in them; a delivery playbook draft (customer prerequisites in Strategy, the hosted callback registration and its check, steps, effort per step from the step log); open questions for Strategy.
2. H4: list the other certified models in the environment (npm run discover -- --list) and let me pick one. In a copy of the repository, run step PM on that model (mia-new-app skill), then P2 for MIA Assistant. Stop when 5 golden questions pass. Record the elapsed time and anything you had to change outside the app's four places: each one is a gap in the kit. (mia-gdo did this on 30 Oct 2026, and its gaps made kit v3.3; the Claims Desk on 4–6 Nov 2026, and its gaps and features made kit v0.4.)
```

## P8 Hosted demo on Render

> **GrigliePromo: do not run this step (D-047).** This repository is connected to a Render service that must never be synced or deployed. The app is hosted in Docker on the Ubuntu server (docker-deploy skill, docs/server-ubuntu.md).

```text
Use the render-deploy skill. Plan this step and wait for my OK. Goal: the same app on a public HTTPS address, for demos to people away from this computer (D-007). Demo only: synthetic data, no customer data. The hosted mode is already in the template (PUBLIC_URL in src/config.ts, trust proxy and /healthz in src/web/server.ts), and so are the callback check and the data folder (MIA_DATA_DIR, D-019).

1. Run npm run probe -- --callback https://<service>.onrender.com. If it is rejected (expected before an administrator acts, F-031), stop and write the request for the Strategy administrator: allow exactly https://<service>.onrender.com, NO trailing slash, in Workstation, Model Context Protocol section (F-032).
2. render.yaml from the skill's template: service name, PUBLIC_URL, region (frankfurt for demos in Europe; the database's region if the app writes back), a paid plan, health check, npm start; a disk at /var/data with MIA_DATA_DIR=/var/data, so drafts, outbox and audit survive deploys; MIA_EMAIL_DELIVERY and MIA_EMAIL_TEST_TO_ME; STRATEGY_BASE_URL, ANTHROPIC_API_KEY and, if the app writes back, DATABASE_URL (the Internal Database URL) with sync: false. I create the service and type the secrets in the Render dashboard; never ask me for them.
3. Ask me before pushing to GitHub; the repository must be private. Check git ls-files first: no .env.local, no var/.
4. After I deploy: I sign in on the hosted address as the unfiltered test user; you read the Render log with me. Every page and one MIA Assistant answer must work. If page queries fail with MOSAIC_SQL_COLUMN_NOT_FOUND, compare the session's semantics with the names the code sends (F-033).

5. I approve one draft on the hosted address, then trigger a redeploy: after it, I sign in again and the approved draft, its audit lines and the outbox are still there.

Done when npm run probe -- --callback <hosted URL> prints accepted, the identity check passes on the hosted address, and the data survives a redeploy. Record the evidence in findings, and the steps in the render-deploy skill if anything differs.
```

For the app's own users on a host their organisation runs, or on the computer whose browser signs in, instead of a Render demo: the docker-deploy skill (kit v0.5.2). It gives a ready-to-run image, a package made by `./package.sh` and installed, updated or rolled back by the operator with `./deploy.sh`, the same callback rules, and the secrets from an env file at run time. Before the first users, sign in, ask MIA Assistant and save once in the container (Q-16, passed on a Mac in the fourth app).

For one person on a Windows PC, with nothing to install: the desktop-app skill (kit v0.6). `npm run portable` builds, on a Mac with Docker (Colima), one .exe that unpacks itself and shows the app in a window of its own, on the loopback callback; PORTABLE.md is its README. It holds the builder's Claude API key: never send it to a customer. **It has never run on Windows:** run the skill's Windows checklist on a PC before anyone else uses it. The Strategy environment is chosen on the welcome page (F-224), so one package serves any environment.

A demo video for people who will not run the app: the demo-video skill (kit v0.6). The person signs in to the app in a scratch Chrome, and scripted scenes record what they see. Title cards and a build with ffmpeg make one MP4. A write guard and a vault keep the app's records as they were. Rehearse on a page harness first. Frames and videos show the customer's data: they stay out of git.
