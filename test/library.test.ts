// Library REST client against a fake Strategy (fetch stub): headers, refresh on 401, errors, no token in any output.
import { describe, expect, it } from "vitest";
import { LibraryClient, LibraryError, queryString, type LibraryCall, type MetadataMethod } from "../src/mosaic/library.js";
import { LoginRequired } from "../src/mosaic/oauth.js";

const TOKEN = "AT-must-not-leak";

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeLibrary(answer: (req: Seen, n: number) => Response) {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const req = { method: init.method ?? "GET", url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(req);
    return answer(req, seen.length);
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

function client(fetchImpl: typeof fetch, refreshes: { n: number } = { n: 0 }, calls: LibraryCall[] = []) {
  let token = TOKEN;
  const auth = {
    token: async () => token,
    refresh: async () => {
      refreshes.n++;
      token = `${TOKEN}-2`;
    },
  };
  return new LibraryClient("https://studio.example.com", auth, (c) => calls.push(c), fetchImpl);
}

describe("Library REST client", () => {
  it("sends the session's token in X-MSTR-AuthToken, under /MicroStrategyLibrary, and no cookie", async () => {
    const { seen, fetchImpl } = fakeLibrary(() => json(200, { id: "39DB", fullName: "Veneselli, Alex" }, { "Set-Cookie": "library-ingress=x" }));
    expect(await client(fetchImpl).userInfo()).toEqual({ id: "39DB", fullName: "Veneselli, Alex" });
    expect(seen[0]?.url).toBe("https://studio.example.com/MicroStrategyLibrary/api/sessions/userInfo");
    expect(seen[0]?.headers["X-MSTR-AuthToken"]).toBe(TOKEN);
    expect(Object.keys(seen[0]?.headers ?? {}).map((h) => h.toLowerCase())).not.toContain("cookie");
  });

  it("picks the default email address", async () => {
    const { fetchImpl } = fakeLibrary(() =>
      json(200, {
        addresses: [
          { deliveryType: "file", physicalAddress: "/tmp", isDefault: true },
          { deliveryType: "email", physicalAddress: "other@example.com", isDefault: false },
          { deliveryType: "email", physicalAddress: "me@example.com", isDefault: true, deviceId: "1D2E" },
        ],
      }),
    );
    expect(await client(fetchImpl).defaultEmailAddress("39DB")).toEqual({ address: "me@example.com", deviceId: "1D2E" });
  });

  it("posts the email to /api/v2/emails with the device, and accepts 204", async () => {
    const calls: LibraryCall[] = [];
    const { seen, fetchImpl } = fakeLibrary(() => new Response(null, { status: 204 }));
    await client(fetchImpl, { n: 0 }, calls).sendEmail({ recipients: ["me@example.com"], subject: "Ciao", content: "Testo", deviceId: "1D2E" });
    expect(seen[0]).toMatchObject({ method: "POST", url: "https://studio.example.com/MicroStrategyLibrary/api/v2/emails" });
    expect(seen[0]?.body).toEqual({ recipients: ["me@example.com"], subject: "Ciao", content: "Testo", deviceId: "1D2E" });
    expect(calls).toEqual([expect.objectContaining({ method: "POST", path: "/api/v2/emails", status: 204 })]);
  });

  it("finds Strategy users by name, as Library's share dialog does: users only, no group, no address kept", async () => {
    const calls: LibraryCall[] = [];
    const { seen, fetchImpl } = fakeLibrary(() =>
      json(200, [
        { id: "A".repeat(32), name: "Rossi, Anna", abbreviation: "arossi", type: 34, subtype: 8704, enabled: true, defaultEmailAddress: "anna@example.com" },
        { id: "B".repeat(32), name: "Rossi team", type: 34, subtype: 8705, enabled: true },
        { id: "C".repeat(32), name: "Rossi, Carlo", abbreviation: "crossi", type: 34, subtype: 8704, enabled: false, defaultEmailAddress: "" },
      ]),
    );
    const users = await client(fetchImpl, { n: 0 }, calls).searchUsers("Ros si", 20);
    expect(seen[0]?.url).toBe("https://studio.example.com/MicroStrategyLibrary/api/collaboration/recipients?searchTerm=Ros%20si&searchPattern=CONTAINS&limit=20");
    expect(users).toEqual([
      { id: "A".repeat(32), name: "Rossi, Anna", login: "arossi", enabled: true, hasEmail: true },
      { id: "C".repeat(32), name: "Rossi, Carlo", login: "crossi", enabled: false, hasEmail: false },
    ]);
    expect(JSON.stringify(users)).not.toContain("@");
    expect(calls).toEqual([expect.objectContaining({ method: "GET", path: "/api/collaboration/recipients?searchTerm=Ros%20si&searchPattern=CONTAINS&limit=20", status: 200 })]);
  });

  it("sends to Strategy users by ID through /api/emails, in the shape Library's own emails use", async () => {
    const { seen, fetchImpl } = fakeLibrary(() => new Response(null, { status: 204 }));
    await client(fetchImpl).sendEmailToUsers({ userIds: ["39DB"], subject: "Ciao", content: "Cara Maria,\n<b>a presto</b> & grazie" });
    expect(seen[0]).toMatchObject({ method: "POST", url: "https://studio.example.com/MicroStrategyLibrary/api/emails" });
    expect(seen[0]?.body).toEqual({
      notificationType: "DOSSIER_COMMENT",
      userIds: ["39DB"],
      subject: "Ciao",
      content: "Cara Maria,<br>&lt;b&gt;a presto&lt;/b&gt; &amp; grazie",
      isHTML: "true",
    });
  });

  it("refreshes once on 401 and retries with the new token", async () => {
    const refreshes = { n: 0 };
    const { seen, fetchImpl } = fakeLibrary((_req, n) => (n === 1 ? json(401, { code: "ERR009", message: "The user's session has expired" }) : json(200, { id: "39DB" })));
    expect((await client(fetchImpl, refreshes).userInfo()).id).toBe("39DB");
    expect(refreshes.n).toBe(1);
    expect(seen[1]?.headers["X-MSTR-AuthToken"]).toBe(`${TOKEN}-2`);
  });

  it("asks for a new login when the token fails again after the refresh", async () => {
    const { fetchImpl } = fakeLibrary(() => json(401, { code: "ERR009", message: "The user's session has expired" }));
    await expect(client(fetchImpl).userInfo()).rejects.toBeInstanceOf(LoginRequired);
  });

  it("reports Library's error code and ticket, never the token", async () => {
    const calls: LibraryCall[] = [];
    const { fetchImpl } = fakeLibrary(() => json(403, { code: "ERR014", message: "The following privilege(s) are required: Send to Email", ticketId: "abc123" }));
    const e = await client(fetchImpl, { n: 0 }, calls).sendEmail({ recipients: ["me@example.com"], subject: "s", content: "c" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LibraryError);
    expect(e).toMatchObject({ status: 403, code: "ERR014", ticketId: "abc123" });
    expect((e as Error).message).toContain("Send to Email");
    expect(JSON.stringify(calls) + (e as Error).message).not.toContain(TOKEN);
  });
});

describe("metadata(), the app's own paths (F-163)", () => {
  it("GETs a path with the project's header and the query encoded, an array as the parameter repeated", async () => {
    const calls: LibraryCall[] = [];
    const { seen, fetchImpl } = fakeLibrary(() => json(200, { name: "Shared Reports" }));
    const answer = await client(fetchImpl, { n: 0 }, calls).metadata("GET", "/api/folders/0D3A", { projectId: "B19D", query: { type: "8,3,55,18", offset: 0, limit: 200, extra: undefined, getAncestors: true } });
    expect(answer).toEqual({ name: "Shared Reports" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.url).toBe("https://studio.example.com/MicroStrategyLibrary/api/folders/0D3A?type=8%2C3%2C55%2C18&offset=0&limit=200&getAncestors=true");
    expect(seen[0]!.headers).toMatchObject({ "X-MSTR-AuthToken": TOKEN, "X-MSTR-ProjectID": "B19D", Accept: "application/json" });
    expect(seen[0]!.headers["Content-Type"]).toBeUndefined();
    expect(queryString({ type: [3, 55], name: "a b", pattern: 4 })).toBe("type=3&type=55&name=a+b&pattern=4");
    expect(queryString(undefined)).toBe("");
    // the audit line: method, path with its query, status, time; no header
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "GET", path: "/api/folders/0D3A?type=8%2C3%2C55%2C18&offset=0&limit=200&getAncestors=true", status: 200 });
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
  });

  it("POSTs a search with its JSON body, and no project header when none is given", async () => {
    const { seen, fetchImpl } = fakeLibrary(() => json(200, { relationships: { usesObjects: [] } }));
    const body = { usedByOneOf: ["27D3"], relationshipSearchFlags: 3, scope: { depth: 10, typeMap: {} } };
    await client(fetchImpl).metadata("POST", "/api/searches/dependents/relationships/query", { body });
    expect(seen[0]).toMatchObject({ method: "POST", url: "https://studio.example.com/MicroStrategyLibrary/api/searches/dependents/relationships/query", body });
    expect(seen[0]!.headers["Content-Type"]).toBe("application/json");
    expect(seen[0]!.headers["X-MSTR-ProjectID"]).toBeUndefined();
  });

  it("refuses another method, a path outside /api/ and a GET with a body, before any network call", async () => {
    const { seen, fetchImpl } = fakeLibrary(() => json(200, {}));
    const c = client(fetchImpl);
    for (const method of ["PATCH", "HEAD", "OPTIONS"]) {
      await expect(c.metadata(method as MetadataMethod, "/api/objects/1")).rejects.toThrow(/not a metadata call/);
    }
    await expect(c.metadata("DELETE", "/api/objects/1", { body: {} })).rejects.toThrow(/a DELETE takes no body/);
    for (const name of ["Authorization", "X-MSTR-AuthToken", "X-MSTR-ProjectID", "Cookie"]) {
      await expect(c.metadata("GET", "/api/objects/1", { headers: { [name]: "x" } })).rejects.toThrow(/not a header of the call's own/);
    }
    await expect(c.metadata("GET", "/api/objects/1", { headers: { "X-MSTR-MS-Instance": "a\r\nX-Evil: 1" } })).rejects.toThrow(/not a header of the call's own/);
    const escapes = ["/api/%2e%2e/%2e%2e/collaboration/x", "/api/.%2E/x", "/api/%2E%2E\\%2E%2E\\x", "/api/./x", "/api/a/../../x", "/api/objects/%41"];
    for (const path of ["/objects/1", "api/objects/1", "/api/objects/1?type=3", "/api/objects/1#x", "/api/../auth/login", "/api//objects", "https://elsewhere.example.com/api/x", "/api/objects/a b", ...escapes]) {
      await expect(c.metadata("GET", path)).rejects.toThrow(/not an API path/);
    }
    await expect(c.metadata("GET", "/api/objects/1", { body: {} })).rejects.toThrow(/a GET takes no body/);
    expect(seen).toHaveLength(0);
  });

  it("sends a PUT with its body and a DELETE with a Library header of its own, the token and project as always (F-180)", async () => {
    const { seen, fetchImpl } = fakeLibrary(() => new Response(null, { status: 204 }));
    const c = client(fetchImpl);
    expect(await c.metadata("PUT", "/api/reports/R1/instances/I1/prompts/answers", { projectId: "B19D", body: { prompts: [] } })).toBeUndefined();
    await c.metadata("DELETE", "/api/model/reports/R1/instances", { projectId: "B19D", headers: { "X-MSTR-MS-Instance": "I1" } });
    expect(seen.map((r) => r.method)).toEqual(["PUT", "DELETE"]);
    expect(seen[0]!.headers["Content-Type"]).toBe("application/json");
    expect(seen[1]!.headers).toMatchObject({ "X-MSTR-MS-Instance": "I1", "X-MSTR-AuthToken": TOKEN, "X-MSTR-ProjectID": "B19D" });
  });

  it("refreshes once on 401 and keeps the project's header on the retry", async () => {
    const refreshes = { n: 0 };
    const { seen, fetchImpl } = fakeLibrary((_req, n) => (n === 1 ? json(401, { code: "ERR009", message: "expired" }) : json(200, { id: "x" })));
    await client(fetchImpl, refreshes).metadata("GET", "/api/model/tables/7A", { projectId: "B19D" });
    expect(refreshes.n).toBe(1);
    expect(seen[1]!.headers).toMatchObject({ "X-MSTR-AuthToken": `${TOKEN}-2`, "X-MSTR-ProjectID": "B19D" });
  });

  it("gives Library's status and code on an error, and the token in no error, audit line or network failure", async () => {
    const calls: LibraryCall[] = [];
    const { fetchImpl } = fakeLibrary(() => json(403, { code: "ERR017", message: "does not have Read access to the object", ticketId: "t1" }));
    const e = await client(fetchImpl, { n: 0 }, calls).metadata("GET", "/api/objects/1", { projectId: "P", query: { type: 3 } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LibraryError);
    expect(e).toMatchObject({ status: 403, code: "ERR017", ticketId: "t1" });
    const down = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as typeof fetch;
    const e2 = await client(down).metadata("GET", "/api/projects").catch((x: unknown) => x);
    expect(e2).toMatchObject({ status: 0 });
    for (const text of [JSON.stringify(calls), String(e), JSON.stringify(e), (e as Error).stack ?? "", String(e2), (e2 as Error).stack ?? ""]) expect(text).not.toContain(TOKEN);
  });

  it("reads the Modeling service's error envelope: errors[0]'s code and iServerCode in the call record, never its text", async () => {
    const calls: LibraryCall[] = [];
    const { fetchImpl } = fakeLibrary(() => json(400, { errors: [{ code: "X1", message: "m", iServerCode: -2147217373 }] }));
    const e = await client(fetchImpl, { n: 0 }, calls).metadata("GET", "/api/model/attributes/7A", { projectId: "P", query: { showExpressionAs: "tree" } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LibraryError);
    expect(e).toMatchObject({ status: 400, code: "X1", ticketId: undefined, iServerCode: -2147217373 });
    // the error's own text uses errors[0]'s as it uses a classic error's; an app's own client may replace it
    expect((e as Error).message).toBe("Strategy Library: m (X1)");
    expect(calls).toEqual([{ method: "GET", path: "/api/model/attributes/7A?showExpressionAs=tree", status: 400, ms: expect.any(Number), code: "X1", iServerCode: -2147217373 }]);
    expect(calls[0]).not.toHaveProperty("message");
  });

  it("still reads a classic error's code, ticket and iServerCode at the top level", async () => {
    const calls: LibraryCall[] = [];
    const { fetchImpl } = fakeLibrary(() => json(400, { code: "ERR006", message: "Invalid input", ticketId: "t", iServerCode: -1 }));
    const e = await client(fetchImpl, { n: 0 }, calls).metadata("GET", "/api/objects/1").catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 400, code: "ERR006", ticketId: "t", iServerCode: -1, message: "Strategy Library: Invalid input (ERR006)" });
    expect(calls).toEqual([{ method: "GET", path: "/api/objects/1", status: 400, ms: expect.any(Number), code: "ERR006", ticketId: "t", iServerCode: -1 }]);
  });

  it("gives no code for a body that is not JSON or holds no error, and still records the call", async () => {
    const answers: (() => Response)[] = [
      () => new Response("<html><body>Bad gateway</body></html>", { status: 502, headers: { "Content-Type": "text/html" } }),
      () => new Response(null, { status: 500 }),
      () => json(400, { errors: [] }),
      () => json(400, { errors: [null] }),
      () => json(400, { errors: "x" }),
      () => json(400, []),
      () => json(400, { errors: [{ code: 7, ticketId: 1, iServerCode: "-1" }] }),
    ];
    for (const answer of answers) {
      const calls: LibraryCall[] = [];
      const { fetchImpl } = fakeLibrary(answer);
      const e = await client(fetchImpl, { n: 0 }, calls).metadata("GET", "/api/model/tables/7A").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(LibraryError);
      const { status } = e as LibraryError;
      expect(e).toMatchObject({ code: undefined, ticketId: undefined, iServerCode: undefined, message: `Strategy Library: HTTP ${status}` });
      expect(calls).toEqual([{ method: "GET", path: "/api/model/tables/7A", status, ms: expect.any(Number) }]);
    }
  });
});
