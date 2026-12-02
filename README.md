# MIA Kit: starter pack for Claude Code (v0.6)

A starting point for building a MIA app on Strategy Mosaic with Claude Code, on any Mosaic model. The pack holds working template code for the parts every MIA app shares: the Strategy login, access to Mosaic as the signed-in user, the identity check, the app shell with MIA Assistant, the approval of drafts, email through Strategy, the write-back of approved actions, the audit log, evals and the developer tools. Claude Code builds the rest, the app's own pages, domain knowledge and actions, from the prompts in PROMPTS.md, following the rules in CLAUDE.md and the skills in `.claude/skills/` and `runtime-skills/`.

The reference app is the Store & Clienteling Assistant, built in Sprint 0 (26–29 October 2026) on the synthetic Veneselli Fashion model. A second app, the Promo Flyer Monitor (mia-gdo, 30 October 2026), was built on kit v3.2 on another model (H4), and a third, the Claims Desk (mia-assicurazioni, 4–6 November 2026), on kit v3.3 on an insurance model: its run built the three features of v0.4. The fourth, the Account Health Desk (9–10 November 2026), was built on kit v0.4 on a live Customer Success model joined to Salesforce, and replaces a team's Excel sheet: what it needed and every app will want became v0.5. It then grew into the PSD Desk (10–11 November 2026), a suite of two modules on two Mosaic models, and its look and its saving became v0.5.1, its container v0.5.2. Two apps on v0.5.2 for the same customer became v0.6: MIA Lineage (26 November – 2 December 2026), which reads Strategy's metadata through the Library REST API with no Mosaic model and ships as a Windows package, and a proof of concept on the customer's wholesale orders in Mosaic, with its SSO. Everything they learned, about Strategy's login, the Mosaic SQL engine, MIA Assistant, email and hosting on Render, is in `docs/findings.md`; the template code comes from their repositories and passes the same kind of tests.

New to Claude Code or to the kit? Read the guide "Claude Code and the MIA Kit" first (v0.5, written for kit v0.5): its section 10 builds an app step by step, from an empty folder to a working app. What v0.5.1, v0.5.2 and v0.6 add is below and in PROMPTS.md (P0, PM, P3, P4, P6, P8), mia-ui, mia-new-app, docker-deploy, strategy-rest-api and desktop-app.

What the test answers (docs/brief.md): do identity and security filters hold end to end through Mosaic MCP, are the answers accurate, does an action with human approval work, how fast can a second app be built, what does an answer cost and how long does it take.

Left out on purpose: other model providers, hosted agent runtimes, a database of the app's own (its one write is the row an approved action adds to a table of the customer's database), production deployment at scale. Hosting: a demo on Render (step P8), or one Docker container, ready to run and installed with one command, on a host the organisation runs or on the computer whose browser signs in (docker-deploy skill, kit v0.5.2), or one .exe for a Windows PC, not yet run on Windows (desktop-app skill, kit v0.6).

## What changed in v0.6 (2 Dec 2026)
v0.6 is what two apps built on v0.5.2 for the same customer needed and every app will want (docs/findings.md D-045). MIA Lineage, the fifth app, reads no Mosaic model at all: it explores a Strategy project's metadata through the Library REST API. A proof of concept on the customer's wholesale orders, the sixth, ran on Mosaic with the customer's SSO. Every new hook is optional: an app on v0.5.2 that uses none of them behaves as before.
- **An app without a Mosaic model** (F-158, F-159). `mosaic` and `identityCheckQuestion` are optional in the app config.
  - The identity check, `npm run login` and the owner of drafts and preferences take the Strategy user ID from Library.
  - MIA Assistant runs with no Mosaic tools and no subagents, and answers from the app's own read-only "mia" tools.
  - The scripts, the evals and the template's tests work in both modes, and the email tests pass in an app with no `email` block.
- **The Library REST API for an app's own calls** (F-163, F-166, F-180, F-183).
  - `LibraryClient.metadata(method, path, { projectId, query, body, headers })`: one generic method, so the app's code holds every endpoint and the template names none. GET, POST, PUT and DELETE are supported.
  - It refuses escapes and dot segments in a path, and reads Library's errors at the answer's top level or in `errors[0]`.
  - The "mia" tools get the person's Library client (`ToolDeps.library()`), and their reads are cited as sources.
  - The strategy-rest-api skill: how to read the REST API in a MIA app, probe an environment and record fixtures.
- **The Strategy environment chosen in the app** (F-224).
  - A local app proposes STRATEGY_BASE_URL. The person may connect to another environment on the welcome page or from the account menu, and the app restarts itself on it.
  - The choice is kept in the data folder, with the addresses used before.
  - An app under PUBLIC_URL keeps its own environment, unchanged.
- **The top menu** (F-222, F-223, F-226, F-227).
  - `nav: "top"` in the app config puts the tabs on a bar of their own under the header, in an app with one module (with two or more the sidebar stays, since the module switcher lives there). The sidebar stays the default.
  - Approvals hides in an app with nothing to approve, under either menu.
  - `Shell.contextChanged()` covers a context that changes on the same page.
- **MIA Assistant's conversation folder ends with its session** (F-187, F-188). The folder holds the Agent SDK's transcripts. It is removed at sign-out, by a sweep once a session has been idle, and at start-up.
- **SSO environments** (F-160, F-161, F-232, F-233).
  - The callback check accepts a callback that Library hands on to the company's identity provider (SAML or OIDC). Before, it said "unclear".
  - `npm run login` prints the account's name.
  - The skill says that the token's lifetime is the environment's own, for example 20 minutes on a customer's environment.
- **A Strategy dashboard inside the app** (D-010, D-046, F-248).
  - `strategyDashboard: { url, name?, loginMode? }` in the app config, and a section whose view is the shell's `viewStrategyDashboard`.
  - The dashboard runs in an iframe on the person's own Library session, and the app passes it no token. The server offers it only on the environment the app signs in to.
  - With a company login, a small Library window reuses the SSO session first. The audit keeps the shape of that window's message, never a value.
  - Subscriptions and alerts from the page are not included.
