// Email through Strategy (D-015): an approval action that every MIA app gets, and the "mia" tool that lets MIA Assistant
// propose one. The recipients are Strategy users only, as Strategy knows them: the signed-in person ("me") and the
// users or groups listed in src/app.config.ts email.recipients, by their Strategy ID. Strategy finds their addresses
// and sends from its own address (F-068). Free email addresses are not supported: POST /api/v2/emails failed (F-069).
// Rule 5 holds: the model only drafts. A person approves, and only then does the server ask Strategy to send.
// Kit v0.5: a recipient with offerToAssistant: false is kept for the app's own actions, and email.offerToAssistant: false
// gives MIA Assistant no propose_email at all; the app's actions still send.
// With MIA_EMAIL_DELIVERY=simulated (the default) an approved email goes to var/outbox.jsonl and nothing is sent.
import { z } from "zod";
import { appConfig, type Lang } from "../app.config.js";
import type { ApprovalAction, AppModule } from "../web/server.js";
import type { DraftPayload, NewDraft } from "./drafts.js";
import type { ProposalTool, ToolDeps } from "./tool.js";

export const EMAIL_ACTION = "email";
/** The signed-in person: always a recipient, and the default one */
export const ME = "me";
export const MAX_SUBJECT = 200;
export const MAX_BODY = 4000;

/** What an action sends when its draft is approved: recipient keys (ME or a key of email.recipients), subject, text. */
export interface EmailOut {
  to: string[];
  /**
   * Strategy users the app knows by ID from its own records (a person linked on a settings page), sent to like the named
   * recipients and never offered to propose_email. Test mode names them and sends only to the approver (D-017).
   */
  users?: { id: string; label: string }[];
  subject: string;
  text: string;
}

export interface Recipient {
  label: Record<Lang, string>;
  /** Strategy user or group IDs: `npm run library-probe -- --find <name>` lists them */
  userIds: readonly string[];
  /** false: only the app's own actions send to it, never propose_email (kit v0.5, for a recipient of a checked action) */
  offerToAssistant?: boolean;
}

/** The email block of the app config: its named recipients, and whether MIA Assistant gets propose_email (default true) */
function emailConfig(): { recipients?: Record<string, Recipient>; offerToAssistant?: boolean } | undefined {
  return (appConfig as { email?: { recipients?: Record<string, Recipient>; offerToAssistant?: boolean } }).email;
}

/** The app's named recipients; email is off when the app config has no email block. */
export function recipients(): Record<string, Recipient> {
  return emailConfig()?.recipients ?? {};
}

export function emailEnabled(): boolean {
  return "email" in appConfig;
}

export function recipientKeys(): string[] {
  return [ME, ...Object.keys(recipients())];
}

/** The recipients propose_email offers: "me" and every named one not kept for the app's own actions */
export function assistantRecipientKeys(all: Record<string, Recipient> = recipients()): string[] {
  return [ME, ...Object.entries(all).filter(([, r]) => r.offerToAssistant !== false).map(([k]) => k)];
}

export function recipientLabel(key: string, lang: Lang): string {
  if (key === ME) return appConfig.ui[lang].emailMe;
  return recipients()[key]?.label[lang] ?? key;
}

const keysOf = (meta: DraftPayload | undefined): string[] =>
  String(meta?.to ?? ME)
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

/** The built-in action: subject and text can be edited before approval; the recipients cannot. */
export function emailAction(): ApprovalAction {
  return {
    label: Object.fromEntries(appConfig.languages.map((l) => [l, appConfig.ui[l].emailAction])) as Record<Lang, string>,
    editable: { subject: MAX_SUBJECT, body: MAX_BODY },
    email: (draft) => ({ to: keysOf(draft.meta), subject: String(draft.payload.subject ?? ""), text: String(draft.payload.body ?? "") }),
  };
}

/** The draft of an email: what the approvals view shows (to, subject, text) and the recipient keys it does not show. */
export function emailDraft(to: string[], subject: string, body: string, lang: Lang): { title: string; payload: DraftPayload; meta: DraftPayload } {
  const names = to.map((k) => recipientLabel(k, lang)).join(", ");
  return {
    title: appConfig.ui[lang].emailTitle.replace("{to}", names).replace("{subject}", subject),
    payload: { to: names, subject, body },
    meta: { to: to.join(",") },
  };
}

/** A test email to the signed-in person, prepared by the app with no model: to try the delivery in P6. */
export function testEmail(owner: string, lang: Lang): NewDraft {
  const ui = appConfig.ui[lang];
  const at = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date());
  return { owner, action: EMAIL_ACTION, ...emailDraft([ME], ui.emailTestSubject, ui.emailTestBody.replace("{when}", at), lang), lang, author: "app" };
}

/** MIA Assistant's tool: it drafts an email for a person to approve. */
export function emailTool(deps: ToolDeps): ProposalTool {
  const keys = assistantRecipientKeys();
  const named = Object.entries(recipients())
    .filter(([k]) => keys.includes(k))
    .map(([k, r]) => `"${k}" (${r.label[appConfig.defaultLanguage]})`)
    .join(", ");
  return {
    name: "propose_email",
    description:
      `Draft an email that Strategy sends after a person approves it. Recipients are Strategy users only: "${ME}" is the person you are talking to${named ? `; the others are ${named}` : ""}. ` +
      "Use it only when the person asks for an email. Write the text in the person's language, with the figures and their period, and no SQL.",
    input: {
      to: z.array(z.enum(keys as [string, ...string[]])).min(1).max(keys.length).default([ME]).describe("recipient keys"),
      subject: z.string().min(1).max(MAX_SUBJECT),
      body: z.string().min(1).max(MAX_BODY).describe("plain text; line breaks are kept"),
    },
    action: EMAIL_ACTION,
    async prepare(args) {
      const to = [...new Set((args.to as string[] | undefined) ?? [ME])];
      const unknown = to.filter((k) => !keys.includes(k));
      if (unknown.length) return { refused: `unknown recipient ${unknown.join(", ")}` };
      const lang = deps.lang() as Lang;
      return emailDraft(to, String(args.subject).trim(), String(args.body).trim(), lang);
    },
  };
}

/** The "mia" tools of a session: the kit's email tool, when the app has email and offers it (email.offerToAssistant), then the app's own. */
export function sessionTools(deps: ToolDeps, appModule: AppModule | undefined): ProposalTool[] {
  const offered = emailEnabled() && emailConfig()?.offerToAssistant !== false;
  return [...(offered ? [emailTool(deps)] : []), ...(appModule?.tools?.(deps) ?? [])];
}
