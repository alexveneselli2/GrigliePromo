// The app module: everything this app adds to the generic server (src/web/server.ts).
// The kit's reference app adds nothing yet: its starter page (public/assets/views.js) uses only the kit's routes.
// P4 adds the routes of the app's pages here; P6 adds the approval actions and the "mia" tools that propose them
// (src/approvals/tool.ts). The kit already gives every app the email action and its tool (src/approvals/email.ts, D-015).
// The server keeps login, identity check, the shell's data, MIA Assistant's chat, approvals, audit and health.
import type { AppModule } from "../web/server.js";

export const appModule: AppModule = {
  routes(_app, _h) {
    // P4: app.get("/api/<view>", h.api("<view>", async (req, res, s) => h.asUser(s, async (client, ctx) => { ... })));
    // Every query through h.queries(...) keeps its SQL for the Source panel and the audit (rule 8), and maps column
    // names to this session's semantics (F-033).
  },
  // What MIA Assistant knows of this session, read once with the user's token: dates and the like, never permissions
  // sessionContext: async (q) => `...`,
  actions: {
    // P6, for example a message to a client that is sent as an email when approved (src/approvals/email.ts):
    // "client-message": { label: { en: "Client message", it: "Messaggio al cliente" }, editable: { subject: 200, body: 2000 },
    //   email: (draft) => ({ to: ["me"], subject: String(draft.payload.subject), text: String(draft.payload.body) }) },
  },
  // tools: (deps) => [ ...the ProposalTool of each action... ],
};
