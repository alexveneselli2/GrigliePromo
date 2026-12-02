// The embedded Strategy dashboard (kit v0.6; Sprint 0's D-010, F-039, F-248): the server offers a dashboard only on the
// environment the app signs in to, and the audit line of the login window keeps the shape of Library's message, never a value.
import { describe, expect, it } from "vitest";
import { embeddableDashboard, embedReport } from "../src/web/embed.js";

const BASE = "https://env.example.com";
const URL_ = `${BASE}/MicroStrategyLibrary/app/66B89B6C2D4C3BAA1569619D42AD5AC6/7889DA8011E93B9525050080EF55EFEA`;

describe("the dashboard the server offers", () => {
  it("is the configured one on the environment the app signs in to, with Library's login dialog in its login mode", () => {
    expect(embeddableDashboard({ url: URL_, name: " Store performance ", loginMode: 1048576 }, BASE)).toEqual({
      url: URL_,
      name: "Store performance",
      loginUrl: `${BASE}/MicroStrategyLibrary/auth/login-dialog.jsp?loginMode=1048576`,
    });
  });
  it("has no login window without a login mode, and no name when none is given", () => {
    expect(embeddableDashboard({ url: URL_ }, `${BASE}/`)).toEqual({ url: URL_, name: null, loginUrl: null });
    expect(embeddableDashboard({ url: URL_, loginMode: 0 }, BASE)?.loginUrl).toBeNull();
    expect(embeddableDashboard({ url: URL_, loginMode: 1.5 }, BASE)?.loginUrl).toBeNull();
  });
  it("is none on another host, another port or scheme, with credentials in the address, or with no environment set", () => {
    expect(embeddableDashboard({ url: URL_ }, "https://other.example.com")).toBeNull();
    expect(embeddableDashboard({ url: URL_.replace(BASE, `${BASE}:8443`) }, BASE)).toBeNull();
    expect(embeddableDashboard({ url: URL_.replace("https:", "http:") }, BASE.replace("https:", "http:"))).toBeNull();
    expect(embeddableDashboard({ url: URL_.replace("https://", "https://u:p@") }, BASE)).toBeNull();
    expect(embeddableDashboard({ url: URL_ }, "")).toBeNull();
    expect(embeddableDashboard({ url: URL_ }, undefined)).toBeNull();
    expect(embeddableDashboard(undefined, BASE)).toBeNull();
    expect(embeddableDashboard({ url: "not a url" }, BASE)).toBeNull();
    expect(embeddableDashboard({ url: "javascript:alert(1)" }, BASE)).toBeNull();
  });
  it("takes plain http on a loopback address only, for a test Strategy", () => {
    expect(embeddableDashboard({ url: "http://127.0.0.1:4100/MicroStrategyLibrary/app/P/D" }, "http://127.0.0.1:4100")?.url).toBe("http://127.0.0.1:4100/MicroStrategyLibrary/app/P/D");
  });
});

describe("the login window's audit line", () => {
  it("keeps how the window ended and the message's shape", () => {
    expect(embedReport({ via: "message", type: "object", fields: ["status", "loginMode"], ms: 1234.6 })).toEqual({ via: "message", message: { type: "object", fields: ["status", "loginMode"] }, ms: 1235 });
    expect(embedReport({ via: "message", type: "string", fields: [], length: 7, letters: true, ms: 10 })).toEqual({ via: "message", message: { type: "string", fields: [], length: 7, letters: true }, ms: 10 });
    expect(embedReport({ via: "closed", type: "undefined", fields: [], ms: 0 })).toEqual({ via: "closed", message: { type: "undefined", fields: [] }, ms: 0 });
  });
  it("drops anything that could carry a value: a field name that is not a name, a text, a value, extra keys", () => {
    expect(embedReport({ via: "message", type: "object", fields: ["eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln"], ms: 1 })).toBeNull();
    expect(embedReport({ via: "message", type: "string", fields: [], length: "7", letters: true, ms: 1 })).toBeNull();
    expect(embedReport({ via: "message", type: "string", fields: [], letters: true, ms: 1 })).toBeNull();
    expect(embedReport({ via: "message", type: "object", fields: Array.from({ length: 11 }, (_, i) => `f${i}`), ms: 1 })).toBeNull();
    expect(embedReport({ via: "opened", type: "object", fields: [], ms: 1 })).toBeNull();
    expect(embedReport({ via: "closed", type: "object", fields: [], ms: 600_000 })).toBeNull();
    expect(embedReport(null)).toBeNull();
    const kept = embedReport({ via: "message", type: "object", fields: ["token"], ms: 5, token: "AT-must-not-leak", value: "secret" });
    expect(JSON.stringify(kept)).not.toMatch(/AT-must-not-leak|secret/);
  });
});
