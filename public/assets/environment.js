// The welcome page's Strategy environment (D-042, spec 09): the line "Environment: {host} · Change", the form that
// changes it, the first start's question, and the page's next state after each answer. A classic script loaded by
// public/welcome.html before its own, so it shares one global scope with it: every top-level name starts with `env`,
// and nothing here touches the page at load. Pure, so test/welcome-env.test.ts runs it in Node with no page.
// The server says whether a change is offered (/api/welcome's `environment`); with none, or under PUBLIC_URL, nothing
// is drawn. A refusal is said in the app's own words, by its code: never a text from the server.
// It also draws the page's strip of steps and its eyebrow from what the app has (/api/welcome's `app`, D-043 B 3).
"use strict";

/** The codes a refusal may carry; any other answer is `failed` */
const envCodes = ["address", "origin", "busy", "unreachable", "not-strategy", "failed"];
/** How long the page waits for the new server to name the new host, and how often it asks */
const envWaitMs = 20000;
const envPollMs = 500;

function envEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** A string of the UI with its {placeholders} filled, as plain text. A `{status}` with no value takes its brackets
 *  with it, so the text never says "undefined" or a bare placeholder */
function envFill(s, vars) {
  let text = String(s ?? "");
  if (vars.status === undefined) text = text.replace(/\s*\([^()]*\{status\}[^()]*\)/g, "").replace(/\{status\}/g, "");
  return text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
}

/** The host of what was typed, as the page names it while checking; the text itself (trimmed, capped) when it is no
 *  address. Read on the page, from the person's own typing, never from the server's answer */
function envHost(text) {
  const t = String(text ?? "").trim();
  try {
    const host = new URL(t).host;
    if (host) return host.slice(0, 200);
  } catch {
    // not an address: the text as typed
  }
  return t.slice(0, 200);
}

/** The page's first state, from /api/welcome's `environment` and the address's hash. Nothing is shown without the key,
 *  or when a change is not offered (PUBLIC_URL); with none set (`needed`), or at `#environment`, the form is open */
function envStart(env, hash) {
  const shown = Boolean(env && typeof env === "object" && env.offered === true);
  const host = shown && typeof env.host === "string" && env.host ? env.host : null;
  const recent = shown && Array.isArray(env.recent) ? env.recent.filter((u) => typeof u === "string").slice(0, 5) : [];
  const needed = shown && env.needed === true;
  return { shown, host, recent, needed, open: shown && (needed || hash === "#environment"), typed: null, phase: "idle", target: null, awaited: null, error: null, since: 0, effect: null };
}

/** A refusal from the route's answer: its code when it is one the page knows, else `failed`; a status only as a whole
 *  number of a `not-strategy`, with the host the person typed */
function envRefusal(body, host) {
  const code = body && typeof body === "object" && envCodes.includes(body.code) ? body.code : "failed";
  const s = body && typeof body === "object" ? body.status : undefined;
  const status = code === "not-strategy" && Number.isInteger(s) && s >= 100 && s <= 599 ? s : undefined;
  return { code, host, ...(status !== undefined ? { status } : {}) };
}

/**
 * The page's next state after an event; the wiring in welcome.html only follows it. Each state carries the one thing
 * the page must do next (`effect`: "post" the typed address, "poll" /api/welcome again in `envPollMs`, "reload"), or
 * none. Time comes in with the events (`now`), so the wait for the new server is tested with no timer.
 * Events: open, cancel, type { text }, pick { index } (an address used before, by its place in `recent`: it fills the
 * field, as typing it would), submit { text }, answer { status, body, now } (the route's), failed (the POST itself
 * failed), poll { host, now } (the host /api/welcome names, or null when it did not answer).
 */
function envNext(state, ev) {
  const s = { ...state, effect: null };
  if (!state.shown) return state;
  const busy = state.phase !== "idle";
  switch (ev.type) {
    case "open":
      return busy || state.open ? state : { ...s, open: true, error: null };
    case "cancel":
      return busy || state.needed || !state.open ? state : { ...s, open: false, typed: null, error: null };
    case "type":
      return busy ? state : { ...s, typed: String(ev.text ?? "") };
    case "pick": {
      const url = Number.isInteger(ev.index) ? state.recent[ev.index] : undefined;
      return busy || !state.open || typeof url !== "string" ? state : { ...s, typed: url };
    }
    case "submit":
      if (busy) return state;
      return { ...s, open: true, typed: String(ev.text ?? ""), phase: "checking", target: envHost(ev.text), error: null, effect: "post" };
    case "answer":
      if (state.phase !== "checking") return state;
      if (ev.status === 200 && ev.body && ev.body.same === true) return { ...s, phase: "idle", open: state.needed, typed: null, target: null, awaited: null, error: null };
      if (ev.status === 200 && ev.body && typeof ev.body.host === "string" && ev.body.host) {
        // the page names the host typed; the server's host is only what the poll waits for
        return { ...s, phase: "connecting", awaited: ev.body.host, since: ev.now, effect: "poll" };
      }
      return { ...s, phase: "idle", error: envRefusal(ev.status === 200 ? null : ev.body, state.target) };
    case "failed":
      return state.phase !== "checking" ? state : { ...s, phase: "idle", error: { code: "failed", host: state.target } };
    case "poll":
      if (state.phase !== "connecting") return state;
      if (ev.host && ev.host === state.awaited) return { ...s, effect: "reload" };
      if (ev.now - state.since >= envWaitMs) return { ...s, phase: "idle", open: true, awaited: null, error: { code: "unreachable", host: state.target } };
      return { ...s, effect: "poll" };
    default:
      return state;
  }
}

