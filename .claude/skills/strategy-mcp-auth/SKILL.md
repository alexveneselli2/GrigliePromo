---
name: strategy-mcp-auth
description: How people and apps authenticate to the Strategy Mosaic MCP server (OAuth through Strategy Library with the company SSO; no API keys or service accounts, D-011), how to probe an environment, and what a hosted app needs (callback registration, callback check). Use for the auth probe, the Strategy login, a hosted login, and any 401 or 403 from Mosaic.
---

# Strategy MCP authentication

## Decisions for MIA apps (D-001, D-006, D-011 in docs/findings.md)
- App users never use API keys. When someone opens the app without a session, the app shows a welcome page whose "Log in with Strategy Mosaic" button starts the Strategy Library login (OAuth, with the company SSO). On return, the app keeps that user's access token on the server and sends it on every Mosaic MCP call. This is the same mechanism Claude and ChatGPT use to connect to the Mosaic MCP server.
- SSO only, everywhere (D-011): scripts, evals and scheduled agents also use the token of a real Strategy login (the stored login of D-002), never a per-user API key or a shared service account. Per-user keys do not scale to customers with thousands of users, and Strategy offers no impersonation or token exchange for MCP. The refresh token lifetime (Q-5) decides how far unattended work can go.

## What Strategy documents (October 2026)
Sources: "MCP Server Integration" and "Connect a Client Using an MCP Server".
- Endpoints: `<base>/collaboration/mcp/mosaic` (get_projects, get_models, get_semantics, query) and `<base>/collaboration/mcp/agent` (list_agents, ask_agent).
- OAuth values for MCP clients configured by hand: authorization URL `<base>/collaboration/authorize`, token and refresh URL `<base>/collaboration/token`, scope `offline_access`. The person signs in to Strategy Library, which can delegate to the customer's identity provider (OIDC or SAML): that is where SSO comes from.
- How known clients connect:
  - Claude: only the MCP URL. Strategy registers the client by itself, with no client ID or secret.
  - ChatGPT: dynamic client registration.
  - VS Code: the MCP URL, then the login in the browser.
- Since the July 2026 release, for ChatGPT and other hosted MCP clients an administrator registers the callback URL in Workstation, in the Model Context Protocol section. For an app on localhost this is not documented.
- Prerequisites: environment reachable from the app, collaboration services on, MCP server enabled by an administrator, privilege "Use Mosaic MCP Server" (off by default since September 2026), models published and certified. Administrators cannot use the MCP server.

## How an MCP client discovers authorization (MCP authorization spec)
1. Call the MCP endpoint without a token. Expect 401 with `WWW-Authenticate: Bearer resource_metadata="…", scope="…"`.
2. Fetch the protected resource metadata (RFC 9728): the URL in resource_metadata; otherwise `/.well-known/oauth-protected-resource/<path of the MCP endpoint>`, then `/.well-known/oauth-protected-resource`. Read `resource`, `authorization_servers` and `scopes_supported`.
3. Fetch the authorization server metadata: `/.well-known/oauth-authorization-server` (RFC 8414) and `/.well-known/openid-configuration`, with and without the issuer path. Read the issuer, the endpoints, `registration_endpoint`, `client_id_metadata_document_supported`, `code_challenge_methods_supported`, `scopes_supported`, `grant_types_supported` and `authorization_response_iss_parameter_supported`.
4. Client registration, in order of preference:
   - Client ID metadata document: the client ID is the HTTPS URL of a JSON document we host (client_name, redirect_uris, grant_types, token_endpoint_auth_method "none"). The authorization server must be able to fetch it, so it needs a public HTTPS URL even when the app runs on localhost.
   - Pre-registration by an administrator of the environment (for Strategy: the callback URL in Workstation, Model Context Protocol section).
   - Dynamic client registration at `registration_endpoint` (older approach, still common).
5. Login: authorization code with PKCE (S256). Send `resource` (the MCP endpoint URL, RFC 8707) in both the authorization and token requests. Validate `iss` in the callback when the server supports it (RFC 9207). Ask for `offline_access` only if it is listed in scopes_supported.
6. Use: `Authorization: Bearer <access token>` on every MCP request. Refresh before expiry. On 401, refresh once, then send the person back to log in.

