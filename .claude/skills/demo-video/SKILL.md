---
name: demo-video
description: Record a demo video of a MIA app with the kit's demo-video toolkit - a scratch Chrome signed in to the app, scenes scripted with Playwright (cursor, captions, spotlight), title cards, the build with ffmpeg (waits squeezed, crossfades, caption reading times), the write guard, and the vault that puts the app's records back after takes on real data. Use when someone asks for a demo or walkthrough video of the app, or to re-record one.
---

# A demo video of the app (kit v0.6, F-244 to F-246, F-249)

The toolkit is the folder `demo-video/`, from a customer POC's videos made generic. It records the real app in a real Chrome, so every figure on screen is the app's own, read as the person who signed in. It has its own `package.json` (playwright-core, ffmpeg-static, ffprobe-static): they stay out of the app's dependencies and out of `npm run check`. Install them once with `npm ci` inside `demo-video/` (macOS, Linux or Windows; tried on macOS only).

What a video shows is the customer's data when it runs on real data: frames, clips and videos stay out of git (`demo-video/frames/`, `clips/`, `vault*/`, `*.mp4` are git-ignored) and go only where the person who asked says.

## The files
- `lib.mjs`: connects to Chrome over the DevTools protocol, records the tab (Page.startScreencast, 1920 × 1080), draws the demo cursor, click ripples, captions, a spotlight and the "sped up" badge outside `<body>`, and holds the **write guard**: every request to the app that is not a GET is aborted unless the scene allows its path (`allowWrites([...])`). A take cannot approve, send or save by accident.
- `record.mjs <scene> [...]`: runs scenes from `SCENES` (the app's own module) or the kit's `scenes.mjs` (dry, welcome, ask, approvals: an example on the shell every app has). Helpers for a scene: `fresh(hash, ready)` opens a page as a first visit would, `answer(rec, trigger, caption)` asks MIA Assistant and squeezes the wait for its answer, `caption`, `spotlight`, `clickEl`, `hover`, `smooth`, `fast(rec)` and `slow(rec)` around a wait for the app.
- `cards.mjs [kind ...]` and `card.html`: title and chapter cards from `CARDS` (the app's own JSON) or `cards.example.json`, recorded in a headless Chrome of their own.
- `build.mjs`: `CLIPS=card-intro,welcome,ask,card-outro node build.mjs <out.mp4>`. Squeezes only the marked waits, joins with crossfades (through black next to a card), prints each caption's seconds on screen against its reading time.
- `vault.mjs save | check | restore`: the app's records before takes on real data, put back after.

The app's own scenes and cards are its files: keep them in `src/app/video/` (`scenes.mjs`, `cards.json`) and pass `SCENES=../src/app/video/scenes.mjs CARDS=../src/app/video/cards.json`. A scene names the app's elements by their ids and classes, never by a customer's data: take a record's code from an environment variable (`CASE=<code>`) so the script holds no customer names.

## Recording
1. The app running (`npm run dev`), on its port. `APP=http://127.0.0.1:<PORT>` (or `PORT=<PORT>`) for every command below.
2. A scratch Chrome with remote debugging and a profile of its own, then the person signs in there with their own Strategy account (never you; no password is typed by a script):
   `open -na "Google Chrome" --args --user-data-dir=/tmp/mia-video-profile --remote-debugging-port=9335 --no-first-run --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --window-size=1500,960 http://127.0.0.1:<PORT>/`
   Do not restart the server after the sign-in: the session is in its memory.
3. On real data, before the first take: `node vault.mjs save` (with `VAULT_FILES=<the app's own record files>` if it keeps any in the data folder). Between takes park the scratch tab on about:blank: any page loaded with a session can read, and so write, the app's records.
4. `node cards.mjs`, then `node record.mjs <scene> ...` (`CDP=http://127.0.0.1:9335` by default). A scene signed out (the welcome page) runs in a headless Chrome of its own with no profile: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9336 --user-data-dir=<scratch dir> about:blank`, then `CDP=http://127.0.0.1:9336`.
5. `CLIPS=... TITLE="..." node build.mjs <out.mp4>`. Look at it: a contact sheet of frames with ffmpeg (`node_modules/ffmpeg-static/ffmpeg -ss <s> -i <video> -frames:v 1 f.jpg` at a few seconds), then the person watches it.
6. Afterwards: park the tab, `node vault.mjs restore` (it refuses unless every change since the save is the takes'), close the scratch Chrome and delete its profile.

Rehearse with no sign-in on a page harness (synthetic data on `test/fake-mosaic.ts`, MIA Assistant stubbed; mia-ui skill, "Testing and seeing the pages without a Strategy login") and a headless Chrome: `APP=http://127.0.0.1:<harness port> CDP=http://127.0.0.1:9336 node record.mjs <scene>`. `node record.mjs dry` rehearses captions and a squeezed wait on any page.

## Rules (from the customer's feedback on the POC's videos)
- **Cards readable**: each card stays at least 5 s after its last line has risen (`read` in the cards file, 5 at least); a time limit never cuts a card (F-244).
- **Takes at their recorded pace, or slower** (`SPEED='{"scene":0.91}'`). A sped-up take read as rushed to the customer: `build.mjs` refuses a speed above 1 unless ALLOW_FAST=1. Meet a time limit (`LIMIT=<seconds>`) by cutting beats, not by speeding up. Only the waits for the app or MIA Assistant are squeezed, with the badge on screen (F-245).
- **Captions held for their words** with `HOLD=1` (1 s + 0.32 s a word, at least 3 s): optional; the POC's customer found the captions fine without it, and it lengthened the cut. `build.mjs` refuses a caption shown for less than its hold unless ALLOW_SHORT=1.
- **What slides under the cursor** after a click (the next item in a list): leave those seconds out with `CUT='{"scene":[[from,to]]}'` instead of a new take on real data (F-246).
- **Keep the last accepted cut** and its clips until a new one is accepted: frames are deleted only then. To change only the cards of an accepted cut, record the cards and build again with the kept clips.
- **The sign-in is Strategy's**: show it as the welcome page's "Log in with Strategy Mosaic" (the kit's `welcome` scene answers the click itself, so nothing reaches Strategy from a take).
