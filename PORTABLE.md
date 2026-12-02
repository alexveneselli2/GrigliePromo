# Store & Clienteling Assistant for Windows

One file, **store-clienteling-assistant-<date>-<commit>-windows-x64.exe**, that installs nothing (D-044).
Double-click it and Store & Clienteling Assistant opens in a window of its own, not in the browser. Everything is
inside: the app, the Node 22 runtime, its libraries (Claude Code for Windows among them), the window program and the
settings, the Claude API key included. No administrator, no Start menu entry, no entry in Installed apps.

**This app has never run on Windows yet.** The window program comes from MIA Lineage, where it was built and checked
on a Mac; the window, its title bar, its keys, the sign-in through it, the first start and the removal have not been
tried on a PC. This copy is the kit's, for the reference app, and has not been built: the builder refuses a name
with "&", such as this app's, which Windows' menus would show without it (rename the app first). The first run
is a test: the desktop-app skill's Windows checklist says what to try and what to note.

**The exe holds a secret.** Whoever has it has the Claude API key, and so does the folder it unpacks itself into
(its settings.env). Keep the exe on the computer that runs it: never in git, in mail, on a shared drive or in a
folder iCloud or OneDrive syncs. Use a Claude API key with a spend limit set in the Claude Console.


## Starting it

1. Double-click the .exe. If SmartScreen warns ("Windows protected your PC"): More info, Run anyway. The exe is not
   signed, and a company PC may refuse an unsigned program altogether.
2. The first start of a version shows a small window, "Preparing Store & Clienteling Assistant, first start only…",
   while it unpacks itself into `%LOCALAPPDATA%\Store & Clienteling Assistant` (about half a GB). It takes a while
   once; when it ends, the app opens.
3. Later starts of the same version find it unpacked and open the app at once. Windows may show "Verifying
   installer" for a moment: the exe checks that it is whole before it starts.

If Store & Clienteling Assistant already runs in another version, the exe says so: quit that one (its icon in the
notification area, by the clock: right-click, Quit), then choose Retry. If the same version already runs, its window
comes forward.


## The window

The window shows "Starting Store & Clienteling Assistant…" while the server starts, then the app.

- **Its title bar is the app's header**, once you have signed in: the window's buttons (…, minimise, maximise,
  close) sit at its right end, and the tabs stay under it. Drag the header's empty parts to move the window (to a
  screen edge to snap it), double-click them to maximise, drag its top edge or the other borders to resize. If
  that does not work on your PC: Settings, "Use the standard Windows title bar".
- The window's size, place and zoom are remembered.
- **Closing the window** (the ✕, Ctrl+W or Alt+F4) only hides it: the app keeps running in the notification area,
  by the clock, and you stay signed in. A click on its icon there shows it again; so does double-clicking the exe.
- **Quit** (Ctrl+Q, the … menu, or the icon's menu: right-click, Quit) stops the app and its server.
- **The icon's menu** (right-click): Open Store & Clienteling Assistant, Ask MIA…, New Chat, Settings…, Quit
  Store & Clienteling Assistant.
- **Ask MIA from anywhere:** Ctrl+Alt+M, from any app, opens a field in the middle of the screen. Type a question and
  press Enter: Store & Clienteling Assistant comes forward and MIA Assistant answers in its panel, as if you had
  typed it there. Esc closes the field. Settings changes the shortcut, or turns it off.
- **Notifications:** when MIA Assistant answers while you are in another app, a notification says "Your answer is
  ready", never the answer itself. Windows Settings, System, Notifications turns them off.

**The … menu** (the … button in the header, or Alt+Space, Store & Clienteling Assistant Menu…):
- New Chat with MIA Assistant (Ctrl+N), Ask MIA Assistant… (Ctrl+Shift+A);
- Go: Back and Forward (Alt+Left, Alt+Right), Home (Alt+Home), then the app's pages (Ctrl+1, Ctrl+2…);
- View: Toggle MIA Assistant (Ctrl+Shift+M), Search (Ctrl+K), Reload Page (F5), Zoom In, Zoom Out and Actual
  Size (Ctrl+=, Ctrl+-, Ctrl+0; 80% at least), Full Screen (F11);
- Print… (Ctrl+P), Print in Portrait… (Ctrl+Shift+P), Open in Browser (Ctrl+Shift+O; there you sign in again);
- Settings… (Ctrl+,), Store & Clienteling Assistant Help (F1: this text, in Notepad), Show Log, Quit
  Store & Clienteling Assistant (Ctrl+Q).

The page's own keys work as in the browser (Ctrl+K or / for the search). The window's own menus, messages and
Settings are in English only; every page of the app keeps English and Italian.


## Signing in

The window opens the app's address itself. Log in with Strategy, then the company's sign-in, inside the window.
The window remembers that sign-in, so after a restart one click on Log in is usually enough; the app's own session
lives in its memory, so you log in again after every Quit.

To use another Strategy environment (D-042): on the welcome page, "Change" under Log in, or in the app the avatar
menu's "Change environment". The app restarts itself on the new address and the window goes on; that
environment's sign-in pages open in the window, as the first one's do.

Links to other sites open in your browser. The app reads Strategy with your own sign-in; what it sends there, a
person approves first.


## Exports and printing

The app's exports (Export's CSV, and any the app adds) go to your Downloads folder with no dialog; a name already
taken gets a number ("name 2.pdf"). Print (Ctrl+P) prints the page in landscape by default; Print in Portrait is
Ctrl+Shift+P.