- **Tables in MIA Assistant's answers** (F-242). A markdown table with its separator row is drawn as a small table that scrolls sideways inside the message, with its number columns right-aligned; a pipe Mosaic escaped inside a cell stays in the cell. Until the separator row arrives, the header shows as a line of code, as before.
- **A demo-video toolkit** (D-046, F-244 to F-246, F-249). The folder `demo-video/` and the demo-video skill record the real app in a scratch Chrome signed in as the person.
  - What is on screen: scripted scenes with a cursor, captions and a spotlight, and title cards.
  - The build with ffmpeg squeezes only the waits, and refuses a take sped up past its recorded pace.
  - A write guard aborts every write a scene does not allow.
  - A vault puts the app's records back after takes on real data.
  - It has its own `package.json` (playwright-core, ffmpeg-static, ffprobe-static), outside the app's dependencies. The app's own scenes and cards go in `src/app/video/`.
- **An action's own words when approved** (F-243). `ApprovalAction.approved` replaces the shell's generic "approved" on the card and in the toast, for example for a simulated request to another system.
- **A Windows package, never run on Windows yet** (D-041, D-044, F-229, F-230).
  - `npm run portable` builds one .exe on a Mac with Docker (Colima). It installs nothing, and shows the app in a window of its own with a title bar, menus, a tray icon and Ask MIA from anywhere.
  - Two other builds are available: an installer with the same window, or an installer that opens the browser.
  - The desktop-app skill gives the parts, the bridge contract, the build, the gotchas, and a checklist to run on a PC before anyone else uses it. PORTABLE.md is the package's README.
  - The exe holds the builder's Claude API key: never send it to a customer.
- **Engine rules and test support.**
  - mosaic-analyst says how to:
    - compare periods with a CTE per period (F-234);
    - read LAG's 0 on a first row (F-237);
    - rank with ROW_NUMBER (F-238);
    - write a missing period as `WHERE 1 = 0` (F-239);
    - stay within the client's 60 s limit (F-240);
    - take every derived figure from the SQL.
  - The fake Mosaic writes three decimals, as Mosaic does (F-236).
  - The mia-ui skill gains rules 8–11 (filtered lists, the shell's styles reaching an app's markup, links that carry their filters, actions on another system) and the top menu's patterns.
- **For an app on v0.5.2.**
  - Lay the template files over it, then add the shell's sixteen `env…` strings to `ui.<lang>`. test/ui-strings.test.ts lists them; the reference app's are in src/app.config.ts.
  - Nothing else is required.
  - For the top menu, in an app with one module, set `nav: "top"`.
  - An app that embeds a Strategy dashboard with its own code may move to the shell's. Remove its view, its Library-window code and its report route, keep `strategyDashboard` in its config, and add the twelve `strategy…` strings (mia-ui skill). The shell's names (`viewStrategyDashboard`, `strategyEmbed…`, `STRATEGY_EMBED_KEY`) and its route (`/api/embed/session`) do not clash with an app's own.
  - For a Windows package, copy portable/, scripts/portable.ts and PORTABLE.md. The app's name must hold no "&": the builder refuses it, since Windows' menus read it as an access key, and so the kit's reference app has never been built. Then set:
    - `DEFAULT_PORT` to the app's port;
    - its name in PORTABLE.md;
    - its letter in portable/icon.svg, then run `portable/make-icon.sh`.
- `npm run check` passes 437 tests on the reference app, and skips 2 that run only in an app without a Mosaic model (298 in v0.5.2). Findings: MIA Lineage's F-157 to F-231, D-028 to D-044 and Q-17 to Q-19; the wholesale POC's, renumbered F-232 to F-247, Q-20 and Q-21. This release is D-045, with D-046's three additions (F-248, F-249).
- Not in v0.6:
  - The shell's hooks for an element on every page and for MIA Assistant's answer on the page (F-247).
  - Ending the Mosaic MCP session after each script's query (F-235, Q-20).
  - The page harness and the step controller, kept by the apps that built them.
  - A run of the Windows package on Windows.
  - Strategy subscriptions.

## What changed in v0.5.2 (17 Nov 2026)
v0.5.2 is the fourth app's container, made ready to run and installed with one command, generic in the docker-deploy skill (docs/findings.md D-027). Nothing changes for an app that does not run in Docker.
- **The image, ready to run.** The settings that are not secrets are in the image: PORT, `MIA_LISTEN_HOST=0.0.0.0`, MIA_DATA_DIR=/data, and emails kept in the outbox with test mode on. The secrets (ANTHROPIC_API_KEY, DATABASE_URL) come from an env file at run time.
  - The data folder's starting files are one list in the Dockerfile, `SEED_FILES`. `docker-entrypoint.sh` copies them to /data once and never overwrites them.
  - The entrypoint stops with a message when STRATEGY_BASE_URL is missing or the data folder cannot be written, and warns when the API key is missing.
- **One image, two ways.**
  - On the computer whose browser signs in: `-p 127.0.0.1:3000:3000`, with the loopback callback that needs no administrator.
  - Hosted behind the organisation's proxy, with PUBLIC_URL.
  - `MIA_LISTEN_HOST` is new in src/config.ts (F-152). Inside a container the server must listen on all interfaces, or `-p` reaches nothing while Docker's health check still says healthy. The callback stays on 127.0.0.1.
