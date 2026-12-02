// Email through Strategy (D-015), with no network: the kit's email action and tool, and the approval that sends, against a
// fake Strategy Library. The draft is approved only once Library accepts the email; a failed send leaves it pending.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it, vi } from "vitest";
import { appConfig } from "../src/app.config.js";
import { DraftStore } from "../src/approvals/drafts.js";
import { assistantRecipientKeys, EMAIL_ACTION, emailAction, emailTool, ME, recipientKeys, sessionTools, testEmail } from "../src/approvals/email.js";
import { toolDeps } from "../src/approvals/tool.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { inEveryLang, OTHER_LANG } from "./langs.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

// The kit's email action is tested whatever the app's config says: an app that sends no email deletes its `email`
// block, and these tests still run against an empty one (F-159)
vi.mock("../src/app.config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/app.config.js")>();
  return { ...real, appConfig: { ...real.appConfig, email: (real.appConfig as { email?: unknown }).email ?? { recipients: {} } } };
});

const TOKEN = "AT-must-not-leak";
const deps = toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" });

describe("the kit's email action and tool", () => {
  it("always offers the signed-in person as a recipient", () => {
    expect(recipientKeys()[0]).toBe(ME);
  });

  it("drafts an email with the recipients the person sees, and their keys kept apart", async () => {
    const prepared = await emailTool(deps).prepare({ to: [ME], subject: " December ", body: "Line one\nLine two" });
    expect(prepared).toEqual({
      title: `Email to ${appConfig.ui.en.emailMe}: December`,
      payload: { to: appConfig.ui.en.emailMe, subject: "December", body: "Line one\nLine two" },
      meta: { to: ME },
    });
  });

  it("keeps a recipient marked offerToAssistant: false out of propose_email, for the app's own actions (kit v0.5)", () => {
    const named = { team: { label: inEveryLang("Team"), userIds: ["U-1"] }, board: { label: inEveryLang("Board"), userIds: ["U-2"], offerToAssistant: false } };
    expect(assistantRecipientKeys(named)).toEqual([ME, "team"]);
  });

  it("refuses a recipient the app does not know", async () => {
    expect(await emailTool(deps).prepare({ to: ["everyone"], subject: "S", body: "B" })).toEqual({ refused: "unknown recipient everyone" });
  });

  it("lets a person edit the subject and the text, never the recipients", () => {
    const action = emailAction();
    expect(action.editable).toEqual({ subject: 200, body: 4000 });
    const draft = new DraftStore(join(mkdtempSync(join(tmpdir(), "mia-email-")), "a.json")).add(testEmail("U1", OTHER_LANG));
    expect(draft).toMatchObject({ action: EMAIL_ACTION, author: "app", meta: { to: ME }, payload: { to: appConfig.ui[OTHER_LANG].emailMe, subject: appConfig.ui[OTHER_LANG].emailTestSubject } });
    expect(action.email!(draft)).toEqual({ to: [ME], subject: appConfig.ui[OTHER_LANG].emailTestSubject, text: String(draft.payload.body) });
  });

  it("comes first among the session's tools, before the app's own", () => {
    const own = { name: "propose_x", description: "x", input: {}, action: "x", prepare: async () => undefined };
    expect(sessionTools(deps, { tools: () => [own] }).map((t) => t.name)).toEqual(["propose_email", "propose_x"]);
  });
});

// ------------------------------------------------------------------ the approval that sends, on a fake Strategy

interface Seen {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));