## Settings

**Settings…** (Ctrl+,, or the icon's menu):
- "Start Store & Clienteling Assistant when I sign in to Windows";
- "Reopen the last page after signing in";
- "Use the standard Windows title bar";
- the Ask MIA shortcut;
- the notifications;
- Server: Edit Server Settings… (your settings.env, in Notepad), Show Data Folder, Show Log;
- App Files: Remove App Files… (below).

**Your settings.env** is created on the first start with comments only. A line set there wins over the app's:
remove the `#`, write the value, quit the app and open it again.
- `PORT`: the app's port, 3000 unless the build said otherwise. Any free port.
- `ANTHROPIC_API_KEY`: MIA Assistant. Without it the app runs and the assistant stays off.
- `STRATEGY_BASE_URL`: only the environment proposed on the first start; the one chosen in the app wins.
- `MIA_DATA_DIR`: the data folder.


## Where things live

Type these in File Explorer's address bar.
- `%APPDATA%\Store & Clienteling Assistant`: what is yours.
  - `settings.env`: your own settings (above).
  - `data\`: the data folder (the audit log, the approvals, the preferences, the chosen environment).
  - `start.log`: the server's log; `desktop.log`: the window's own (never a token, a cookie or the key).
  - `desktop.json`: the window's preferences.
- `%LOCALAPPDATA%\Store & Clienteling Assistant`: what the exe unpacked, and the window's sign-in.
  - `app\<version>\`: the program and the app of one version. Never written to. `.complete` in it says the unpack
    finished; without it, the next start unpacks again.
  - `WebView2\`: the window's cookies and cache.
- The exe itself: wherever you keep it.


## The WebView2 runtime

The window is drawn by Microsoft Edge WebView2 Runtime, which Windows 11 has, and Windows 10 with Edge's updates. It
also needs .NET Framework 4.8 (in Windows 10 since 1903, and in Windows 11). Without WebView2 the window says so,
with "Get the WebView2 Runtime" (Microsoft's download page; it needs no administrator for you alone) and "Open in
Browser", which opens the app in your browser meanwhile.


## A new version

Double-click the new exe. If the old one runs, it asks you to quit it first, then Retry. The new version first
removes the older versions' folders, when nothing runs from them, then unpacks once ("Preparing…"). Your settings,
data and sign-in stay where they are. You can delete the old exe. An older exe run after a newer one works the same
way: it is just another version.

**Moving or renaming the exe** changes nothing: what it unpacked is found by its version, not by where the exe is.

**Pinning it to the taskbar:** pin the .exe itself (right-click it, Pin to taskbar or Show more options, Pin to
taskbar), or keep it on the desktop. A pin taken from the running window points into one version's folder, which
the next version removes: that pin then stops working.

**Start with Windows** (Settings) starts the version that runs. Each start of a new version points it at itself, so
it keeps working after an update.


## Removing it

**Remove App Files…** (Settings, App Files) asks first, naming the folders. "Remove and Quit" turns Start with
Windows off, quits the app and removes `%LOCALAPPDATA%\Store & Clienteling Assistant\app` (every version). With its
box ticked, "Also
remove my settings, data and sign-in (an installed copy shares them)", it also removes
`%APPDATA%\Store & Clienteling Assistant` and `%LOCALAPPDATA%\Store & Clienteling Assistant\WebView2`; the empty
folder `%LOCALAPPDATA%\Store & Clienteling Assistant` stays: delete it or leave it. The .exe is yours to delete.

The removal runs in a hidden PowerShell after the app has quit. On a PC where PowerShell is blocked the folders
stay (desktop.log says so): remove them by hand.

**By hand:** first turn off Start with Windows in Settings (otherwise its entry stays, pointing at nothing), quit the
app, then delete the .exe, `%LOCALAPPDATA%\Store & Clienteling Assistant` and
`%APPDATA%\Store & Clienteling Assistant`.


## Coming from the installer

If this PC has Store & Clienteling Assistant from the earlier installer (D-041), uninstall it from Installed apps
first: your settings and data in `%APPDATA%\Store & Clienteling Assistant` stay, and the exe uses them. Then log in
once in the window. Both use the same data folder and port 3000, so only one can run at a time.


## If something goes wrong

- **"Store & Clienteling Assistant did not start"** or **"Store & Clienteling Assistant's server stopped"**: the
  message shows the end of the server's log, with Restart, Show Log or Quit.
- **"Something already answers on port 3000"**: another copy still running, the installer's browser copy, or
  another program on that port. Show It shows that one (Quit then leaves it running); or end it, or set another
  `PORT` in Settings, Edit Server Settings.
- **MIA Assistant does not start** and the page names `shell_tool_missing`: Claude Code needs a shell to start;
  Windows' own PowerShell is enough, or install Git for Windows.


## Limits

- **This PC only.** The app listens on 127.0.0.1.
- **One copy per data folder.** Two window programs (this exe and an installed copy with the window) share a lock:
  the second shows the first's window. The earlier installer's browser copy takes no lock: the port decides.
- **The earlier installer's browser copy** shares cookies between 127.0.0.1's ports in the browser; the window
  keeps cookies of its own. That copy's "already running" message names a notification-area icon it does not
  have: close its minimised window instead.
- **Never run on Windows yet.** The first run is a test: follow the desktop-app skill's Windows checklist.


## For the customer

**Never send this exe, nor its unpacked folder.** They hold the developer's Claude API key and every other secret the
builder carries from their settings. A build for the customer, without them, is not made yet: the developer decides what
the customer's copy holds (D-044).


## Building it

```
colima start
npm run portable
```

It writes `store-clienteling-assistant-<date>-<commit>-windows-x64.exe` in `~/store-clienteling-assistant-packages`,
readable by you only, outside this repository and iCloud (`-modified` after the commit when some files are not
committed; untracked files, such as local fixtures, never go in).

Options:
- `--win exe` (the default): the single exe; `--win installer`: the installer with the same window program;
  `--win browser`: the earlier installer (D-041), whose launcher opens the browser.
- `--variant <Word> --port <port>`: "Store & Clienteling Assistant <Word>" beside your own, with its own file name,
  folders, data, settings and sign-in, on a port of its own (`--win exe` or `installer` only).
- `--port 3000`: the app's port.
- `--out <folder>`: where to write; for `exe` and `installer` under the home folder, which Colima shares with
  Docker.
- `--host-only --out <scratch>`: the window program alone, with no settings and no package: its tests and build.
- `--nsis-check --out <scratch>`: the `--win` build's NSIS script compiled on a dummy payload, then removed.

Docker on Colima runs the Windows parts: Microsoft's .NET SDK (the image `mcr.microsoft.com/dotnet/sdk:10.0`,
pulled once) builds the window program, with NuGet's two packages (Microsoft.Web.WebView2 and the .NET Framework 4.8
reference assemblies) kept in the volume `mia-nuget`; NSIS runs from Debian's package (the image `mia-nsis`, built
once from `portable/nsis.Dockerfile`) unless this Mac has `makensis`. Node 22 comes from nodejs.org and the
production libraries from npm, installed for Windows x64. Its settings take from `.env.local` the Strategy address,
the models and budget and the Claude API key, which the builder reports masked.

The checks it runs: the window program's decisions (`portable/windows/tests`) on Linux, then its build with warnings
as errors, then its PE checks (x64, windowed, its icon, version and manifest inside); Node's archive against
nodejs.org's SHASUMS256.txt; no symbolic link and no native addon in the package; the longest path unpacked against
Windows' 260 characters; the exe NSIS wrote checked as a windowed program with its icon, version and manifest.
`npm run check` tests the builder's pure parts (`test/portable.test.ts`). The icon is the app's mark
(`portable/icon.svg`); after a change, `portable/make-icon.sh` (ImageMagick) makes `portable/AppIcon.ico` again.
