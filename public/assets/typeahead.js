// Typeahead over a whole list in the browser (kit v0.5): one query per session for the list (a few thousand rows come
// back whole, F-096), indexed once, then every key searched here in well under a millisecond. An ES module, so the
// views import it (`await import("/assets/typeahead.js")`) and the tests run it in Node; typed by typeahead.d.ts.
// From the fourth app's Salesforce typeahead (H4 row C5, F-096).

/** A text for matching: no accents, lower case, words split on anything that is not a letter or a digit */
export function norm(s) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * The list indexed once: each item keeps its fields, with its name normalised (`n`), the name's words (`w`) and the
 * words of `extra` (other fields a search of several words may match, such as a region or an owner).
 */
export function indexList(list, { name = (x) => x.name, extra = () => "" } = {}) {
  return list.map((item) => {
    const n = norm(name(item));
    return { item, n, w: n.split(" "), x: norm(extra(item)).split(" ").filter(Boolean) };
  });
}

/**
 * The items that match what is typed, best first: the name starts with it, then a word is it, then a word starts with
 * it, then it is inside the name; with several words, each must start a word of the name or of `extra`. `exact(q)`
 * may find one item by an ID typed whole (it comes first); `exclude(item)` leaves items out.
 */
export function typeahead(index, q, { limit = 20, exclude, exact } = {}) {
  const raw = String(q ?? "").trim();
  if (!raw) return [];
  const words = norm(raw).split(" ").filter(Boolean);
  const whole = words.join(" ");
  const hits = [];
  for (const e of index) {
    if (exclude?.(e.item)) continue;
    let score;
    if (exact?.(raw, e.item)) score = -1;
    else if (!words.length) continue;
    else if (e.n.startsWith(whole)) score = 0;
    else if (words.length === 1 && e.w.includes(whole)) score = 0.5;
    else if (words.length === 1 && e.w.some((w) => w.startsWith(whole))) score = 1;
    else if (e.n.includes(whole)) score = 2;
    else if (words.length > 1 && words.every((q1) => e.w.some((w) => w.startsWith(q1)) || e.x.some((w) => w.startsWith(q1)))) score = 3;
    else continue;
    hits.push([score, e]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1].n.length - b[1].n.length || a[1].n.localeCompare(b[1].n));
  return hits.slice(0, limit).map((h) => h[1].item);
}
