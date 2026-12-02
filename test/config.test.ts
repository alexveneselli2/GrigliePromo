import { describe, expect, it } from "vitest";
import { loadConfig, mask, parseConfig } from "../src/config.js";

describe("parseConfig", () => {
  it("derives the Mosaic MCP URL and the OAuth callback, with defaults", () => {
    const c = parseConfig("STRATEGY_BASE_URL=https://studio.example.com\n");
    expect(c.mosaicMcpUrl).toBe("https://studio.example.com/collaboration/mcp/mosaic");
    expect(c.port).toBe(3000);
    expect(c.oauthRedirectUri).toBe("http://127.0.0.1:3000/");
    expect(c.oauthClientId).toBeUndefined();
    expect(c.anthropicApiKey).toBeUndefined();
    expect(c.orchestratorModel).toBe("claude-sonnet-5-5");
    expect(c.maxBudgetUsd).toBe(0.5);
    expect(c.emailDelivery).toBe("simulated");
  });

  it("sends approved emails through Strategy only when asked, and accepts no other value", () => {
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_EMAIL_DELIVERY=strategy\n").emailDelivery).toBe("strategy");
    expect(() => parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_EMAIL_DELIVERY=smtp\n")).toThrow(/MIA_EMAIL_DELIVERY/);
  });

  it("takes a postgres DATABASE_URL for the write-back, and names only the variable when it is wrong", () => {
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\n").databaseUrl).toBeUndefined();
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nDATABASE_URL=postgresql://u:p@h:5432/d\n").databaseUrl).toBe("postgresql://u:p@h:5432/d");
    let message = "";
    try {
      parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nDATABASE_URL=mysql://u:SECRET@h/d\n");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).not.toMatch(/SECRET/);
  });

  it("sends every email only to the approver when MIA_EMAIL_TEST_TO_ME is true, and is off by default (D-017)", () => {
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\n").emailTestToMe).toBe(false);
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_EMAIL_TEST_TO_ME=true\n").emailTestToMe).toBe(true);
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_EMAIL_TEST_TO_ME=false\n").emailTestToMe).toBe(false);
    expect(() => parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_EMAIL_TEST_TO_ME=yes\n")).toThrow(/MIA_EMAIL_TEST_TO_ME/);
  });

  it("follows PORT and treats empty assignments as unset", () => {
    const c = parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nPORT=4000\nANTHROPIC_API_KEY=\n");
    expect(c.oauthRedirectUri).toBe("http://127.0.0.1:4000/");
    expect(c.anthropicApiKey).toBeUndefined();
  });

  it("does not touch process.env", () => {
    parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_ANALYST_MODEL=probe-only\n");
    expect(process.env.MIA_ANALYST_MODEL).toBeUndefined();
  });

  it.each([
    ["missing", ""],
    ["a path", "STRATEGY_BASE_URL=https://studio.example.com/MicroStrategyLibrary"],
    ["a trailing slash", "STRATEGY_BASE_URL=https://studio.example.com/"],
    ["not http", "STRATEGY_BASE_URL=ftp://studio.example.com"],
  ])("rejects a base URL that is %s", (_, text) => {
    expect(() => parseConfig(text)).toThrow(/STRATEGY_BASE_URL/);
  });

  it("names the variable but never echoes its value", () => {
    const secretish = "sk-not-a-real-value-123456";
    try {
      parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${secretish}\n`);
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toMatch(/PORT/);
      expect(String(e)).not.toContain(secretish);
    }
  });
});

describe("hosted configuration", () => {
  const hosted = "STRATEGY_BASE_URL=https://studio.example.com\nPUBLIC_URL=https://mia.onrender.com\nPORT=10000\n";

  it("uses the public address as callback, with no trailing slash, and listens on all interfaces", () => {
    const c = parseConfig(hosted);
    expect(c.hosted).toBe(true);
    expect(c.appBaseUrl).toBe("https://mia.onrender.com");
    expect(c.oauthRedirectUri).toBe("https://mia.onrender.com");
    expect(c.listenHost).toBe("0.0.0.0");
    expect(c.port).toBe(10000);
  });

  it("keeps the loopback callback with its slash when PUBLIC_URL is unset", () => {
    const c = parseConfig("STRATEGY_BASE_URL=https://studio.example.com\n");
    expect(c.hosted).toBe(false);
    expect(c.listenHost).toBe("127.0.0.1");
    expect(c.oauthRedirectUri).toBe("http://127.0.0.1:3000/");
  });

  it("listens on every interface in a container while the callback stays on the loopback (F-152)", () => {
    const c = parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nPORT=3004\nMIA_LISTEN_HOST=0.0.0.0\n");
    expect(c.hosted).toBe(false);
    expect(c.listenHost).toBe("0.0.0.0");
    expect(c.appBaseUrl).toBe("http://127.0.0.1:3004");
    expect(c.oauthRedirectUri).toBe("http://127.0.0.1:3004/");
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nPUBLIC_URL=https://mia.onrender.com\nMIA_LISTEN_HOST=127.0.0.1\n").listenHost).toBe("0.0.0.0");
    expect(() => parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_LISTEN_HOST=192.168.1.10\n")).toThrow(/MIA_LISTEN_HOST/);
  });

  it.each([["a trailing slash", "https://mia.onrender.com/"], ["a path", "https://mia.onrender.com/app"], ["http", "http://mia.onrender.com"]])("rejects a public URL with %s", (_, v) => {
    expect(() => parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPUBLIC_URL=${v}\n`)).toThrow(/PUBLIC_URL/);
  });

  it("reads the platform's environment when there is no file, and only the keys it knows", () => {
    const c = loadConfig("/nonexistent/.env.local", { STRATEGY_BASE_URL: "https://studio.example.com", PUBLIC_URL: "https://mia.onrender.com", ANTHROPIC_API_KEY: "k-test", PATH: "/usr/bin", HOME: "/root" });
    expect(c.anthropicApiKey).toBe("k-test");
    expect(c.hosted).toBe(true);
    expect(() => loadConfig("/nonexistent/.env.local", { PATH: "/usr/bin" })).toThrow(/Missing/);
  });
});

describe("mask", () => {
  it("shows the first 4 characters and the length", () => {
    expect(mask("abcdefghijkl")).toBe("abcd… (12 chars)");
  });

  it("handles empty values", () => {
    expect(mask("")).toBe("(empty)");
    expect(mask(undefined)).toBe("(empty)");
  });
});