## Observed on studio.strategy.com (P1 probe, 26 Oct 2026; findings F-010–F-013)
- Unauthenticated call: 401, `WWW-Authenticate: Bearer resource_metadata="<base>/collaboration/.well-known/oauth-protected-resource/mcp/mosaic"`, no scope.
- Use the protected resource metadata from the header (its `resource` is the Mosaic MCP URL exactly). The root `/.well-known/oauth-protected-resource` describes `<base>/collaboration/mcp/agent`, not Mosaic.
- Authorization server: issuer `<base>/collaboration`, metadata at `/.well-known/oauth-authorization-server/collaboration`. No OpenID discovery.
- Registration: dynamic, at `<base>/collaboration/register`. No client ID metadata documents. The metadata lists only client_secret_post for the token and revocation endpoints, but in practice the client comes back public, with no secret (see the next section).
- PKCE S256; grants authorization_code and refresh_token; scopes offline_access, openid, mcp:stream, email, profile; revocation at `<base>/collaboration/revoke`.
- No `iss` in the authorization response: check `iss` only when present, and use a callback URL dedicated to this authorization server.
- No userinfo, jwks or end-session endpoint: who signed in comes from the token contents, and logging out of the app does not end the Library SSO session.
- `auth()` in @modelcontextprotocol/sdk 1.32 covers this flow except the iss check, and adds `prompt=consent` when the scope includes offline_access.

