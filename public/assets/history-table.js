// History as a table (kit v0.5.1, from the fourth app's UX step), for any versioned record: When | What changed |
// By, one line per save, newest first; the day in the When column on the first line of each day; "Now" on the current
// version; a click or Enter opens one line in place (the state at that version, a changed text's before and after, and
// Restore this version); Esc closes it. Order the versions by the view's current flag or the base link, never by the
// time alone: Mosaic's "saved at" has whole seconds (F-134). An ES module: the app's views import it, and
// test/history-table.test.ts tests its pure parts in Node. It uses the shell's esc() and S only when it draws.

/** A version's day as the person reads it: "Today", "Yesterday", else "Mon 9 Nov 2026"; `iso` is a UTC instant */
export function dayLabel(iso, labels, locale = "en-GB", now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  const day = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(now)) return labels.today;
  if (day(d) === day(yesterday)) return labels.yesterday;
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(d).replace(",", "");
}

/** A version's time of day, 09:12 */
export function timeLabel(iso, locale = "en-GB") {
  return iso ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";
}

/**
 * The version a restore brought back: the newest older version whose state equals the restore's, by `same(a, b)`;
 * null when none does. `entries` newest first, `i` the restore's index
 */
export function restoredFrom(entries, i, same) {
  for (let j = i + 1; j < entries.length; j++) if (same(entries[j], entries[i])) return entries[j];
  return null;
}

/**
 * The table. `rows`: newest first, each { id, at (UTC ISO, or a date), what (HTML), who (text), now (bool), detail
 * (HTML, drawn only when open) }. `open`: the id of the opened line, if any. `labels`: { when, what, by, today,
 * yesterday, now }.
 */
export function historyTableHtml(rows, open, labels, locale = "en-GB") {
  let lastDay = null;
  const body = rows.map((r) => {
    const day = dayLabel(r.at, labels, locale), first = day !== lastDay;
    lastDay = day;
    const isOpen = r.id === open;
    return `<tr class="hx-l${first ? " daystart" : ""}${isOpen ? " open" : ""}" data-v="${esc(r.id)}" tabindex="0" aria-expanded="${isOpen}">
      <td class="hx-w">${first ? `<b>${esc(day)}</b>` : ""}${esc(timeLabel(r.at, locale))}</td>
      <td class="hx-what">${r.now ? `<span class="hx-now">${esc(labels.now)}</span>` : ""}${r.what}</td>
      <td class="hx-by">${esc(r.who ?? "")}</td></tr>${isOpen ? `<tr class="hx-det"><td colspan="3">${r.detail}</td></tr>` : ""}`;
  }).join("");
  return `<div class="card hx-card"><table class="hx"><thead><tr><th>${esc(labels.when)}</th><th>${esc(labels.what)}</th><th>${esc(labels.by)}</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

/**
 * The table's clicks and keys, on its container: a click or Enter opens a line (one at a time) or closes it, Esc closes,
 * ↑↓ move between lines; `toggle(id | null)` draws again, and the focus goes back to the line
 */
export function wireHistoryTable(box, open, toggle) {
  const lines = () => [...box.querySelectorAll("tr.hx-l")];
  const focusLine = (id) => box.querySelector(`tr.hx-l[data-v="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  box.onclick = (e) => {
    if (e.target.closest("button, a, summary, .hx-det")) return;
    const tr = e.target.closest("tr.hx-l");
    if (!tr) return;
    const id = tr.dataset.v;
    toggle(id === open() ? null : id);
    focusLine(id);
  };
  box.onkeydown = (e) => {
    const tr = e.target.closest?.("tr.hx-l");
    if (e.key === "Escape" && open()) { e.preventDefault(); e.stopPropagation(); const id = open(); toggle(null); focusLine(id); return; }
    if (!tr || e.target !== tr) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const id = tr.dataset.v; toggle(id === open() ? null : id); focusLine(id); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const all = lines(), next = all[all.indexOf(tr) + (e.key === "ArrowDown" ? 1 : -1)];
      next?.focus();
    }
  };
}
