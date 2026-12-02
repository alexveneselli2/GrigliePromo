import { describe, expect, it } from "vitest";
import { ensureFreshToken, finishLogin, identityFromTokens, issMatches, LoginFailed, LoginRequired, StrategyOAuth } from "../src/mosaic/oauth.js";
import { readCookie, SessionStore } from "../src/web/session.js";

const jwt = (claims: object) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2ln`;

const newOAuth = (lines: string[] = []) =>
  new StrategyOAuth({
    mcpUrl: "https://studio.example.com/collaboration/mcp/mosaic",
    redirectUri: "http://127.0.0.1:3000/",
    clientName: "test",
    log: (l) => lines.push(l),
  });

describe("issMatches", () => {
  it("accepts a missing iss (the server does not send it)", () => {
    expect(issMatches(undefined, "https://studio.example.com/collaboration")).toBe(true);
  });

  it("accepts only the issuer", () => {
    expect(issMatches("https://studio.example.com/collaboration", "https://studio.example.com/collaboration")).toBe(true);
    expect(issMatches("https://evil.example.com", "https://studio.example.com/collaboration")).toBe(false);
    expect(issMatches("https://studio.example.com/collaboration", undefined)).toBe(false);
  });
});

describe("identityFromTokens", () => {
  it("prefers the id_token claims and returns only display claims", () => {
    const id = identityFromTokens({
      access_token: "opaque-access",
      token_type: "Bearer",
      id_token: jwt({ sub: "u-1", name: "Mia Roma", preferred_username: "mia.roma", email: "roma@example.com", secret_claim: "x" }),
    });
    expect(id).toEqual({
      source: "id_token",
      name: "Mia Roma",
      username: "mia.roma",
      email: "roma@example.com",
      subject: "u-1",
      claimNames: ["sub", "name", "preferred_username", "email", "secret_claim"],
    });
    expect(JSON.stringify(id)).not.toContain("opaque-access");
  });

  it("falls back to a JWT access token, then to nothing", () => {
    expect(identityFromTokens({ access_token: jwt({ username: "mia.hq" }), token_type: "Bearer" }).username).toBe("mia.hq");
    expect(identityFromTokens({ access_token: "opaque", token_type: "Bearer" }).source).toBe("none");
  });
});

describe("SessionAuth", () => {
  it("logs token field names, never token values", () => {
    const lines: string[] = [];
    const s = newOAuth(lines).newSession();
    s.saveTokens({ access_token: "AT-secret-value", refresh_token: "RT-secret-value", token_type: "Bearer", expires_in: 3600 });
    expect(s.signedIn).toBe(true);
    expect(lines.join("\n")).toContain("access_token");
    expect(lines.join("\n")).not.toMatch(/secret-value/);
  });

  it("rejects a callback whose state does not match, before any network call", async () => {
    const oauth = newOAuth();
    const s = oauth.newSession();
    s.state();
    s.saveCodeVerifier("verifier");
    await expect(finishLogin(oauth, s, { code: "c", state: "other", iss: undefined })).rejects.toBeInstanceOf(LoginFailed);
  });

  it("rejects a callback with no login in progress", async () => {
    const oauth = newOAuth();
    await expect(finishLogin(oauth, oauth.newSession(), { code: "c", state: "s", iss: undefined })).rejects.toThrow(/no login in progress/);
  });

  it("asks for a login when there are no tokens, and does nothing when the token is fresh", async () => {
    const oauth = newOAuth();
    const s = oauth.newSession();
    await expect(ensureFreshToken(oauth, s)).rejects.toBeInstanceOf(LoginRequired);
    s.saveTokens({ access_token: "a", token_type: "Bearer", expires_in: 3600 });
    await expect(ensureFreshToken(oauth, s)).resolves.toBeUndefined();
  });
});

describe("SessionStore", () => {
  it("expires idle sessions and rotates ids", () => {
    let t = 0;
    const store = new SessionStore<string>(1000, () => t);
    const s = store.create("data");
    expect(store.get(s.id)?.data).toBe("data");
    const next = store.rotate(s);
    expect(next.id).not.toBe(s.id);
    expect(store.get(s.id)).toBeUndefined();
    t = 2000;
    expect(store.get(next.id)).toBeUndefined();
  });

  it("reads one cookie from the header", () => {
    expect(readCookie("a=1; mia_sid=abc%2D; b=2", "mia_sid")).toBe("abc-");
    expect(readCookie("a=1", "mia_sid")).toBeUndefined();
    expect(readCookie("mia_sid=%E0%A4%A", "mia_sid")).toBeUndefined();
    expect(readCookie(undefined, "mia_sid")).toBeUndefined();
  });
});