## Observed in the first login (P1 part B, 26 Oct 2026; findings F-015–F-017)
- Dynamic registration always returns the same client ID, with no secret and token_endpoint_auth_method none. It accepts any redirect URI, but checking it is not its job.
- /collaboration/authorize forwards to the Library authorization server, `/MicroStrategyLibrary/oauth2/authorize` (Spring Authorization Server), and narrows the scope to offline_access.
- Library accepts only a fixed set of redirect URIs: those of the known MCP clients and the loopback root `http://127.0.0.1:<any port>/` (VS Code's, RFC 8252). A rejected one gets a JSON error on Library's page (invalid_request, "OAuth 2.0 Parameter: redirect_uri"), not a redirect back to the app.
- So a local app serves on 127.0.0.1 and handles the callback at its root. localhost, [::1], a path such as /auth/callback, or no trailing slash all fail without an administrator.
- A hosted callback is rejected until an administrator allows it (F-031): every `https://*.onrender.com` form (root, no slash, paths, http, www) got invalid_request. The registration stores nothing: it echoes any redirect_uris and always returns the same client ID. Without an administrator, the shared client accepts exactly four callbacks: `http://127.0.0.1/` (any port, root only), `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect` and `https://vscode.dev/redirect`. A tunnel from a laptop does not help: the loopback callback works only when the browser runs on the same machine as the app.
- To check a candidate redirect URI without logging in: `npm run probe -- --callback [url ...]` (default: the app's own callback). It builds the authorization URL with the app's login code and follows the redirects with no cookie: 303 to /auth/ui/loginPage means accepted; 400 JSON naming redirect_uri means rejected. Exit code 1 unless all are accepted. On an environment whose people sign in through the company's identity provider, Library's /oauth2/authorize sends the browser on to `…/saml/authenticate` and the provider: that is accepted too, since Library refuses a redirect URI only with its 400 (F-160).

## Hosted app callback (findings F-031, F-032, F-034; the render-deploy skill)
- A hosted app needs its callback registered by an administrator of the Strategy environment, in Workstation (Model Context Protocol section). On studio.strategy.com the accepted form was the public address with NO trailing slash (`https://<host>`); with the slash, http, www or any path it is rejected. The app sends PUBLIC_URL as it is, and the browser comes back to `https://<host>/?code=…`, which the root route handles.
- The registration did not last: accepted on 28 Oct, rejected on 29 Oct with no change on our side, accepted again that afternoon (F-034, Q-6). Run `npm run probe -- --callback <hosted URL>` before every demo, name the person on the Strategy side who owns the registration, and keep the local app (loopback callback, no administrator) as the fallback.
- Still open (Q-1, Q-6): whether a hosted app should keep the shared client or get a client of its own (STRATEGY_OAUTH_CLIENT_ID).

## The environment chosen in the app (F-224)
A local MIA app lets the person choose the Strategy environment on its welcome page (the mia-ui skill); the choice is kept in the data folder's environment.json and wins over STRATEGY_BASE_URL, which is then only the default proposed. What it means for the login:
- **A change registers a new OAuth client at the next login.** The change restarts the app in-process (src/web/runtime.ts): a new config, a new `StrategyOAuth` with no discovery and no client, and a new session store. Every session is signed out first: its tokens are revoked at the old environment where that can be done within 3 s, and dropped from memory either way. The next login discovers the new host's metadata and registers there, as at a first start.
- **`STRATEGY_OAUTH_CLIENT_ID` belongs to the settings' address only.** An administrator's client ID is registered on one environment: the app uses it only while the address is STRATEGY_BASE_URL's own (compared as an origin), and registers dynamically anywhere else. A change back to the settings' address gets it back.
- **A hosted app's address is fixed.** Under PUBLIC_URL the choice is not offered: environment.json is not read, the route answers 404, and the pages draw nothing of it. The operator sets STRATEGY_BASE_URL, and the callback registration of the section above is for that environment.
- **Before a change, the server checks the address** with the same protected-resource metadata the login's discovery reads (step 2 above): `/.well-known/oauth-protected-resource/collaboration/mcp/mosaic`, then the root only on an answer not ok and under 500, anonymous, no redirect followed, 5 s and 64 KB at most, and the `resource` the login would accept for the host's Mosaic MCP. On Strategy the root describes the agent MCP, which fails, as it would fail the login. Nothing signs in; the result is a code and a status, never Strategy's words.
- **The scripts are unchanged**: `npm run login` and every stored login (src/dev) read .env.local's STRATEGY_BASE_URL only, never environment.json.

## After the login (findings F-018–F-020)
- Token response: an opaque access token (not a JWT), a refresh token, expires_in 1799 (30 minutes) on studio.strategy.com, scope offline_access. There is no id_token, and no `iss` in the callback. The lifetime is the environment's setting: 1199 (20 minutes) on a customer's environment (F-233).
- Who signed in: the tokens do not say. Ask Mosaic: `SELECT current_user` through the query tool returns the Strategy user ID (32 hex characters) of the user the query runs as. It tells users apart; it is not the login name.
- Sign-out: /collaboration/revoke answers 401 to a public client (no secret), so the app can only drop the tokens from memory (Q-5).
- The Library SSO session outlives the app session: a new login in the same browser signs the same user back in without a prompt. To test several users, use separate browser sessions (Chrome's incognito windows share cookies with each other).

## Library dashboards in the app (D-010, finding F-037)
- Library allows framing by other sites (no X-Frame-Options, no frame-ancestors) and its session cookies are `SameSite=None; Secure`, so an iframe of a dashboard URL works and runs on the browser's own Library session. The app passes no token.
- The iframe shows what that browser session may see, normally the person who signed in to the app; nothing ties the two. Offer the dashboard only on the environment of STRATEGY_BASE_URL.
- The app login leaves no Library session the iframe can use (F-039). On studio.strategy.com "Log in with Identity" is SAML (loginMode 1048576) through Microsoft Entra, which sends `X-Frame-Options: DENY`, so it cannot run inside the iframe.
- To avoid the second login, open `<library>/auth/login-dialog.jsp?loginMode=<mode>&callback-origin=<app origin>` in a small window from the user's click. It reuses the Entra session of the app login and posts a message when it is done. Check the message's origin and source and load the dashboard; never add `generateIdentityToken`, and never keep the message's content.
- Do not use the Embedding SDK's custom authentication (samlLogin, oidcLogin, oauthLogin): it hands a Library token to the page. Browsers that block third-party cookies remain open (Q-7).

## Scripts without a browser: stored login (D-002, findings F-022)
- **On an SSO environment** the identity provider signs in whatever account the browser already has, without asking (F-161). Store a test user's login from a new private window: `npm run login -- --user <id> --no-open`, paste the address it prints, choose "Use another account" if the provider offers the wrong one, and check the name the script prints (an app without a Mosaic model prints the name Library gives). Label each test user in src/app.config.ts with the account it must sign in as.
- Refresh works for the public client (grant refresh_token with client_id only), and the refresh token does not rotate. Its lifetime is not known yet (Q-5).
- `npm run login -- --user <id>` signs a test user in once and checks with the app's identity question (appConfig.identityCheckQuestion) that the result belongs to that user, and that no other stored login runs as the same Strategy user: both guard against the SSO signing in someone else. Then it keeps the refresh token in the macOS Keychain. `--status` refreshes every stored login and reruns the checks. On a new model with no identity question yet, it checks only the Strategy user and says so (step PM).
- Scripts call `sessionFor(config, user)` (src/dev/stored-login.ts): a refreshed session in memory, ready for the Mosaic client. The web app never reads the Keychain.

## Probe checklist (npm run probe; record each item in docs/findings.md)
- Status and WWW-Authenticate header of an unauthenticated call
- Protected resource metadata URL and content
- Authorization server issuer and endpoints, and whether they match /collaboration/authorize and /collaboration/token
- Registration options found: A dynamic registration, B client ID metadata document, C administrator, D none
- PKCE methods, scopes, grant types, iss support
- Recommendation for our app, and the question for Strategy if one is needed

## Library REST API with the same token (findings F-064, F-065, F-066)
- The access token from /collaboration/token also works on `<base>/MicroStrategyLibrary/api/*`, in `X-MSTR-AuthToken` or as `Authorization: Bearer`. No second client, login or cookie is needed (Library OAuth2, Managed Cloud Enterprise). Whether this use is supported for the long term is asked in Q-10. The kit's client is src/mosaic/library.ts: the session's token, one refresh on 401, Library's error code and ticket, every call in the audit with no header or body.
- Calls that work on a project send `X-MSTR-ProjectID` (from `/api/projects`; get_projects shows the same ID).
- Authenticated responses set only the load-balancer cookie library-ingress: ignore it, never pass Library cookies to the browser.
- The OpenAPI document of the environment is public at `<base>/MicroStrategyLibrary/api/openapi.json`. `npm run library-probe -- --user <id>` checks the token, the login name, the privileges for email and subscriptions, schedules, email devices and addresses, with GET requests only; `--find <name>` lists Strategy users and groups with their IDs (the IDs that `email.recipients` in src/app.config.ts needs).
- An expired or missing token gives 401 `ERR009`. A missing privilege gives 403 `ERR014`, naming the privilege.
- The identity question cannot tell apart two users with no security filter. On 3 Nov 2026 the stored login "hq" of Sprint 0 turned out to be the user's own account, signed in through the browser's Entra session (F-066). Check the login name with `npm run library-probe -- --user <id>`, and sign test users in from a browser session with no Library or Entra session.

## Email through Strategy (D-015)
- Email goes through Strategy only, as the signed-in user, after a person approves the draft (src/approvals/email.ts, the approve route in src/web/server.ts). `MIA_EMAIL_DELIVERY=simulated` (default) writes the outbox only; `strategy` sends.
- To Strategy users, this works: `POST /api/emails` {notificationType "DOSSIER_COMMENT", userIds, subject, content as HTML, isHTML "true"} → 204. This is the shape of Library's own share emails (F-068). NONE gives 404 ERR004 (F-067). The email comes from the environment's address (studio@strategy.com) with our subject and text, and no Strategy template around it.
- To any address: `POST /api/v2/emails` (recipients, optional deviceId). On studio.strategy.com it answers 500 ERR002 inside the Intelligence Server for a non-admin user, with every device (F-067, F-069, Q-10): likely the missing Read access to the "Email" transmitter. The kit does not use it.
- The signed-in user needs an email address in their Strategy profile; the app says so plainly when there is none.
- `npm run library-probe -- --user <id> --try-email` tries both ways on a new environment, sending to that user only. Run it only with the person's OK.

## Unattended work: no API keys (D-011)
- Scheduled agents, evals and scripts act as a real user through the stored login of D-002: one browser login, then refresh. The refresh token was still valid 65.9 h after issue and after about 38 h without use (F-022); the exact lifetime and any idle timeout are asked of Strategy (Q-5).
- Do not create per-user API keys or service accounts for MIA apps, even when Strategy documentation suggests one per agent. The header for API keys on the MCP endpoint was never confirmed (Q-2) and is no longer needed.

## Rules
- The probe needs no credentials. Do not register a client or start a login without asking. The one exception is `--callback`: it registers the client (the shared public client) and starts an authorization request, but nobody signs in and no code or token is issued.
- Never print tokens, keys, authorization codes, PKCE verifiers or client secrets: mask them (first 4 characters and length).
- Tokens stay in server memory, bound to one app session, one per user, never an administrator. Never in the browser, logs, prompts or on disk.