/** A refusal in the app's words, as plain text: its code's string, the host typed and a whole-number status only */
function envErrorText(error, ui) {
  const key = {
    address: "envErrAddress",
    origin: "envErrOrigin",
    busy: "envErrBusy",
    unreachable: "envErrUnreachable",
    "not-strategy": "envErrNotStrategy",
  }[error?.code] ?? "envErrFailed";
  const status = error?.code === "not-strategy" && Number.isInteger(error.status) ? error.status : undefined;
  return envFill(ui[key], { host: error?.host ?? "", status });
}

/** What the form says under the field: the check, the restart, or a refusal */
function envStatusText(state, ui) {
  if (state.phase === "checking") return envFill(ui.envChecking, { host: state.target ?? "" });
  if (state.phase === "connecting") return envFill(ui.envConnecting, { host: state.target ?? "" });
  return state.error ? envErrorText(state.error, ui) : "";
}

/** The line under Log in: "Environment: {host} · Change"; at the first start, the question in its place */
function envLineHtml(state, ui) {
  if (!state.shown) return "";
  if (state.needed) return `<p class="env-needed" id="env-needed">${envEsc(ui.envNeeded)}</p>`;
  return `<p class="env-line"><span>${envEsc(envFill(ui.envLine, { host: state.host ?? "" }))}</span> · <button type="button" class="env-change" data-env="change" aria-expanded="${state.open ? "true" : "false"}" aria-controls="env-form">${envEsc(ui.envChange)}</button></p>`;
}

/** The welcome page's strip of steps (D-043 B 3): "Strategy SSO", "Mosaic", MIA Assistant, "To approve", naming only
 *  the steps the app has. /api/welcome's `app.mosaic` false drops Mosaic, `app.approvals` false drops To approve;
 *  anything else (unknown, an older server, no `app`) keeps the step, as the shell's `hasApprovals` reads it */
function envFlowHtml(ui, app) {
  const steps = ["Strategy SSO"];
  if (app?.mosaic !== false) steps.push("Mosaic");
  steps.push(ui?.assistant);
  if (app?.approvals !== false) steps.push(ui?.toApprove);
  return `<div class="flow">${steps.map((s) => `<span>${envEsc(s)}</span>`).join("→")}</div>`;
}

/** The welcome page's eyebrow over the title: "Strategy" in an app without a Mosaic model, else "Strategy Mosaic" */
function envEyebrow(app) {
  return app?.mosaic === false ? "Strategy" : "Strategy Mosaic";
}

/** The form, when open: the labelled address field (what was typed, else the current address, else `https://`), the
 *  addresses used before as its list, Connect and Cancel (none at the first start: there is nothing to go back to),
 *  the addresses used before again under the field, as buttons after "Used before:" (`envRecent`) that fill it
 *  (D-043 B 5), but the one in use, which the field already holds (nothing with none left), and the line that says the
 *  check, the restart or a refusal */
function envFormHtml(state, ui) {
  if (!state.shown || !state.open) return "";
  const busy = state.phase !== "idle";
  const value = state.typed ?? (state.host ? `https://${state.host}` : "https://");
  const msg = envStatusText(state, ui);
  // each button its own id, so the page puts the focus back on the one it was on after a redraw; its id and `data-i` are
  // its place in `recent`. The address in use is not offered: the field already holds it, and Cancel goes back to it
  const others = state.recent.map((u, i) => ({ u, i })).filter(({ u }) => !state.host || envHost(u) !== state.host);
  const picks = others.length
    ? `<div class="env-recent" role="group" aria-labelledby="env-recent-label"><span id="env-recent-label">${envEsc(ui.envRecent)}</span>` +
      others.map(({ u, i }) => `<button type="button" class="env-pick" id="env-pick-${i}" data-env="pick" data-i="${i}"${busy ? " disabled" : ""}>${envEsc(u)}</button>`).join("") +
      `</div>`
    : "";
  return (
    `<form class="env-form" id="env-form" novalidate>` +
    `<label for="env-url">${envEsc(ui.envAddress)}</label>` +
    `<div class="env-row"><input id="env-url" name="url" type="url" inputmode="url" autocomplete="off" spellcheck="false" value="${envEsc(value)}"` +
    `${state.recent.length ? ' list="env-recent"' : ""} aria-describedby="env-msg"${busy ? " readonly" : ""}>` +
    `<button type="submit" class="btn primary small" data-env="use"${busy ? " disabled" : ""}>${envEsc(ui.envUse)}</button>` +
    (state.needed ? "" : `<button type="button" class="btn small env-cancel" data-env="cancel"${busy ? " disabled" : ""}>${envEsc(ui.envCancel)}</button>`) +
    `</div>` +
    (state.recent.length ? `<datalist id="env-recent">${state.recent.map((u) => `<option value="${envEsc(u)}"></option>`).join("")}</datalist>` : "") +
    picks +
    `<p class="env-msg${state.error ? " err" : ""}" id="env-msg" role="status" aria-live="polite">${envEsc(msg)}</p>` +
    `</form>`
  );
}
