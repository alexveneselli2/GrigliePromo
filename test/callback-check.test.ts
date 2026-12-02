import { describe, expect, it } from "vitest";
import { followAuthorization } from "../src/mosaic/callback-check.js";

const START = new URL("https://studio.example.com/collaboration/authorize?client_id=c&redirect_uri=x&state=s&code_challenge=ch");

/** A fake Strategy server: one response per address, matched without the query. */
function server(routes: Record<string, () => Response>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    const route = routes[`${u.origin}${u.pathname}`];
    if (!route) throw new Error(`unexpected ${u.href}`);
    return route();
  }) as typeof fetch;
}

const redirect = (status: number, location: string) => () => new Response(null, { status, headers: { location } });
const json = (status: number, body: object) => () => Response.json(body, { status });

describe("followAuthorization", () => {
  it("accepts a callback when Library sends the browser to its login page", async () => {
    const r = await followAuthorization(
      START,
      "http://127.0.0.1:3000/",
      server({
        "https://studio.example.com/collaboration/authorize": redirect(302, "/Library/oauth2/authorize?client_id=c&state=s"),
        "https://studio.example.com/Library/oauth2/authorize": redirect(303, "https://studio.example.com/Library/auth/ui/loginPage"),
      }),
    );
    expect(r.verdict).toBe("accepted");
    expect(r.reason).toBe("login page https://studio.example.com/Library/auth/ui/loginPage");
    expect(r.hops).toEqual(["302 https://studio.example.com/collaboration/authorize", "303 https://studio.example.com/Library/oauth2/authorize"]);
    expect(r.hops.join(" ")).not.toMatch(/state|code_challenge/);
  });

  it("accepts a callback when Library sends the browser on to the company's identity provider (F-160)", async () => {
    const r = await followAuthorization(
      START,
      "http://127.0.0.1:3010/",
      server({
        "https://studio.example.com/collaboration/authorize": redirect(302, "https://studio.example.com/Library/oauth2/authorize?client_id=c&state=s"),
        "https://studio.example.com/Library/oauth2/authorize": redirect(303, "https://studio.example.com/Library/saml/authenticate"),
        // never reached: the verdict is given when Library's authorize lets the browser go on
        "https://studio.example.com/Library/saml/authenticate": redirect(303, "https://idp.example.com/tenant-id/saml2?SAMLRequest=x"),
      }),
    );
    expect(r).toMatchObject({ verdict: "accepted", reason: "sign-in at https://studio.example.com/Library/saml/authenticate" });
    expect(r.hops).toEqual(["302 https://studio.example.com/collaboration/authorize", "303 https://studio.example.com/Library/oauth2/authorize"]);
  });

  it("rejects a callback on Library's redirect_uri error (F-034)", async () => {
    const r = await followAuthorization(
      START,
      "https://app.example.com",
      server({
        "https://studio.example.com/collaboration/authorize": redirect(302, "/Library/oauth2/authorize"),
        "https://studio.example.com/Library/oauth2/authorize": json(400, { error_description: "OAuth 2.0 Parameter: redirect_uri", error: "invalid_request" }),
      }),
    );
    expect(r).toMatchObject({ verdict: "rejected", reason: "invalid_request: OAuth 2.0 Parameter: redirect_uri" });
  });

  it("accepts a callback that the server redirects to, even with an error", async () => {
    const r = await followAuthorization(
      START,
      "https://app.example.com",
      server({ "https://studio.example.com/collaboration/authorize": redirect(302, "https://app.example.com/?error=access_denied&state=s") }),
    );
    expect(r).toMatchObject({ verdict: "accepted", reason: "back to the callback with error access_denied" });
  });

  it("calls any other answer unclear", async () => {
    const r = await followAuthorization(
      START,
      "https://app.example.com",
      server({ "https://studio.example.com/collaboration/authorize": json(400, { error: "invalid_client" }) }),
    );
    expect(r).toMatchObject({ verdict: "unclear", reason: "invalid_client: " });
  });
});
