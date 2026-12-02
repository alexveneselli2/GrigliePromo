// Mosaic MCP client for one app session: Streamable HTTP with the session's OAuth provider,
// so every request carries that user's access token (and a 401 triggers one refresh).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { LoginRequired } from "./oauth.js";

/** A Mosaic tool returned isError. The message is Mosaic's own text. */
export class MosaicToolError extends Error {
  constructor(
    readonly tool: string,
    message: string,
  ) {
    super(message);
    this.name = "MosaicToolError";
  }
}

export async function withMosaic<T>(mcpUrl: string, authProvider: OAuthClientProvider, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "mia", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { authProvider });
  try {
    await client.connect(transport);
    return await fn(client);
  } catch (e) {
    // The transport already tried a refresh on 401: the user has to sign in again.
    if (e instanceof UnauthorizedError) throw new LoginRequired("Mosaic rejected the token after a refresh");
    throw e;
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Calls a tool and returns its text content. */
export async function callText(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const res = await client.callTool({ name, arguments: args });
  const content = "content" in res && Array.isArray(res.content) ? (res.content as { type: string; text?: string }[]) : [];
  const text = content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
  if (res.isError) throw new MosaicToolError(name, text || "error with no message");
  return text;
}