- **The operator's one command.**
  - `./package.sh` makes the package from a commit: the committed source, the starting files and a VERSION file.
  - `./deploy.sh` builds the image, replaces the container, keeps the data in a named volume and keeps the version before; `./deploy.sh --rollback` goes back to it.
  - The app's name and an optional database name mapping are variables at the top of the scripts; DEPLOY.md opens with the operator's one page.
  - deploy.sh removes only the app's own old images, by the label `mia.app=<app>` that every build carries. It never removes another app's or another team's on a shared host (F-155).
  - When the new version does not start (`docker run` fails, or it is not healthy), deploy.sh shows why (its log, and Docker's message in start.log), removes it, and starts the version that ran before by itself. If that fails too, it says the app is down, and why (F-156).
- **Tested in the fourth app** (F-153):
  - Q-16 passed in a container on a Mac: a sign-in, a MIA Assistant turn, and a save visible in Mosaic.
  - Install, update and rollback ran with deploy.sh.
  - A database name that only a VPN's DNS knows does not resolve in Docker's virtual machine: `--add-host`, which deploy.sh adds from `DB_HOST` and `DB_IP`.
  - Docker on a Mac without Docker Desktop, whose licence a large company pays for: Colima. The skill says how.
- **Guard:** the generic test now scans the container's files (shell scripts, Dockerfiles, .dockerignore) and checks that the skill's scripts are executable (F-154).
- **For an app on v0.5.1.**
  - Nothing to change unless the app runs in Docker. `MIA_LISTEN_HOST` is optional, and is for a container only: never set it on a computer without one.
  - To run in Docker, copy the docker-deploy skill's six files (Dockerfile, docker-entrypoint.sh, .dockerignore, deploy.sh, package.sh, DEPLOY.md) to the app's root, then set:
    - `APP` at the top of deploy.sh and package.sh;
    - `SEED_FILES` in the Dockerfile, with one `!var/<file>` line per file in .dockerignore;
    - the Strategy environment, in the Dockerfile or in the env file;
    - `DB_HOST` and `DB_IP` if the database's name needs mapping.
  - Keep the scripts executable in git (100755).
  - An app that copied v0.5.1's Dockerfile replaces it: the new one listens on 0.0.0.0 inside the container and starts through the entrypoint.
- `npm run check` passes 298 tests on the reference app (293 in v0.5.1). Findings: F-152 to F-156, D-027; Q-16 answered for the run on the signing-in computer. This release is D-027.
- Not in v0.5.2:
  - a run of the ready-to-run image behind a proxy with PUBLIC_URL (the fourth app's hosted way is still to test);
  - Strategy subscriptions (F9, set aside).

## What changed in v0.5.1 (11 Nov 2026)
v0.5.1 is the second harvest of the fourth app. The Account Health Desk became the PSD Desk, a suite of two modules on two Mosaic models, with every save versioned. What it built after v0.5 is template code now, with its tests (docs/findings.md D-026). Its look was the request ("integrate it into the kit"). Every new hook is optional; what an app sees change is listed under "For an app on v0.5".
- **The shell's look and its parts** (UX batches 1–4: F-131, F-135 to F-137, F-139, F-143 to F-146):
  - **Modules.** Sections may carry a `group`; with two groups or more the sidebar shows a module switcher with a caption and a list (each module's icon, name, purpose and ⌥ key), that module's sections, and a shared block (Approvals, the audit log, the identity check, sections marked `shared`). The module follows the route; each module keeps its last page, its record tabs and its search hits; ⌥1…⌥9 switch. With one module the sidebar is exactly v0.5's (a test pins it).
  - **The sidebar** collapses to icons from a control at its foot, or with ⌘\ / Ctrl+\, remembered in the browser. Below 860 px, ☰ opens it as a sheet over the page: before, there was no navigation there.
  - **WCAG AA** (a fix, every app): darker secondary text (`--muted`), a darker fill behind white labels (`--accent-fill`, `--grad-fill`), input borders at 3:1, the eyebrow in `--accent-dark`. The brand orange stays for marks and accents. The welcome page keeps its look.
  - **Effects as a level:** the app config's `effects` is on (the default, unchanged), `"subtle"` (depth and feedback, no blur or glow; recommended for apps used all day) or `false` (flat). `prefers-reduced-motion` stops the motion.
  - **Building blocks** in app.css: `.figures` (a strip of figures, label over value, items that may filter; `.bar` for a count against a deadline), `.facts` (a record's key facts in one card, no value ever cut: the shell's `fitFacts` sizes the columns), `.ai-row` (MIA Assistant's actions on a record as one row of buttons), `.opt` (a column hidden when the main area is narrow), `.sticky-top`, Group by (`.grpby`, `tr.grp`).
  - **Export** of the list on screen: `exportButton`, `exportCsv` (UTF-8 with a BOM, the browser's list separator, formula-safe), one audit line per export with the page and the row count, never the data (`POST /api/audit/export`).
  - **One search:** ⌘K or Ctrl+K from anywhere; hits may carry a `section` heading and a `run` action; ↑↓ and Enter. `modKey` writes keys as the platform does.
  - **Quieter pages:** the Source line is one collapsed line with the page's read time ("Source: Mosaic · 1 query · 6 ms"); Approvals says "Saved" for an approved write-back, never the table or Mosaic's timing (the audit keeps both); a long draft has its actions at its top too; the identity check writes dates as the pages do.
  - **History as a table:** `public/assets/history-table.js` (When | What changed | By, one line per save, a line opens in place with "Restore this version").
- **Saving real records** (F-133, F-134): `versionedManyTarget` and `versionedRows` save several records in one draft, one version each, all or none (a save-all; a confirmation, values unchanged); `oneRoot` makes two first saves of one record a stale save; `Refusal.status` gives a rule refused at approval its status (403). The schema template adds the change kind, the one-root index, and a `<record>_versions` view with `is_current` and `is_week_start` (integers 1 or 0), the one object to map in Mosaic.
- **Each person's preferences:** `prefs` in the app module, each with its rule; the kit serves GET and PUT /api/prefs and the app's routes use `h.prefs(s)`. Kept per Strategy user ID in the data folder: a preference, never a scope.
- **MIA Assistant and evals:** a "mia" tool reads through the session's cache (`ToolDeps.cached`, F-141); a golden question's truth can come from the app's own code (`AppModule.goldenTruth`, F-148, merged by `truthCheckOf` in src/evals/golden.ts); the report gives H2 per model and per tag; the orchestrator writes counts and amounts in digits (F-149).
- **Several models ran on real Mosaic** (F-121). mosaic-analyst gets F-122 to F-127 (models of linked models: a column of one side keeps that side only, a metric filtered in HAVING, no COUNT(*) without GROUP BY, an expression over a form through a CTE), F-140 (two ID forms of one side) and F-147 (a version-level read on a view linked to another object).
- **Hosting:** the docker-deploy skill (one container on a host the organisation runs: Dockerfile, .dockerignore, the operator's DEPLOY.md), beside render-deploy. **A security fix for every hosted app:** the agents' child process no longer inherits the app's settings, DATABASE_URL included (F-151).
- **Guards and fixes:** `npm run check` skips Claude Code's worktrees (vitest.config.ts, F-120); the generic test looks for a one-word golden literal with its quotes (F-130) and scans more files; the fake table refuses duplicate seed keys; the shell's plain global names are renamed; new tests for the shell's names, the one-module sidebar and the shell's strings (F-150).
- **Recipes** (mia-new-app, mia-ui): a second module on a model of its own (name each model by its role); records owned by a person (a rule on saving, checked again at approval; guard the links that grant saving before a second user); preferences; a check of a model's text against facts in every unit the text may use; save-all, confirm, the flags view, History's order.
- **For an app on v0.5.**
  - Add the shell's strings to `appConfig.ui`, in each language; test/ui-strings.test.ts names the missing ones. Every app needs `sidebarCollapse`, `sidebarExpand` and `menu`; an app with a write-back `saved`; with two modules `moduleCaption`, `moduleKeys` and `switchModule`; a page that exports `export` and `exportDone`; `query` ("1 query") is optional. `savedTo`, `visibleAfter`, `waitingMosaic` and `notVisible` are no longer read.
  - Rename any top-level name in views.js that shell.js now declares: test/shell-globals.test.ts names them (a second `const` stops the page, F-118).
  - What every app sees change: the AA tokens, the collapse control at the sidebar's foot, ☰ below 860 px, ⌘K, the quiet Source line, "Saved" in Approvals, a long draft's top actions, the identity check's dates. Choose `effects` if the default does not suit the app.
  - Nothing to change for the agents' environment, the new hooks or the evals: they are optional or automatic.
- `npm run check` passes 293 tests on the reference app (225 in v0.5). Findings: the PSD Desk's kit findings F-119 to F-151, Q-11 to Q-16, the rows F1 to F10a of the table "H4 run: Account Health Desk"; this release is D-026.
- Not in v0.5.1: Strategy subscriptions (F9, v0.5.2); the owner rule as code (a recipe until the links that grant saving are guarded); figures.js, the PSD Desk's "stated in the source" check, as template; `Shell.background` after the first view (F-132); a git-ignored overlay of golden values (F-128). The versioned template's new SQL was run by the PSD Desk on PostgreSQL in its own form, not in the template's; a Docker container is untested for a signed-in session, a MIA Assistant turn and a save (Q-16).

## What changed in v0.5 (10 Nov 2026)
v0.5 is the Account Health Desk's harvest (its C10, docs/findings.md "C10: what kit v0.5 takes") and v0.4's leftovers, built as template code with their tests. Apps that save edits to real records, and every app's speed, gain the most.
- **The first page is faster** (F-103, F-109). One Mosaic set-up per session, started at sign-in while the browser loads the shell: the first page and the shell's own calls used to run it each, 4–8 s more on studio.strategy.com.
- **Saving real records.** An approval action can put a refused row in the person's words (`onRefused`: "Changed by … at …: reload", 409 for a lost race, the draft closed when it can never be written; the audit keeps the database's message) and act after an approval (`onApproved`, with the row written). `h.approve(s, id)` approves from the app's own route: a one-click save of the person's own edit in one request. Fields a person may empty (`clearable`); `onEdit` gets the whole draft and may give it a new title (D-022). Approvals draws the drafts again after a refusal (F-101). Versioned records: `src/writeback/versioned.ts` and mia-new-app's `assets/versioned-table.sql`, every save a complete new version, one child per version enforced by the database, so nobody overwrites anyone (no lost update).
- **Mosaic's text and time as written** (F-098, F-108, F-111). The table parser reads Mosaic's doubled backslashes as one. `src/mosaic/text.ts`: `exactSql` and `fromExact` read a free text exactly (line breaks, tabs, spaces at both ends, an empty text apart from a null), `isoTimestamp` reads Mosaic's zone-less timestamps as UTC, `utcStartOf(day)` and `utcLiteral` write TIMESTAMP literals.
- **Fast pages.** `h.cache(s)`, a read cache per session (one read for two requests at once, Refresh, a save applied before Mosaic shows it; never shared, never a token). `h.api(route, handler, { timed: true })` writes each route's time to the audit, cold for the first after sign-in. GET /api/app says whether approvals can write (`writeBack`), and `appInfo(h)` gets the helpers. The shell: `withAll`, `reloadData`, `loadInBackground` with `Shell.background`, `Shell.onKey`, `Shell.onDrafts`, `typing()`. `public/assets/typeahead.js`: typeahead over a whole list in the browser.
- **Testing without a Strategy login.** `test/fake-mosaic.ts`, a real MCP server that writes rows as Mosaic does and records whose token reached it; `test/fake-database.ts`, a write-back table with unique indexes, foreign keys, checks and a delay before Mosaic shows a row; mia-ui's harness recipe for the Browser pane, with a test session.
- **MIA Assistant and its tools.** `toolDeps()` builds the tools' dependencies: `drafts()` every draft, `pending()` now only the waiting ones (F-089), `message()` the person's message of the turn (F-099). Read-only "mia" tools, whose SQL joins the answer's sources, and several models per app (`extraModels`; F-102: tested on fakes only, a model built in Mosaic from both is the way when it can be, F-105). A message over the limit is refused with the limit (413), a page context is cut at a word, and `assistant.limits` raises both (F-100). Read tools have their own progress line (F-112); the log gives the answer's cost and the conversation's (F-114). `offerToAssistant: false` keeps a recipient, or propose_email itself, for the app's own actions; `adviseOn` takes a budget per call and an audit callback.
- **Email and people.** An action may send to Strategy users it knows by ID from its own records (`EmailOut.users`), named as intended in test mode; an email with no recipient at all is refused before Library is called. `LibraryClient.searchUsers(name)` and `h.library(s, route)` let a page link the people in the data to Strategy users. The top bar shows the signed-in person's name from Library.
- **Any language, any test user** (F-093, F-094). The language switch shows only the app's languages, none for an app with one; the template's tests name no language (`test/langs.ts`); a test user may be called "me".
- **Fixes.** The write-back's messages never carry the database's host, and a database that cannot be reached says so ("the database cannot be reached", `isUnreachable`; CS-F-030). The identity check page no longer runs off the window with a long SQL (F-117).
- **Skills and process.** mosaic-analyst: F-091, F-095, F-107, F-108, F-111, F-113 and F-115 (silent wrong figures). mia-ui: "Saving, speed and testing". mia-new-app: the callback check in step 1, the identity question on columns discovery listed, and "When the app writes, or replaces a sheet" (a live model for the written rows, versioned records, the importer recipe). PROMPTS.md: P1 part A runs `npm run probe -- --callback` (F-090), P3 keeps eval reports with customer data out of git (CS-D-016), P6 the new hooks. The reference app's footer reads "Created with MIA Kit. Empowered by {strategy}" (D-024).
- **For an app on v0.4.** Build ToolDeps with `toolDeps({ read, drafts, lang, message })`; a tool that wanted every draft from `pending()` now calls `drafts()`. Add the UI strings `progress.read` and `messageTooLong`. Remove `withAll` and `typing` from views.js if the app wrote its own: the shell has them now, and a second `const` stops the page.
- `npm run check` passes 225 tests on the reference app (184 in v0.4). Findings: the Account Health Desk's kit findings F-090 to F-118, its tables "H4 run: Account Health Desk" and "C10: what kit v0.5 takes"; this release is D-025.
- Not in v0.5: the several-models support run on Mosaic (it waits for an app that needs it); the importer as code (a recipe: each sheet differs); a write-back other than Postgres.

## What changed in v0.4 (6 Nov 2026)
v0.4 follows v3.3, which the CON International deck calls v0.3. From here the kit counts 0.x, and v1.0 will be the pilot-ready kit. The three new features come from the Claims Desk run (steps I5, I6 and I8 of its prompts), built as template code: every app gets them, off or simulated by default.
- **Email test mode** (D-017). `MIA_EMAIL_TEST_TO_ME=true` sends every approved email only to the person who approves it, whatever its recipients, with "[TEST]" before the subject and the intended recipients on its first line. Approvals says "Approve and send a test to me" and then who it was meant for. Use it while the recipients are not Strategy users yet, and in demos.
- **Write-back** (D-018, D-020). An approval action can declare `writeBack`: a table, the columns it may write and the key column, which holds the draft's id. Approving writes the draft's row (or rows, at most 500) with a parameterised `INSERT … ON CONFLICT DO NOTHING`, before the email; a retry never writes a second row, and the app reads the row back through Mosaic. Approvals shows "Saved in <table> · visible in Mosaic after N s", or "saved, email not sent" with "Send again". TLS follows `sslmode` in `DATABASE_URL`: `disable` off, `require` on without the certificate check, `verify-full` or none verified, and the audit says which at start (D-023). Off unless `DATABASE_URL` is set; `npm run db-role -- --table <table>` checks whether the database user can create an insert-only role. New dependency: `pg`.
- **Files on a disk** (D-019). `MIA_DATA_DIR` is the folder of every runtime file: approvals, outbox, audit, probe output (default `var/`). The render.yaml template mounts a persistent disk at `/var/data`, so drafts and the audit survive restarts and deploys; approvals.json is written through a temporary file and a rename, JSONL a whole line at a time. Sessions stay in memory: after a deploy people sign in again, and the hosted welcome page says so.
- **Look** (D-021). `ui.footer` in the app config puts a line at the foot of every page, the welcome page and the identity check included; `{strategy}` in it becomes the Strategy logo (`public/assets/strategy-logo.svg`, from Strategy's media kit). Errors get their own toast (`toast(text, "error")`). Wide tables scroll inside `.table-wrap` instead of losing their last columns, and `.nowrap` has its rule. The top bar's "today" can come from the app module's `appInfo()` (F-088).
- **MIA Assistant**: the agents no longer inherit ANTHROPIC_* or CLAUDE* variables from the process that starts them (F-078); the CLI's built-in plugins and bundled skills are off, and the init logs anything that is not the app's (F-077).
- **Skills**: mosaic-analyst gets the engine rules F-073 to F-076, F-081, F-083 and F-086 (two fact tables, whole-number averages, negated conditions, window functions, two-column FILTERs); the domain skill template of mia-new-app says that its figures are never quoted (F-079) and what each answer must hold (F-085); mia-ui and render-deploy describe the new parts.
- **From the Claims Desk's "Fix for kit v0.4" column**: the zip keeps files writable (F-072); `.claude/settings.json` denies `.env.local` in any subfolder; CLAUDE.md says the app's own tests go in `src/app/*.test.ts`; P0 gives the commands for a synced folder (F-041); P2 says that the init calls the Agent tool `Task`; P7's write-up is `docs/kit.md`.
- `npm run check` passes 184 tests. Findings: the Claims Desk's kit findings F-071 to F-089 and D-017 to D-021, and its table "H4 run: Claims Desk"; this release is D-022, and the write-back's TLS from sslmode D-023.
- Not in v0.4, taken by v0.5: `onEdit` given the whole draft and able to return a new title; a reload helper and a background load of the sections in the shell (every app writes its own today); `ToolDeps.pending()` named for what it returns (F-089).

## What changed in v3.3 (3 Nov 2026)
- **The app shell is in the kit.** `public/index.html` and `public/assets/shell.js` are the shell of Sprint 0 and mia-gdo, made generic: top bar with language switch and approvals bell, sidebar, record tabs, search, the MIA Assistant panel, approvals and audit. The app adds its pages in `public/assets/views.js` (and `views.css`), which register themselves in `Shell`. The kit ships a starter page for the reference app; P4 replaces it. The kit's old home page (`home.js`) is gone. This closes the frontend choice left open since v3.1: vanilla JS, shell apart from views.
- **MIA Assistant is in the kit.** `src/agent/` holds the Agent SDK wiring of mia-gdo (G3–G6): orchestrator with subagents from `appConfig.assistant`, the runtime skills and the model semantics in its prompt, the chat route with server-sent events, `npm run ask` and `npm run eval` with their report. The orchestrator answers simple questions itself, which brought the answer time under H5's 20 s on mia-gdo (F-063). P2 and P3 now configure and measure instead of writing.
- **Email through Strategy** (D-015, from Sprint 0 on 3 Nov). Every app gets an "Email" action: MIA Assistant drafts it with the `propose_email` tool (or the app does), a person checks it and clicks "Approve and send", and Strategy's own email service sends it, as the signed-in user, to Strategy users only: the person themself, and the users or groups named in `src/app.config.ts` (`email.recipients`). Nothing is sent before that click. `MIA_EMAIL_DELIVERY=simulated` (the default) writes approved emails to `var/outbox.jsonl` only. The starter page has a "Prepare a test email to me" button. `npm run library-probe` checks what the Library REST API lets a user do, and `--find <name>` lists Strategy users with their IDs. Free email addresses are not supported yet: Strategy's call for them failed on studio.strategy.com (F-067, F-069, Q-10).
- **From the mia-gdo run** (its "Fix for kit v3.3" rows, G0–G6): cookie names from `cookiePrefix`, so two apps run side by side on one computer (F-043); app names per language; `followBrowserLanguage`; the draft store reads its file on every operation; `onEdit` checks on draft edits; the engine rules F-047 and F-048 in mosaic-analyst; `ANTHROPIC_API_KEY=` uncommented in `.env.example`.
- **Look**: draft fields laid out as a grid with the message's line breaks kept; on a phone the assistant panel starts closed; Library calls readable in the audit.
- `npm run check` passes 159 tests, the genericity test now covers the shell too. Findings: Sprint 0's email findings join as F-064 to F-069, D-015 and Q-10; this release is D-016.

## What changed in v3.2.1 (30 Oct 2026)
- **The look of Sprint 0 after its restyle.** Kit v3.2 had shipped Sprint 0's styles from before the restyle of 30 October, so a new app looked flatter than the reference app. `public/assets/app.css` is now Sprint 0's current stylesheet: a soft warm canvas, white raised surfaces, rounder controls, layered shadows, with new tokens (`--canvas`, `--accent-soft`, `--shadow-sm` / `--shadow` / `--shadow-lg`, `--glow`, `--r` / `--r-sm`, `--grad-accent`, `--grad-dark`). The loyalty-tier badges stay in the reference app's own stylesheet.
- **Bug fixed:** v3.2's app.css set `--shadow: var(--shadow)`, a variable that refers to itself and so has no value: menus, search results and cards on hover had no shadow.
- **The kit's pages** follow: the welcome page takes Sprint 0's new cover and login button; the identity check page and the kit home page use the new tokens, with no change to their code.
- **mia-ui** lists the new tokens and how to use them; **kit-harvest** says that a change to app.css or the kit's pages is template, so the next app starts with the same look.
- No code or test changed: `npm run check` passes 105 of 105. The shell's JavaScript is still out of the kit (see "What is in the kit").

## What changed in v3.2 (30 Oct 2026)
- **Any Mosaic model.** The template names nothing of the reference app's model, data or users. An app lives in four places: `src/app.config.ts`, `src/app/` (with its own files in `public/`), its domain skill in `runtime-skills/`, and `evals/golden-questions.yaml`, plus the "This app" section of CLAUDE.md (decision D-013).
- **Two tests keep it so.** `test/app.test.ts` checks that the four places agree with each other; `test/generic.test.ts` fails when a name of the app slips into a template file. The template's own tests run on fixtures, so they pass on any model.
- **Step PM and the mia-new-app skill** set up the app on another model: app config, stored logins, discovery, identity question, domain skill, first golden questions. `npm run discover` reads the model as each test user and drafts the identity question.
- **mosaic-analyst** uses placeholders: its worked examples on the fashion model moved to kpi-fashion.
- A swap test on a fictitious model changed only the four places: `npm run check` passed and the app started. A real second model is still H4 (P7).

## What changed in v3.1 (30 Oct 2026)
- **Template code.** `src/`, `scripts/`, `public/` and `test/` now hold the shared layers, extracted from the Sprint 0 repository: `npm install`, then `npm run check` runs the type check and 84 tests with no network. P0 and P1 now configure and verify this code instead of writing it.
- **Generic approval.** Drafts carry an action and a payload chosen by the app, a person edits only the fields the action allows, and approving writes to the simulated outbox. Sprint 0's client-message drafts become one action among others (decision D-012).
- **UI.** The Strategy styles of Sprint 0 (`public/assets/app.css`), the welcome page, the identity check page in English and Italian, a kit home page with approvals and audit, and a new build-time skill, `mia-ui`, that describes the shell P4 builds.
- **H1 passed.** mia.roma and mia.milano exist, and the identity check works for both (F-040).

## What is in the kit, and what comes later
| Part | In the kit now (v0.6) | Coming later |
|---|---|---|
| Identity and login | Strategy login (OAuth with PKCE through Strategy Library and the company SSO), sessions, typed configuration, local and hosted modes, callback check, auth probe; the callback check on SSO environments, the Strategy environment chosen in the app (v0.6) | A client of its own per hosted app, if Strategy answers Q-1 and Q-6 that way |
| Access to Mosaic | MCP client with the user's token, Mosaic table parser, queries that keep their SQL, column names mapped to each session's semantics (F-033); exact texts and UTC timestamps (v0.5); several models per app, joined in code (v0.5; run on real Mosaic, v0.5.1); an app with no Mosaic model, on the Library REST API only, with `metadata()` for its own calls (v0.6) | Typed semantic query tools that build governed SQL from metrics, breakdowns, filters and period |
| Identity check and evals | Identity check page, golden-question loader and truth check, identity question drafted from the model, the eval runner with its report (`npm run eval`); a truth from the app's own code and H2 per model and per tag (v0.5.1) | A skill that drafts golden questions from the business owner's questions (eval-builder) |
| Another Mosaic model | Step PM with the mia-new-app skill, `npm run discover`, templates for the domain skill and the golden questions, app and genericity tests; a second app built on it (mia-gdo, H4) | H4's final measure, with the area managers' logins (Q-9) |
| UI | The app shell (top bar, sidebar, record tabs, search, MIA Assistant panel, approvals, audit), Strategy styles, welcome page, identity check page, a starter page, the `mia-ui` skill; view helpers and hooks, typeahead, a read cache per session and timed routes (v0.5); modules with a switcher, the sidebar's collapse and its sheet on narrow screens, WCAG AA, effects levels, the facts card, figure strips, Group by, Export, one search, History as a table, each person's preferences (v0.5.1); the top menu as an option, Approvals hidden when there is nothing to approve, a Strategy dashboard inside the app, tables in MIA Assistant's answers (v0.6) | A full mobile layout (below 860 px the sidebar opens as a sheet) |
| MIA Assistant | Agent SDK wiring, prompts from the app config, subagents, the chat route, `npm run ask`, a one-turn advice helper with its own budget (v0.5); read-only tools, the person's message for the tools (v0.5); tools on the person's Library client, the conversation folder removed with the session (v0.6) | A Haiku router; the spend cap per session rather than per answer (F-058) |
| Approvals | Generic drafts, edit, approve and reject API, outbox, the "mia" tool helper, the approvals view with "Approve and send"; the write-back: the rows of an approved draft into a table the app declares, read back through Mosaic (v0.4); onRefused, onApproved, one-click save with `h.approve`, versioned records (v0.5); several versions in one draft (save-all, confirm), one first version per record, `Refusal.status` (v0.5.1); an action's own words when approved (v0.6) | Validation and scope checks against the system of record, undo, systems of record other than Postgres |
| Email | The email action and `propose_email`, sent by Strategy (POST /api/emails) to Strategy users after approval, simulated by default, a test mode that sends only to the approver (v0.4), `npm run library-probe`; Strategy users known by ID and found by name (v0.5) | Free email addresses (Q-10); Strategy subscriptions that send a dashboard |
| Audit | Append-only audit log, each person's own trail, Library calls included | Cost and usage dashboard |
| Developer tools | Stored login for scripts (macOS Keychain), `npm run login`, `npm run mosaic`, `npm run probe`, `npm run ask`, `npm run eval`, `npm run library-probe`, `npm run db-role`; a fake Mosaic and a fake write-back table for tests and a page harness (v0.5) | A Windows store for the stored login: on Windows the app works, but scripts and evals cannot act as a test user yet |
| Hosting | Hosted mode in the code, render.yaml template with a persistent disk for drafts, outbox and audit (v0.4), the render-deploy skill; one Docker container on the organisation's host, the docker-deploy skill (v0.5.1); the image ready to run, the loopback run in a container, the operator's one command with update and rollback (v0.5.2); a Windows package, one .exe with a window of its own, built on a Mac, not yet run on Windows (v0.6) | Sessions that survive a deploy; the customer's cloud |
| Skills | Build time: strategy-mcp-auth, strategy-rest-api (v0.6), render-deploy, docker-deploy, desktop-app (v0.6), mia-ui, mia-new-app, kit-harvest. Runtime: mosaic-analyst (any model), kpi-fashion (the reference app) | eval-builder, deploy-runbook, kpi-[sector], report-builder and others |

Each version adds what the next app shows is still missing (H4: a new app on another model in a day or less); v1.0 will be the pilot-ready kit.

## Before you start
**For the local app (P0–P7)**
- Node 22 or later, Git, and Claude Code signed in with your Claude account.
- A project folder outside iCloud, OneDrive and other synced folders: a synced folder empties node_modules and every first run waits for the download (F-041).
- A Strategy environment with Mosaic: collaboration services on, MCP server enabled by an administrator, model "WindTre Fashion" published and certified in project "Shared Studio".
- Three non-admin Strategy users with the "Use Mosaic MCP Server" privilege:
  - mia.hq, no security filter
  - mia.roma, security filter "store (name)" = Veneselli Roma
  - mia.milano, security filter "store (name)" = Veneselli Milano

  They sign in to the app with their own Strategy account (Strategy Library login, with the company SSO). No API keys and no administrator setup are needed for the local app: it runs on http://127.0.0.1:3000, a loopback callback that Library already accepts (findings F-017).
- From P2: a Claude API key for the app's agents, with a monthly spend limit set in the Claude Console. About $100 covers this test.
- For email (P6): an email address in each test user's Strategy profile, and Strategy's email service working on the environment. `npm run library-probe -- --user hq --try-email` sends a test email to that user only.
- For the write-back (optional): a Postgres database that the Mosaic model also reads, with the table for the app's rows, and its URL as DATABASE_URL in `.env.local`.
- Scripts and evals that act as a test user need the macOS Keychain (D-002). On Windows the app works; those scripts do not yet.

**For the hosted demo (P8, optional)**
- A Render account and a private GitHub repository for the app.
- An administrator of the Strategy environment who allows the hosted callback in Workstation (Model Context Protocol section): exactly `https://<service>.onrender.com`, with no trailing slash (F-032). Name who owns it: in Sprint 0 the registration was lost one day after it was made (F-034).

## Start
1. Unzip the pack, which creates the `mia-starter` folder, and run `git init` inside it.
2. `npm install`, then `npm run check`: the type check and the tests must pass.
3. Copy `.env.example` to `.env.local` and fill it in: for P0 and P1, STRATEGY_BASE_URL is enough; add ANTHROPIC_API_KEY from P2. Do not export these values in your shell. The scripts read `.env.local` themselves, so its values never pass through Claude Code, and Claude Code keeps using your Claude account rather than the API key.
4. Run `claude` in the folder and paste P0 from PROMPTS.md, then continue one step at a time.

`npm run dev` already starts the app: the welcome page, the Strategy login, the identity check and the app shell with the starter page, MIA Assistant (with ANTHROPIC_API_KEY), approvals, email and audit.

## Email through Strategy (P6)
1. Leave `MIA_EMAIL_DELIVERY=simulated` while you build: an approved email goes to `var/outbox.jsonl`, and nothing is sent.
2. Check that Strategy can send for your user: `npm run library-probe -- --user hq` (GET only), then `--try-email` (one or two test emails, to that user only).
3. Set `MIA_EMAIL_DELIVERY=strategy` in `.env.local` and restart. On the starter page, "Prepare a test email to me", then "Approve and send" in Approvals. Strategy sends it from the environment's address (studio@strategy.com on studio.strategy.com), with your subject and text (F-068).
4. While the recipients are not Strategy users yet, or for a demo, set `MIA_EMAIL_TEST_TO_ME=true`: every approved email goes only to you, marked [TEST], with its intended recipients on the first line (D-017).
5. To let the app write to colleagues, find their Strategy IDs with `npm run library-probe -- --user hq --find <name>` and add them under `email.recipients` in `src/app.config.ts`. MIA Assistant can then address them by key.

## Write-back (P6, optional)
An approved action can also write a row into a table of the customer's database, which the Mosaic model reads, so the app and Strategy's dashboards see the decision (D-018).
1. The table: one row per approved action (or per item it decides), with a key column for the draft's id, so a second write of the same draft changes nothing. Add it to the Mosaic model and join it to the facts it is about.
2. `DATABASE_URL` in `.env.local` (a secret: the server reads it, nothing else sees it), with `?sslmode=verify-full` (the default), `require` for a server whose certificate cannot be checked, or `disable` (D-023). `npm run db-role -- --table <table>` says whether the database user may create a role that can only insert there.
3. The action declares `writeBack` in `src/app/module.ts`: `table`, the `columns` it may write, the `key` column, `row` (or `rows`) built from the approved draft, and `readBack`, the Mosaic SQL that finds the row again by its key. Approving writes before the email; Approvals shows when Mosaic sees the row.

## On another Mosaic model (step PM)
The pack ships the reference app on the Veneselli Fashion model. For an app on your own model: P0, then part A of P1 (the probe), then PM from PROMPTS.md, then parts B and C of P1 with your test users. You need the project and model, and three non-admin test users: one with no security filter, two with different values of the same security filter. PM changes only the app's four places and the "This app" section of CLAUDE.md; `npm run check` tells you what still disagrees and where a name of the app has slipped into the template. Note the time it takes: it measures H4.

## Hosted demo on Render (P8)
Why Render, in short: the Strategy login needs a fixed public HTTPS address that an administrator registers once, and Render gives every web service one, running the app as it is from the repository, with no Docker and no server to manage. Configuration lives in `render.yaml`; secrets are typed in the Render dashboard, never in the repository or the chat. The hosted mode is already in the code (PUBLIC_URL); the details, the first deploy and the failures Sprint 0 met are in `.claude/skills/render-deploy/SKILL.md`.

Before every hosted demo:
1. `npm run probe -- --callback https://<service>.onrender.com` must print accepted. If it says rejected, the callback registration is gone (F-034): ask the administrator to add it again, with no trailing slash, and run the demo locally meanwhile.
2. `https://<service>.onrender.com/healthz` must answer ok.
3. Sign in once and open the identity check page.

Render is for demos on synthetic data only. With the disk in render.yaml (a paid plan; one instance, a short stop at each deploy), drafts, outbox and audit survive restarts and deploys; sessions live in memory, so people sign in again after a deploy.

## What's in the pack
| Path | Read by | Purpose |
|---|---|---|
| CLAUDE.md | Claude Code | Goal, rules, stack, layout (what exists, what to build), how the agent is wired, key facts |
| PROMPTS.md | You | The steps to paste, P0 to P8 and PM, with effort, hypotheses and what Sprint 0, mia-gdo and the Claims Desk found |
| docs/brief.md | Both | Why, demo script, hypotheses, pass thresholds and results |
| docs/findings.md | Both | Decisions, facts and open questions with evidence, kit inventory and step log, from Sprint 0 on |
| evals/golden-questions.yaml | Both | 21 questions (23 runs) with reference SQL and values verified on Mosaic |
| src/, scripts/, public/, test/ | Both | The template code and its tests (see the table above); `src/writeback/` is the write-back |
| src/app.config.ts | You and Claude Code | Everything specific to the app: name, brand, Mosaic project and model, test users, identity question, runtime skills, MIA Assistant, email recipients, UI strings; the kit ships the reference app's values |
| src/app/module.ts | Claude Code | The app module: the app's routes (P4), approval actions and their tools (P6), session context; empty in the kit |
| public/assets/views.js, views.css | Claude Code | The app's own pages in the shell; the kit ships a starter page |
| runtime-skills/mosaic-analyst | App agents | Generic, reusable in any Mosaic app: governed SQL that this engine accepts, with placeholders instead of names |
| runtime-skills/kpi-fashion | App agents | The reference app's domain skill: fashion KPIs, model notes, worked SQL, clienteling, answer style |
| docs/model/ | Both | Written by `npm run discover`: the semantics as each test user, the identity question draft |
| .claude/skills/strategy-mcp-auth | Claude Code | Strategy OAuth login, auth probe, hosted callbacks, SSO only, the Library REST API with the same token |
| .claude/skills/strategy-rest-api | Claude Code | The Library REST API in a MIA app: reading metadata with the person's token, probing an environment, recording fixtures (v0.6) |
| .claude/skills/render-deploy | Claude Code | Hosted demo on Render: why, how, the check before every demo, failures, limits; `assets/render.yaml` |
| .claude/skills/demo-video, demo-video/ | Claude Code | A demo video of the app: scenes, cards, the build, the write guard and the vault; its own packages (v0.6) |
| .claude/skills/desktop-app | Claude Code | The Windows package: the window program, the page bridge, the build on a Mac, the checklist on a PC (v0.6; never run on Windows yet) |
| scripts/portable.ts, portable/, PORTABLE.md | You and Claude Code | `npm run portable`: the Windows package, its parts and its README (v0.6) |
| .claude/skills/mia-ui | Claude Code | Look and feel, the shell and how views plug into it, the building blocks in app.css, the rules for every view |
| .claude/skills/mia-new-app | Claude Code | Step PM: the app on another Mosaic model, with templates for the domain skill and the golden questions |
| .claude/skills/kit-harvest | Claude Code | Turns each step into kit material |
| .claude/settings.json | Claude Code | Permissions; .env.local is off limits, in any folder |
| .claude/launch.json | Claude Code | The dev server for the preview in the Claude desktop app |
| .env.example | You | Configuration template |

All the kit's text is in English. The only Italian is the app's own Italian interface strings in `src/app.config.ts` (`ui.it`, decision D-004), the Italian data values of the synthetic model, and the name of one model metric.

## How the pack maps to the MIA Kit
- **Template code**: layers 4 and 5 of every app (governed access, identity and control), plus the shell of layer 1, the agent wiring of layer 2, approvals, email, audit, evals and developer tools. Reused as they are on any Mosaic model; the app's four places hold what changes per app.
- **Build side**: CLAUDE.md, PROMPTS.md and the build-time skills in `.claude/skills/`. Claude Code reads them while it builds; the app's agents never see them (rule 6).
- **Runtime skills**: one generic skill for every Mosaic app (mosaic-analyst) plus one skill per app or industry (kpi-fashion).
- **Knowledge**: the brief, the findings and the golden questions. Every step adds to the findings through kit-harvest.
