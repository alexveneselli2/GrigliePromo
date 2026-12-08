# MIA app: project memory for Claude Code

## Goal
Build a MIA app on Strategy Mosaic with the MIA Kit: an agentic app that reads Mosaic data with the end user's own Strategy identity. The kit (v0.6) already holds the template code for the shared layers (login, Mosaic access, identity check, the app shell, MIA Assistant with its chat, approvals, email through Strategy, audit, evals, developer tools); you build the app's own pages, its domain knowledge and its actions, and you keep the template generic: it works on any Mosaic model, and nothing in it names this app's model, data or users (D-013).
What this app is, its Mosaic model and its test users: section "This app" at the end. For an app on another model, the mia-new-app skill (step PM) replaces that section and the app's own files.
Read docs/brief.md before planning. Sprint 0 (26–29 Oct 2026) built the reference app once: docs/findings.md holds its decisions (D-xxx), facts (F-xxx) and open questions (Q-x). Read the findings a step touches before planning it, and log every new discovery there.

## Keep it minimal
- One TypeScript project, Node 22 or later, scripts run with tsx. No monorepo or database. Hosting: the Render demo of D-007 (step P8, render-deploy skill: `render.yaml`, PUBLIC_URL), with secrets set in the Render dashboard, or one Docker container, ready to run, on a host the organisation runs or on the computer whose browser signs in (docker-deploy skill, kit v0.5.2: Dockerfile, docker-entrypoint.sh, .dockerignore, deploy.sh and package.sh copied to the app's root, the scripts 100755), with the settings that are not secrets in the image and the secrets from an env file at run time. Or, for one person on a Windows PC, one .exe that installs nothing (desktop-app skill, kit v0.6: scripts/portable.ts, portable/, PORTABLE.md), built on a Mac with Docker; it holds the builder's Claude API key and has never run on Windows.
- One agent runtime: Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) on the Claude API with ANTHROPIC_API_KEY. No other model providers.
- Web: one Express server and static pages (public/welcome.html before login, public/check.html for the identity check, public/index.html: the app shell, which loads the app's views from public/assets/views.js; public/assets/app.css holds the styles; vanilla JS). No frontend framework. The shell and the rules for views are in the mia-ui skill.
- Storage: sessions in memory; JSON and JSONL files in the data folder (MIA_DATA_DIR, default var/, git-ignored; a persistent disk when hosted, kit v0.4) for audit, approvals and the outbox, written whole (JSON through a temporary file and a rename, JSONL a whole line at a time). The one write to a system of record is the write-back (kit v0.4, src/writeback/): one row per approved action, into a table the app declares, when DATABASE_URL is set.
- Email: only through Strategy's own email service (Library REST, POST /api/emails) as the signed-in user, to Strategy users, after a person approves (D-015). No SMTP, no other mail service, no free email addresses.
- Add a dependency only when it removes real code. Ask before adding anything not in the stack below.

## Non-negotiable rules
1. Identity: every Mosaic call carries the end user's own OAuth access token, obtained when that user signs in to Strategy Library (OAuth, with the company SSO). Nobody uses Strategy API keys or service accounts: app users, scripts, evals and scheduled agents all use the token of a real login; unattended work uses a stored login (D-002, D-011). Never an administrator account, never one credential shared across users.
2. Data scope comes only from Strategy security filters. Never filter by user in code and never tell the agent what the user is allowed to see. An approver may choose who receives which part of what they themselves can read (an email per person, each with that person's accounts): a distribution they approve and the audit records, not an access scope (CS-D-019).
3. Secrets (access and refresh tokens, authorization codes, PKCE verifiers, client secrets, API keys, database URLs) never reach the browser, logs, prompts, disk or the model context. Tokens live in server memory, bound to the app session, and go only into request headers to Strategy: the Mosaic MCP server and the Library REST API (X-MSTR-AuthToken, F-065). The browser gets only an httpOnly session cookie. Mask secrets in any output (first 4 characters and length). One exception (D-002): the refresh token of each test user, created by `npm run login` and used only by development scripts (ask, eval, mosaic), is kept in the macOS Keychain, never in a file. Access tokens obtained from it stay in the script's memory. The web app never reads the Keychain.
4. Mosaic is read-only and governed: know the model before writing SQL (get_semantics, or semantics injected by the app), metrics before raw columns, no invented columns or figures. Never hard-code column names in the template: the same model lists "<attribute>" in one session and "<attribute> (id)" in another (F-033), so map every name to the session's semantics. Model names, column names and data values belong to the app's own files.
5. The app's agents get no built-in Bash, Read, Write, Edit, WebFetch or WebSearch. Side effects happen only through our custom tools (MCP server "mia"): they create drafts, and a person approves them in the UI. An email leaves only after that approval, sent by the server through Strategy, never by the model (D-015). Every tool call and every Library call goes to the audit log.
6. Runtime agent workspaces live outside the repository (os.tmpdir()/<app id>/<session>, where <app id> is `id` in src/app.config.ts), removed with the Agent SDK's transcripts when the session ends, by a sweep of idle ones and at start-up (kit v0.6, F-188), so this file and the build-time skills never load into the app's agents, and two apps on one machine never share a workspace folder.
7. Never read or print .env.local. Code parses it with dotenv.parse into a typed config object, not into process.env, so secrets never reach child processes unless passed on purpose.
8. Every figure shown to a user must be traceable to the Mosaic query that produced it: keep SQL, metrics and filters with the answer.

## Stack
@anthropic-ai/claude-agent-sdk, @modelcontextprotocol/sdk (scripts that call Mosaic without a model), pg (the write-back, kit v0.4), zod, express, dotenv, yaml, typescript, tsx, vitest.
For the Strategy login, the OAuth support in @modelcontextprotocol/sdk first; oauth4webapi only if the SDK does not cover the case (decided after the auth probe, P1).

## Layout
The kit already has these files (template code: change them only to fix a bug or to make them more generic, and say so in the findings):
- src/config.ts: typed configuration from .env.local, or from the platform's environment when hosted (PUBLIC_URL, D-007); MIA_LISTEN_HOST, for a loopback run inside a container only (kit v0.5.2, F-152); STRATEGY_BASE_URL is only the proposed default of a local app, whose environment is chosen on the welcome page (kit v0.6, F-224)
- src/mosaic/: Strategy OAuth login and per-session tokens (oauth.ts), the Mosaic MCP client (client.ts), the parser for Mosaic's markdown tables (table.ts), queries that keep their SQL and map column names to the session's semantics (sourced.ts, F-033), the callback check (callback-check.ts, F-034), the Library REST client on the session's token (library.ts, F-065; `searchUsers` finds Strategy users by name; `metadata(method, path, …)` for an app's own Library paths, kit v0.6, F-163, F-180), Mosaic's texts and timestamps as stored (text.ts, kit v0.5: exactSql and fromExact, isoTimestamp in UTC, F-098, F-108, F-111)
- src/web/: the generic Express server (server.ts: welcome page, login, identity check, /api/me and /api/app for the shell, approvals API with email through Strategy, audit API, health check, the AppModule hook and the helpers it gets: h.api with `timed`, h.asUser, h.queries, h.library, h.approve, h.cache), the per-session read cache (cache.ts, kit v0.5), in-memory sessions (session.ts, with `onEnd` and `sweep`, kit v0.6), start-up (main.ts, which stops on SIGTERM), each person's preferences (prefs.ts, kit v0.5.1), the Strategy environment chosen in the app and kept in the data folder (environment.ts) with an in-process restart (runtime.ts) (kit v0.6, F-224), the embedded Strategy dashboard's origin check and the audit of its login window (embed.ts, kit v0.6, F-248)
- src/agent/: MIA Assistant: one turn with the Agent SDK (assistant.ts), the prompts built from the app config and the runtime skills (prompts.ts), a one-turn comment on facts with no tools (advise.ts), the chat route POST /api/chat with server-sent events (chat.ts)
- src/approvals/: drafts waiting for approval with their outbox (drafts.ts), the helper for the "mia" tools that propose them (tool.ts) (D-012), and the email action and its tool propose_email (email.ts, D-015)
- src/writeback/: the write-back (kit v0.4): a parameterised INSERT … ON CONFLICT DO NOTHING per approved draft, into the table and columns the app module declares for the action; off unless DATABASE_URL is set. The server writes the row before the email and reads it back through Mosaic (writeback.ts); an action's onRefused and onApproved (kit v0.5); versioned records, every save a complete new version with one child per version (versioned.ts, kit v0.5)
- src/audit.ts: var/audit.jsonl, each person's own trail
- src/evals/: golden-question loader and truth check (golden.ts), identity check (identity-check.ts), the checks behind model discovery (discovery.ts), the scoring of an eval run (score.ts)
- src/dev/: Keychain store and stored logins, for scripts only (never imported by src/web); macOS Keychain, or on Linux the kernel keyring through keyctl (F-250)
- scripts/: auth-probe.ts (`npm run probe`, `--callback`), login.ts (stored login of a test user, D-002), mosaic.ts (developer CLI), discover.ts (the app's model as each test user: semantics, column differences, identity question draft; step PM), ask.ts (MIA Assistant from the terminal), eval.ts (golden questions through MIA Assistant, P3), library-probe.ts (what the Library REST API lets the user do; `--find` lists Strategy users with their IDs; `--try-email`), db-role.ts (`npm run db-role -- --table <table>`: may the database user create an insert-only role; `--create` creates it, NOLOGIN), portable.ts (`npm run portable`: the Windows package, kit v0.6, with portable/: the launcher, the NSIS scripts, the window program, the page bridge and the icon; the desktop-app skill)
- public/: welcome.html, check.html, index.html with assets/shell.js (the shell: router, record tabs, sidebar, search, MIA Assistant panel, approvals with "Approve and send", audit; the app's views register themselves in it from assets/views.js), assets/app.css (Strategy styles, names nothing of the app), assets/typeahead.js (typeahead over a whole list, kit v0.5), assets/history-table.js (History as a table, kit v0.5.1), assets/environment.js (the welcome page's choice of environment, kit v0.6); the shell's top menu is an option of the app config (`nav: "top"`, for an app with one module), the sidebar the default, and Approvals hides in an app with nothing to approve (kit v0.6, F-222, F-223, F-226); a Strategy Library dashboard inside the app is the shell's `viewStrategyDashboard`, on the person's own Library session with no token from the app (`strategyDashboard` in the app config, kit v0.6, D-010, F-248); MIA Assistant's answers draw pipe tables (F-242)
- runtime-skills/mosaic-analyst: the generic runtime skill (any Mosaic model; placeholders, no model names)
- demo-video/: the demo-video toolkit (kit v0.6, F-249; the demo-video skill): scenes recorded in a scratch Chrome signed in to the app, title cards, the build with ffmpeg, a write guard and a vault for the app's records. Its own package.json (playwright-core, ffmpeg-static, ffprobe-static), never the app's; its frames and videos are git-ignored. The app's own scenes and cards go in src/app/video/
- test/: the template's tests, on fixtures; test/app.test.ts checks that the app's own files agree with each other, test/generic.test.ts that no name of the app (from its config, its golden SQL, its domain skill) appears in the template. `npm run check` runs them with the type check. The app's own tests go in src/app/*.test.ts, inside its four places. test/fake-mosaic.ts and test/fake-database.ts (kit v0.5) let the app's tests and a page harness run with no Strategy login and no database. vitest.config.ts leaves out .claude/** (worktrees, F-120).

The app lives in four places, and only there: src/app.config.ts, src/app/ (with its own files in public/assets/: views.js, views.css and any others), its domain skill in runtime-skills/, and evals/golden-questions.yaml. A copy of the kit on another Mosaic model changes these and nothing else (H4).

You create, step by step:
- src/app.config.ts: everything specific to this app. The kit ships the reference app's values; PM sets them for another model; P2 sets MIA Assistant's persona, sample questions and subagents (`assistant`), P4 the strings of the app's pages, P6 the email recipients (`email`). The rest of the code stays generic: H4 tests this.
- src/app/module.ts: the app module: the routes of the app's pages (P4), its approval actions and their "mia" tools (P6), the session context MIA Assistant gets. App-specific code goes in src/app/ next to it
- public/assets/views.js and views.css: the app's views, registered in the shell (P4), following the mia-ui skill. The kit ships a starter page to replace
- runtime-skills/: the app's domain skill, next to the generic mosaic-analyst; both listed in appConfig.runtimeSkills and copied into each session workspace
- evals/: golden questions and reports; var/: runtime files; render.yaml: the hosted demo (P8)

## How the agent is wired (reference; verify against the Agent SDK docs)
```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

const run = query({
  prompt: userMessage,
  options: {
    cwd: workspaceDir,                 // os.tmpdir()/<app id>/<session>, runtime-skills copied to .claude/skills
    settingSources: ["project"],       // loads only the workspace's .claude folder; no user settings
    skills: [...appConfig.runtimeSkills],   // mosaic-analyst and the app's domain skill
    tools: ["Agent", "Skill"],         // built-in tools: subagents and skills only
    allowedTools: ["Agent", "Skill", "mcp__mosaic__*", "mcp__mia__*"],
    disallowedTools: ["Agent(fork)"],
    mcpServers: {
      mosaic: {
        type: "http",
        url: `${config.strategyBaseUrl}/collaboration/mcp/mosaic`,
        headers: { Authorization: `Bearer ${accessToken}` }, // the signed-in user's token: await h.freshAccessToken(s), server side only
      },
      mia: miaServer,                  // createMiaServer(ctx, sessionTools(...)): the email tool and the app's own, one per session
    },
    agents: subagents,                 // from appConfig.assistant.subagents; model: config.analystModel; the model semantics go into their prompt (F-029)
    systemPrompt: orchestratorPrompt,
    model: config.orchestratorModel,
    maxTurns: 20,
    maxBudgetUsd: config.maxBudgetUsd,
    resume: previousSessionId,         // same conversation; pass a fresh access token on every turn
    hooks: { PreToolUse: [{ hooks: [audit] }], PostToolUse: [{ hooks: [audit] }] },
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: config.anthropicApiKey,
      CLAUDE_CONFIG_DIR: sessionConfigDir,          // per session, outside the repo
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1",
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",   // a subagent in the background ends the turn early (F-052)
      CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1",
      CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1",     // hides the skills that ship with Claude Code (F-025)
    },
  },
});
// Messages: system/init (MCP status, tools, skills), assistant, result (result, total_cost_usd, duration_ms, num_turns).
```
The kit's src/agent/assistant.ts builds these options; the orchestrator gets the runtime skills and the model semantics in its prompt and answers simple questions itself with one to three queries (F-063). Change it only to fix a bug or to make it more generic.

## Key facts
- Mosaic MCP: ${STRATEGY_BASE_URL}/collaboration/mcp/mosaic. Tools get_projects, get_models, get_semantics, query (read-only Trino SQL; results come back as a markdown table).
- Login: when there is no app session, the app shows a welcome page whose "Log in with Strategy Mosaic" button starts the Strategy Library login (D-006; authorization code with PKCE S256, resource parameter, iss check). The app serves on http://127.0.0.1:<PORT> (PORT in .env.local, 3000 by default; a second app on the same computer takes another port and its own cookiePrefix, F-043) and its root is the OAuth callback: Library accepts the loopback redirect http://127.0.0.1:<any port>/ for the dynamically registered client, and rejects localhost and other paths (findings F-016, F-017). Strategy documents authorize /collaboration/authorize, token /collaboration/token, scope offline_access. More in the strategy-mcp-auth skill. A local app proposes STRATEGY_BASE_URL and the person may choose another Strategy environment on the welcome page, kept in the data folder (kit v0.6, F-224); a hosted app (PUBLIC_URL) keeps its own.
- An app may read no Mosaic model (kit v0.6, F-158): no `mosaic` block and no identity question in the app config; the identity check, `npm run login` and the owner of drafts and preferences take the Strategy user ID from Library; MIA Assistant runs with no Mosaic tools and answers from the app's read-only "mia" tools, which read through `ToolDeps.library()` with the session's token. The mia-new-app skill's "An app without a Mosaic model" and the strategy-rest-api skill.
- Hosted (P8, D-007): PUBLIC_URL switches the app to hosted mode. The callback is PUBLIC_URL exactly, with NO trailing slash, and an administrator must allow it in Workstation (Model Context Protocol section) (F-031, F-032). The registration was lost once (F-034): run `npm run probe -- --callback <PUBLIC_URL>` before every hosted demo. Details in the render-deploy skill; for one container, the docker-deploy skill (kit v0.5.2), whose loopback run in a container needs no administrator.
- Engine constraints, on any model: runtime-skills/mosaic-analyst/SKILL.md. The model's own notes, KPIs and worked SQL: the app's domain skill.
- Email (D-015): the Library REST API takes the session's own token in X-MSTR-AuthToken (F-065). `POST /api/emails` with notificationType DOSSIER_COMMENT, Strategy user IDs, subject, HTML content and isHTML "true" sends a free text from the environment's address (F-068). `POST /api/v2/emails` (free addresses) failed with 500 ERR002 on studio.strategy.com (F-067, F-069). MIA_EMAIL_DELIVERY=simulated (default) or strategy.
- Claude models: orchestrator claude-sonnet-5-5 (MIA_ORCHESTRATOR_MODEL; claude-opus-5-5 for harder questions), data-analyst claude-sonnet-5-5 (MIA_ANALYST_MODEL).
- Test users: one with no security filter and at least two with different values of the same security filter, all non-admin with the "Use Mosaic MCP Server" privilege. They sign in with their own Strategy account; .env.local holds no user credentials.

## Working agreements
- Plan first for anything that touches credentials, tool permissions or agent options.
- Small steps. After each step run `npm run check` and the relevant script, and show me the output.
- Scripts act as a test user through that user's stored login (`npm run login -- --user <id>` once, then automatic refresh; D-002). Never ask me to paste a key, token or authorization code in the chat.
- End each step with the kit-harvest skill.
- Commands (in the kit from the start; add new ones as they appear): `npm run check`, `npm run probe`, `npm run probe -- --callback [<url> ...]` (before every hosted demo), `npm run dev` (then open http://127.0.0.1:<PORT>; no watch mode, restart by hand), `npm start` (on Render), `npm run login -- --user <id>` (once per test user), `npm run login -- --status`, `npm run mosaic -- --user <id> "<sql>"` (or `--file`, `--semantics`), `npm run discover` (`--list`, `--metric "<metric>"`, `--users`), `npm run ask -- --user <id> "<question>"` (`--session <id>` continues a conversation), `npm run eval` (`--truth-only`, `--only G01,X01`, `--label <word>`), `npm run library-probe -- --user <id>` (`--find <name>` lists Strategy users and groups with their IDs; `--try-email` sends test emails to that user only). `npm run db-role -- --table <table>` (`--create`). `npm run portable` (`--win exe|installer|browser`, `--variant <Word> --port <port>`, `--host-only`, `--nsis-check`; a Mac with Docker, Colima). Two scripts cannot run at once as one test user: each refresh ends the previous access token (F-062).

## This app
Replace this section, and only this section, for an app on another Mosaic model (mia-new-app skill, step PM).
- GrigliePromo: the promotional grids (griglie promozionali) of Dimar's buyers, rebuilt from scratch on kit v0.6 (D-047). Mosaic: project "Dimar", model "Griglie Promo" (docs/mosaic-contract.md, names to confirm; every column name is in src/app/model.ts). Domain skill griglie-promo; test users hq, iper, super (security filter on "Canale"). Plan: docs/plan.md; the legacy app's rules: docs/legacy-spec.md.
- The previous React + Vite app is in legacy/, as a reference only: its scoring engine (legacy/src/ai/engine.js), budget rules (legacy/src/hooks/useGridState.js), Excel export (legacy/server/export-xlsx.js) and the data design in legacy/docs/INTEGRATION.md. Never build, run or ship it; never copy React code into the app.
- Development: in a Claude Code cloud session with no access to Dimar's Strategy (D-048), on the fake model: `npm run harness`, then http://127.0.0.1:3000/harness/login (`HARNESS_CANALE=Ipermercati` for a filtered buyer); the fixtures are src/app/fixtures/griglie.json, the fake src/app/fake-griglie.ts. Hosting: on Dimar's Ubuntu server, two containers installed by `./deploy.sh` (DEPLOY.md, in Italian, for an operator with no Claude Code): the app (docker-deploy skill) and its Postgres (db/: the Mosaic model's source tables with test data, and the write-back table griglia_versione; D-049). `./deploy.sh --demo` runs the harness there. The real login, identity check, discover and eval run there. Scripts' stored logins on that server use the Linux kernel keyring (F-250). See docs/server-ubuntu.md.
- **Never touch Render.** The repository is connected to a Render service that serves the legacy app. Never add a render.yaml at the root, never edit legacy/render.yaml, never use the Render MCP tools or the Render CLI, never run step P8, and never merge this work into the branch Render or GitHub Pages deploy from (claude/promotional-grid-demo-eVn42, main). The render-deploy skill is removed on purpose.