/** An app on a free port, with a fake Library: `answer` decides each response. */
async function serve(delivery: "simulated" | "strategy", answer: (req: Seen) => Response, appModule?: AppModule, testToMe = false) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\nMIA_EMAIL_DELIVERY=${delivery}\nMIA_EMAIL_TEST_TO_ME=${testToMe}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const dir = mkdtempSync(join(tmpdir(), "mia-email-test-"));
  const files = { audit: join(dir, "audit.jsonl"), outbox: join(dir, "outbox.jsonl"), approvals: join(dir, "approvals.json") };
  const drafts = new DraftStore(files.approvals, files.outbox);
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const req = { method: init.method ?? "GET", path: new URL(url).pathname.replace("/MicroStrategyLibrary", ""), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(req);
    return answer(req);
  }) as typeof fetch;
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, drafts, audit: new AuditLog(files.audit), fetch: fetchImpl, ...(appModule ? { appModule } : {}) });
  const cookie = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: TOKEN, refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    s.data.mosaic = { userId: "U-ME", projectId: "P", semantics: undefined };
    return `${SESSION_COOKIE}=${s.id}`;
  };
  const post = (path: string, c: string, body: unknown = {}) =>
    fetch(`${config.appBaseUrl}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie: c }, body: JSON.stringify(body) });
  const get = (path: string, c: string) => fetch(`${config.appBaseUrl}${path}`, { headers: { cookie: c } });
  const lines = (file: string) =>
    readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { post, get, cookie, drafts, files, seen, lines };
}

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A Strategy that knows the user, gives them an email address and accepts the email. */
const happyLibrary = (req: Seen): Response => {
  if (req.path === "/api/sessions/userInfo") return json(200, { id: "U-ME", fullName: "Rossi, Anna" });
  if (req.path === "/api/v2/users/U-ME/addresses") return json(200, { addresses: [{ deliveryType: "EMAIL", physicalAddress: "anna@example.com", isDefault: true, deviceId: "D1" }] });
  if (req.path === "/api/emails") return new Response(null, { status: 204 });
  return json(404, { code: "ERR004", message: "not here" });
};

describe("approving an email", () => {
  it("with simulated delivery: writes the outbox and calls no Strategy", async () => {
    const app = await serve("simulated", happyLibrary);
    const c = app.cookie();
    const { draft } = (await (await app.post("/api/email/test", c, { lang: "en" })).json()) as { draft: { id: string; status: string } };
    expect(draft.status).toBe("pending");
    const list = (await (await app.get("/api/drafts?lang=en", c)).json()) as { actions: Record<string, { sends: boolean }>; emailDelivery: string };
    expect(list.actions.email?.sends).toBe(false);
    expect(list.emailDelivery).toBe("simulated");
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { draft: { delivery: unknown } }).draft.delivery).toEqual({ via: "simulated" });
    expect(app.seen).toHaveLength(0);
    expect(app.lines(app.files.outbox).at(-1)).toMatchObject({ simulated: true, via: "simulated", action: EMAIL_ACTION, draft: draft.id });
  });

  it("with Strategy delivery: Strategy sends it to the person's Strategy account, then the draft is approved", async () => {
    const app = await serve("strategy", happyLibrary);
    const c = app.cookie();
    const { draft } = (await (await app.post("/api/email/test", c, { lang: OTHER_LANG })).json()) as { draft: { id: string } };
    const list = (await (await app.get(`/api/drafts?lang=${OTHER_LANG}`, c)).json()) as { actions: Record<string, { sends: boolean }> };
    expect(list.actions.email?.sends).toBe(true);
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(200);
    const approved = ((await res.json()) as { draft: { status: string; delivery: unknown } }).draft;
    expect(approved).toMatchObject({ status: "approved", delivery: { via: "strategy", to: appConfig.ui[OTHER_LANG].emailMe } });
    // Library's own shape for a free text to Strategy users (F-068): the user's ID, escaped text with <br>
    const sent = app.seen.find((r) => r.path === "/api/emails");
    expect(sent?.method).toBe("POST");
    expect(sent?.headers["X-MSTR-AuthToken"]).toBe(TOKEN);
    expect(sent?.body).toMatchObject({ notificationType: "DOSSIER_COMMENT", userIds: ["U-ME"], subject: appConfig.ui[OTHER_LANG].emailTestSubject, isHTML: "true" });
    expect(String((sent?.body as { content: string }).content)).toContain("<br>");
    expect(app.lines(app.files.outbox).at(-1)).toMatchObject({ simulated: false, via: "strategy", draft: draft.id });
    // Every Library call is audited with method, path and status, never a token
    const audit = readFileSync(app.files.audit, "utf8");
    expect(app.lines(app.files.audit).filter((e) => e.kind === "library").map((e) => `${String(e.method)} ${String(e.path)} ${String(e.status)}`)).toEqual([
      "GET /api/sessions/userInfo 200",
      "GET /api/v2/users/U-ME/addresses 200",
      "POST /api/emails 204",
    ]);
    expect(audit + readFileSync(app.files.outbox, "utf8")).not.toMatch(/AT-must-not-leak|RT-must-not-leak/);
  });

  it("a failed send leaves the draft pending, with Library's codes and ticket in the audit and its message only in the answer", async () => {
    const app = await serve("strategy", (req) => (req.path === "/api/emails" ? json(500, { code: "ERR002", message: "(Catastrophic failure)", ticketId: "T-1", iServerCode: -2147467259 }) : happyLibrary(req)));
    const c = app.cookie();
    const { draft } = (await (await app.post("/api/email/test", c)).json()) as { draft: { id: string } };
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain("Catastrophic failure");
    expect(app.drafts.get("U-ME", draft.id)?.status).toBe("pending");
    expect(app.lines(app.files.audit).at(-1)).toMatchObject({ kind: "draft", action: "send-failed", draft: draft.id, status: 500, code: "ERR002", ticketId: "T-1" });
    // the Library call's own line: its codes, never Library's text
    expect(app.lines(app.files.audit).find((e) => e.kind === "library" && e.path === "/api/emails")).toMatchObject({ status: 500, code: "ERR002", ticketId: "T-1", iServerCode: -2147467259 });
    expect(readFileSync(app.files.audit, "utf8")).not.toContain("Catastrophic");
  });

  it("a person with no email address in Strategy gets a clear message, and nothing is sent", async () => {
    const app = await serve("strategy", (req) => (req.path.endsWith("/addresses") ? json(200, { addresses: [] }) : happyLibrary(req)));
    const c = app.cookie();
    const { draft } = (await (await app.post("/api/email/test", c)).json()) as { draft: { id: string } };
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe(appConfig.ui[appConfig.defaultLanguage].noStrategyEmail);
    expect(app.seen.some((r) => r.path === "/api/emails")).toBe(false);
  });

  it("an app action can send its draft as an email; a recipient with no Strategy ID is refused", async () => {
    const appModule: AppModule = {
      actions: {
        "team-note": { label: inEveryLang("Team note"), editable: {}, email: (d) => ({ to: [String(d.meta?.to)], subject: "Note", text: String(d.payload.text) }) },
      },
    };
    const app = await serve("strategy", happyLibrary, appModule);
    const c = app.cookie();
    const toMe = app.drafts.add({ owner: "U-ME", action: "team-note", title: "Note", payload: { text: "Hello" }, meta: { to: ME }, lang: "en", author: "app" });
    const toNobody = app.drafts.add({ owner: "U-ME", action: "team-note", title: "Note", payload: { text: "Hello" }, meta: { to: "store-managers" }, lang: "en", author: "app" });
    expect((await app.post(`/api/drafts/${toMe.id}/approve`, c)).status).toBe(200);
    const refused = await app.post(`/api/drafts/${toNobody.id}/approve`, c);
    expect(refused.status).toBe(502);
    expect(((await refused.json()) as { error: string }).error).toContain(appConfig.ui.en.unknownRecipient);
    expect(app.seen.filter((r) => r.path === "/api/emails")).toHaveLength(1);
  });

  it("in test mode: an email for named recipients goes only to the approver, marked as a test (D-017)", async () => {
    const appModule: AppModule = {
      actions: {
        "team-note": { label: inEveryLang("Team note"), editable: {}, email: (d) => ({ to: String(d.meta?.to).split(","), subject: "Note", text: String(d.payload.text) }) },
      },
    };
    const app = await serve("strategy", happyLibrary, appModule, true);
    const c = app.cookie();
    // A recipient with no Strategy ID is no obstacle: in test mode it is only named, never sent to
    const draft = app.drafts.add({ owner: "U-ME", action: "team-note", title: "Note", payload: { text: "Hello" }, meta: { to: "store-managers,head-office" }, lang: "en", author: "app" });
    const list = (await (await app.get("/api/drafts?lang=en", c)).json()) as { actions: Record<string, { sends: boolean; testToMe: boolean }> };
    expect(list.actions["team-note"]).toMatchObject({ sends: true, testToMe: true });
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { draft: { delivery: unknown } }).draft.delivery).toEqual({ via: "strategy", to: appConfig.ui.en.emailMe, test: true, intended: "store-managers, head-office" });
    const sent = app.seen.filter((r) => r.path === "/api/emails");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({ userIds: ["U-ME"], subject: `${appConfig.ui.en.emailTestPrefix} Note` });
    expect(String((sent[0]?.body as { content: string }).content)).toMatch(/^Intended recipient: store-managers, head-office<br>/);
    expect(app.lines(app.files.outbox).at(-1)).toMatchObject({ via: "strategy", test: true, intended: "store-managers, head-office", draft: draft.id });
    expect(app.lines(app.files.audit).at(-1)).toMatchObject({ kind: "draft", action: "approved", test: true, intended: "store-managers, head-office" });
    const me = (await (await app.get("/api/me", c)).json()) as { app: { emailTestToMe: boolean } };
    expect(me.app.emailTestToMe).toBe(true);
  });

  it("an app action can send to a Strategy user it knows by ID: in test mode only to the approver, named as intended", async () => {
    const appModule: AppModule = {
      actions: { "own-note": { label: inEveryLang("Own note"), editable: {}, email: (d) => ({ to: [], users: [{ id: String(d.meta?.userId), label: String(d.payload.to) }], subject: "Note", text: "Hello" }) } },
    };
    const test = await serve("strategy", happyLibrary, appModule, true);
    const c = test.cookie();
    const draft = test.drafts.add({ owner: "U-ME", action: "own-note", title: "Note", payload: { to: "Bianchi, Luca" }, meta: { userId: "F".repeat(32) }, lang: "en", author: "app" });
    expect((await test.post(`/api/drafts/${draft.id}/approve`, c)).status).toBe(200);
    expect(test.seen.find((r) => r.path === "/api/emails")?.body).toMatchObject({ userIds: ["U-ME"], subject: `${appConfig.ui.en.emailTestPrefix} Note` });
    expect(test.drafts.get("U-ME", draft.id)?.delivery).toEqual({ via: "strategy", to: appConfig.ui.en.emailMe, test: true, intended: "Bianchi, Luca" });
    // with test mode off it goes to that user only, and the approver is not added
    const real = await serve("strategy", happyLibrary, appModule);
    const c2 = real.cookie();
    const d2 = real.drafts.add({ owner: "U-ME", action: "own-note", title: "Note", payload: { to: "Bianchi, Luca" }, meta: { userId: "F".repeat(32) }, lang: "en", author: "app" });
    expect((await real.post(`/api/drafts/${d2.id}/approve`, c2)).status).toBe(200);
    expect(real.seen.filter((r) => r.path === "/api/emails").map((r) => (r.body as { userIds: string[] }).userIds)).toEqual([["F".repeat(32)]]);
    expect(real.drafts.get("U-ME", d2.id)?.delivery).toEqual({ via: "strategy", to: "Bianchi, Luca" });
  });

  it("an email with no recipient at all is refused before Library is called", async () => {
    const appModule: AppModule = { actions: { "own-note": { label: inEveryLang("Own note"), editable: {}, email: () => ({ to: [], subject: "Note", text: "Hello" }) } } };
    const app = await serve("strategy", happyLibrary, appModule);
    const c = app.cookie();
    const draft = app.drafts.add({ owner: "U-ME", action: "own-note", title: "Note", payload: {}, lang: "en", author: "app" });
    const res = await app.post(`/api/drafts/${draft.id}/approve`, c);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe(appConfig.ui.en.unknownRecipient);
    expect(app.seen.some((r) => r.path === "/api/emails")).toBe(false);
    expect(app.drafts.get("U-ME", draft.id)?.status).toBe("pending");
  });

  it("with test mode off: the same draft goes to its own recipients, with no test markers", async () => {
    const app = await serve("strategy", happyLibrary);
    const c = app.cookie();
    const draft = app.drafts.add(testEmail("U-ME", "en"));
    const list = (await (await app.get("/api/drafts?lang=en", c)).json()) as { actions: Record<string, { testToMe: boolean }> };
    expect(list.actions.email?.testToMe).toBe(false);
    await app.post(`/api/drafts/${draft.id}/approve`, c);
    const sent = app.seen.find((r) => r.path === "/api/emails");
    expect((sent?.body as { subject: string }).subject).toBe(appConfig.ui.en.emailTestSubject);
    expect(String((sent?.body as { content: string }).content)).not.toContain("Intended recipient");
    expect(app.lines(app.files.outbox).at(-1)).not.toHaveProperty("test");
  });

  it("the shell gets the delivery mode and the sample questions", async () => {
    const app = await serve("strategy", happyLibrary);
    const c = app.cookie();
    const me = (await (await app.get("/api/me", c)).json()) as { app: { emailDelivery: string } };
    expect(me.app.emailDelivery).toBe("strategy");
    const info = (await (await app.get("/api/app", c)).json()) as { sampleQuestions: unknown };
    expect(info.sampleQuestions).toEqual(appConfig.assistant.sampleQuestions);
  });
});
