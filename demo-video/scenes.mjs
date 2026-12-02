// The kit's example scenes (kit v0.6), on the shell every MIA app has: an app writes its own scenes module the same way
// (src/app/video/scenes.mjs, say) and records it with SCENES=<that file>. Captions are the app's words: these are
// placeholders in English. Each scene sets its page up, then starts the recorder.
//   dry        a rehearsal of the captions and of a squeezed wait, on any page, signed in or not: no write, no Mosaic
//   welcome    the welcome page, signed out (a headless Chrome of its own, with no profile): the click on Log in is
//              answered 204 by the scene, so nothing reaches Strategy
//   ask        MIA Assistant answers the panel's first sample question, then its Sources open
//   approvals  Approvals as it is: the drafts waiting for a person, or none
export default function scenes(t) {
  const { page, view, caption, fast, slow, sleep, sleepRaw, fresh, answer, openPanel, resetChat, clickEl, hover, moveTo, spotlight, smooth, overlay, W, H, APP } = t;
  return {
    async dry(rec) {
      await page.goto(APP + "/");
      await page.waitForLoadState("networkidle");
      await overlay(page);
      await rec.start();
      await sleep(300);
      await caption(page, "Rehearsal", "A first caption of eight words in all", "And a line under it of nine words to read.");
      await moveTo(page, W * 0.4, H * 0.4, 900);
      await fast(rec);
      await sleepRaw(4000);
      slow(rec);
      await caption(page, "Rehearsal", "A second caption, short", "");
      await sleepRaw(1500);
      await caption(page, null);
    },

    async welcome(rec) {
      // the sign-in is never followed: Strategy is not reached from a take
      await page.route(`${APP}/auth/login*`, (route) => route.fulfill({ status: 204, body: "" }));
      await page.goto(APP + "/");
      await page.waitForSelector("#login");
      await overlay(page);
      await moveTo(page, W * 0.7, H * 0.7, 10);
      await rec.start();
      await sleep(700);
      await caption(page, "Sign in", "Your own Strategy account", "The app never sees a password, and the browser never holds a token.", { top: true });
      await sleep(2400);
      await clickEl(page, page.locator("#login"), { ms: 900 });
      await sleep(1600);
      await caption(page, null);
      await page.unroute(`${APP}/auth/login*`);
    },

    async ask(rec) {
      await fresh("", "#view");
      await resetChat();
      await openPanel();
      await page.evaluate(() => { document.getElementById("messages").innerHTML = ""; });
      await moveTo(page, W * 0.5, H * 0.5, 10);
      await rec.start();
      await sleep(400);
      const chip = page.locator("#chips button").first();
      await spotlight(page, chip, 6);
      await caption(page, "MIA Assistant", "Ask in plain words", "MIA Assistant queries Mosaic with your own permissions.", { left: true });
      await sleep(1800);
      await spotlight(page, null);
      const msg = await answer(rec, chip, ["MIA Assistant", "Every figure from a query", "The answer keeps the SQL behind it."]);
      await smooth(msg, "start");
      await hover(page, msg, 800);
      await sleep(2400);
      const src = msg.locator("details.src > summary").first();
      if (await src.count()) {
        await smooth(src, "end");
        await clickEl(page, src, { ms: 600 });
        await sleep(300);
        await caption(page, "MIA Assistant", "The SQL behind the answer", "Source: the queries it ran on Mosaic, as you.", { left: true });
        await sleep(2200);
      }
      await caption(page, null);
    },

    async approvals(rec) {
      await fresh("#/approvals", "#view");
      await moveTo(page, W * 0.5, H * 0.5, 10);
      await rec.start();
      await sleep(400);
      const card = view("div.draft.pending").first();
      const target = (await card.count()) ? card : view(".page-head, h1").first();
      await spotlight(page, target, 8);
      await caption(page, "Approvals", "Nothing leaves until a person approves it", "Every draft MIA Assistant or a page makes waits here, with what approving does.", { top: true });
      await sleep(2600);
      await spotlight(page, null);
      await caption(page, null);
    },
  };
}
