// The desktop bridge (kit: portable/desktop, F-159, F-160): the page's side of a desktop app's window. The app injects
// it at document start into its window's main frame, as `(<this function>)(<config>)`: the Mac app with a WKUserScript,
// a Windows app with WebView2's AddScriptToExecuteOnDocumentCreatedAsync. On the app's own server's pages it is the
// bridge; on any other site (the sign-in's pages) only an inert window.miaDesktop. It never runs in a browser.
// One file for every platform; what differs comes in `config`: the host's origin, its platform ("mac", "windows"), its
// look (css), the room its window buttons take (insets, as CSS variables: on the left on a Mac, on the right on Windows),
// the title bar's height on a page with no top bar, the height of the top bar's edge that resizes the window (Windows,
// whose merged frame has no top border of its own: resizeEdge), and whether to reopen the last page.
// What it tells the host (postMessage, through WebKit's messageHandlers.miaDesktop or WebView2's chrome.webview):
//   hello {version}; page {kind, topbar, title} once a page is parsed (topbar: the top bar's height above its bottom
//   border); started; drafts {pending}; answer {ok}; navigation {nav} (Shell.navigation: labels and routes); drag and
//   titlebarDoubleClick on the top bar's empty parts, drag {edge: "top"} on its top edge when the host asked for one
//   (resizeEdge).
// Counts and routes only: never a draft's content, an answer's text or a figure (the shell's events carry none).
// What the host calls: window.miaDesktop.command(name, arg) (Shell.command), setWindow({active, fullscreen, insets,
// print}), and state() and dragTest(x, y) for the self-test. With a shell that has no host hooks, commands answer false.
(function miaDesktopBridge(CONFIG) {
  "use strict";
  if (window.top !== window || window.miaDesktop) return;
  // Another site in the window (the sign-in's pages): an inert, fixed miaDesktop, so that no page there can define one
  // of its own that the host would call; nothing is posted and nothing is styled (F-160)
  if (location.origin !== CONFIG.origin) {
    const no = () => false;
    Object.defineProperty(window, "miaDesktop", { value: Object.freeze({ version: 1, inert: true, command: no, setWindow: no, state: () => null, dragTest: no }) });
    return;
  }
  const post = (msg) => {
    try {
      if (window.webkit?.messageHandlers?.miaDesktop) window.webkit.messageHandlers.miaDesktop.postMessage(msg);
      else if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    } catch { /* the host has gone */ }
  };
  // The shell's object, once shell.js has declared it (a global `const`, so not a property of window)
  const shell = () => {
    try { return typeof Shell !== "undefined" && Shell && typeof Shell.command === "function" ? Shell : null; } catch { return null; }
  };

  // The look: set before the page is parsed, so the shell measures text in the host's font. A host may run this
  // before <html> exists (WebView2's scripts for a new document can): then as soon as it does.
  let fullscreen = false;
  // The window buttons' room, which the host may change (a Windows app's caption buttons keep their size whatever the
  // zoom, so their room in the page's pixels grows as the zoom shrinks)
  let room = { left: Number(CONFIG.insets?.left) || 0, right: Number(CONFIG.insets?.right) || 0 };
  const edge = () => (fullscreen ? 0 : Math.max(0, Number(CONFIG.resizeEdge) || 0));
  const insets = (root) => {
    root.style.setProperty("--desktop-inset-left", `${fullscreen ? 0 : room.left}px`);
    root.style.setProperty("--desktop-inset-right", `${fullscreen ? 0 : room.right}px`);
    root.style.setProperty("--desktop-resize-edge", `${edge()}px`);
  };
  const look = (root) => {
    root.dataset.desktop = CONFIG.platform;
    root.dataset.windowActive ??= "1";
    insets(root);
    if (CONFIG.css && !document.getElementById("mia-desktop-style")) {
      const style = document.createElement("style");
      style.id = "mia-desktop-style";
      style.textContent = CONFIG.css;
      root.appendChild(style);
    }
  };
  if (document.documentElement) look(document.documentElement);
  else {
    const waiting = new MutationObserver(() => {
      if (!document.documentElement) return;
      waiting.disconnect();
      look(document.documentElement);
    });
    waiting.observe(document, { childList: true });
  }

  // The page: the app's shell, the welcome page, the identity check, or another of the server's pages
  const pageKind = () => (document.getElementById("shell") ? "app" : document.querySelector(".welcome") ? "welcome" : location.pathname.startsWith("/check") ? "check" : "other");
  const bar = () => document.querySelector(".topbar") ?? document.querySelector("body > header");
  // The top bar's height above its bottom border (the look after M5d): a host's caption buttons, drawn as tall, leave
  // the border's line visible under them, as it runs under the rest of the bar
  const topbarHeight = () => {
    const b = bar();
    if (!b) return 0;
    let line = 0;
    try { line = parseFloat(getComputedStyle(b).borderBottomWidth) || 0; } catch { /* no styles to read */ }
    return Math.max(0, Math.round(b.getBoundingClientRect().height - line));
  };

  // The window moves from the top bar's empty parts, as from a title bar; a double click there zooms it (the host
  // follows the system's setting). Anything one can click, type in or select stays the page's.
  const NO_DRAG = "a,button,input,select,textarea,label,summary,kbd,[role=button],[role=menu],[role=menuitem],[contenteditable=''],[contenteditable=true],[tabindex]:not([tabindex='-1']),.search,.results,.menu,.seg,.avatar,[data-no-drag]";
  const dragZone = (y, target) => {
    const b = bar();
    if (b) {
      if (y > b.getBoundingClientRect().bottom || !b.contains(target)) return false;
    } else if (y > (Number(CONFIG.titlebar) || 28)) return false;
    return !target?.closest?.(NO_DRAG);
  };
  // The top edge (resizeEdge, on a host whose merged frame has none): a press there resizes the window
  const onEdge = (y, target) => {
    if (y >= edge()) return false;
    const b = bar();
    return b ? b.contains(target) : true;
  };
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (e.detail !== 2 && onEdge(e.clientY, e.target)) return post({ type: "drag", edge: "top" });
    if (!dragZone(e.clientY, e.target)) return;
    post({ type: e.detail === 2 ? "titlebarDoubleClick" : "drag" });
  }, true);

  // The shell's events, passed on as counts and routes
  let navTimer = 0;
  const sendNav = () => {
    const nav = shell()?.navigation?.();
    if (nav) post({ type: "navigation", nav });
  };
  addEventListener("mia:started", () => {
    post({ type: "started" });
    restore();
    sendNav();
  });
  addEventListener("mia:drafts", (e) => post({ type: "drafts", pending: Number(e.detail?.pending) || 0 }));
  addEventListener("mia:answer", (e) => post({ type: "answer", ok: Boolean(e.detail?.ok) }));
  addEventListener("mia:navigation", () => {
    clearTimeout(navTimer);
    navTimer = setTimeout(sendNav, 30);
  });

  // The last page, reopened once per window after signing in: a section of the shell only, never a record's route,
  // since the shell keeps no record's ID beyond the browser tab (sessionStorage)
  const LAST = "mia-desktop-last-page";
  const SECTION = /^#\/[\w-]+$/;
  addEventListener("hashchange", () => {
    if (pageKind() === "app" && SECTION.test(location.hash)) try { localStorage.setItem(LAST, location.hash); } catch { /* no storage */ }
  });
  function restore() {
    if (!CONFIG.restore) return;
    try {
      if (sessionStorage.getItem("mia-desktop-restored")) return;
      sessionStorage.setItem("mia-desktop-restored", "1");
      const last = localStorage.getItem(LAST);
      if (last && SECTION.test(last) && last !== location.hash) location.hash = last;
    } catch { /* no storage */ }
  }

  const api = {
    version: 1,
    command(name, arg) {
      const s = shell();
      try { return s ? Boolean(s.command(name, arg)) : false; } catch { return false; }
    },
    setWindow(state) {
      const root = document.documentElement;
      if (!root) return false;
      if ("active" in state) root.dataset.windowActive = state.active ? "1" : "0";
      if ("fullscreen" in state) {
        fullscreen = Boolean(state.fullscreen);
        root.dataset.fullscreen = fullscreen ? "1" : "0";
      }
      // The page's paper for the next print: landscape (the default the host picks) or portrait
      if (state.print === "landscape" || state.print === "portrait") {
        let paper = document.getElementById("mia-desktop-print");
        if (!paper) {
          paper = document.createElement("style");
          paper.id = "mia-desktop-print";
          root.appendChild(paper);
        }
        paper.textContent = `@page { size: ${state.print}; }`;
      }
      if (state.insets && typeof state.insets === "object") {
        room = { left: Math.max(0, Number(state.insets.left) || 0), right: Math.max(0, Number(state.insets.right) || 0) };
      }
      insets(root);
      return true;
    },
    /** For the self-test: what the page looks like to the host */
    state() {
      const b = bar(), s = shell(), root = document.documentElement;
      return {
        desktop: root?.dataset.desktop ?? "",
        page: pageKind(),
        topbar: topbarHeight(),
        topbarPaddingLeft: b ? parseFloat(getComputedStyle(b).paddingLeft) : 0,
        font: document.body ? getComputedStyle(document.body).fontFamily : "",
        style: Boolean(document.getElementById("mia-desktop-style")),
        hooks: Boolean(s),
        nav: s?.navigation?.() ?? null,
        sidebarMini: Boolean(document.getElementById("shell")?.classList.contains("side-mini")),
        assistantOpen: !document.getElementById("shell")?.classList.contains("no-assistant"),
        hash: location.hash,
        windowActive: root?.dataset.windowActive,
        fullscreen: root?.dataset.fullscreen ?? "0",
        insets: { ...room },
      };
    },
    /** For the self-test: whether a press at (x, y), in the page's pixels, would move the window */
    dragTest(x, y) {
      const el = document.elementFromPoint(x, y);
      return el ? dragZone(y, el) : false;
    },
  };
  Object.defineProperty(window, "miaDesktop", { value: Object.freeze(api) });
  const announce = () => post({ type: "page", kind: pageKind(), topbar: topbarHeight(), title: document.title });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", announce, { once: true });
  else announce();
  // Back to a page the back-forward cache kept: its scripts do not run again, so the host hears of it here (F-160)
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    announce();
    sendNav();
  });
  post({ type: "hello", version: 1 });
})
