// The app's own views (one of the app's four places, D-013): the shell (shell.js) knows nothing of them.
// The kit ships one starter page for the reference app: what every MIA app gets (identity, MIA Assistant, approvals,
// email through Strategy, audit). Step P4 replaces this file with the app's pages; keep the four Shell.* assignments
// and the call to Shell.start() at the end.
// A view draws into $("view") from data the server returns with the signed-in user's token; helpers from shell.js:
// api, load, withData, pageHead, sourcesHtml, esc, fill, int, dec, eur, percent, date, icon, toast, refreshDrafts, sendChat.
"use strict";

// The first visit reads the drafts and who Mosaic runs as (the first Mosaic call); the page draws again once they are known
let homeLoaded = false;
function viewHome() {
  const ui = S.ui;
  if (!homeLoaded) {
    homeLoaded = true;
    refreshDrafts().then(async () => { S.me = await api("/api/me"); if (S.route.name === "home") viewHome(); }).catch(() => {});
  }
  const pendingCount = (S.drafts ?? []).filter((d) => d.status === "pending").length;
  const who = S.me.mosaicUser ? `${S.me.mosaicUser.slice(0, 8)}…` : ui.notAvailable;
  const chips = (S.app.sampleQuestions?.[S.lang] ?? []).map((q) => `<button type="button" class="btn small" data-ask="${esc(q)}">${esc(q)}</button>`).join("");
  const email = S.me.app.emailDelivery;
  const emailCard = email
    ? `<div class="card home-card">
        <h3>${icon("mail")}${esc(ui.homeEmail)}</h3>
        <p>${esc(email === "strategy" ? ui.homeEmailStrategy : ui.homeEmailSimulated)}</p>
        <div class="row-end"><button type="button" class="btn small" id="email-test">${icon("mail")}${esc(ui.homeEmailTest)}</button></div>
      </div>`
    : "";
  $("view").innerHTML =
    pageHead(ui.appName, ui.homeLead) +
    `<div class="grid home-grid">
      <div class="card home-card">
        <h3>${icon("id")}${esc(ui.homeWho)}</h3>
        <p>${esc(ui.homeWhoBody)}</p>
        <p class="muted small">${esc(ui.mosaicRunsAs)} <b>${esc(who)}</b></p>
        <div class="row-end"><a class="btn small" href="/check">${esc(ui.navCheck)}</a></div>
      </div>
      <div class="card warm home-card">
        <h3>${icon("spark")}${esc(ui.homeAsk)}</h3>
        <p>${esc(S.me.app.chatAvailable ? ui.homeAskBody : ui.chatUnavailable)}</p>
        ${S.me.app.chatAvailable ? `<div class="home-asks">${chips}</div>` : ""}
      </div>
      <div class="card home-card">
        <h3>${icon("check")}${esc(ui.homeApprovals)}</h3>
        <p>${esc(fill(ui.homeApprovalsBody, { n: int(pendingCount) }))}</p>
        <div class="row-end"><a class="btn small" href="#/approvals">${esc(ui.open)}</a></div>
      </div>
      ${emailCard}
      <div class="card home-card">
        <h3>${icon("shield")}${esc(ui.homeAudit)}</h3>
        <p>${esc(ui.homeAuditBody)}</p>
        <div class="row-end"><a class="btn small" href="#/audit">${esc(ui.open)}</a></div>
      </div>
    </div>`;
  for (const b of $("view").querySelectorAll("[data-ask]")) b.onclick = () => sendChat(b.dataset.ask);
  const test = $("email-test");
  if (test) test.onclick = async () => {
    test.disabled = true;
    try {
      await api("/api/email/test", { method: "POST", body: JSON.stringify({ lang: S.lang }) });
      toast(ui.homeEmailReady);
      await refreshDrafts();
      location.hash = "#/approvals";
    } catch (e) { toast(e.message); test.disabled = false; }
  };
}

// The app's sections in the sidebar (label: a key of the UI strings), its record views (none yet) and its views
Shell.sections = [{ name: "home", icon: "home", label: "navHome" }];
Shell.records = {};
Shell.views = { home: viewHome };
// What MIA Assistant gets as "on screen" context, and the search over the app's records: none on the starter page
Shell.context = () => null;
Shell.start();
