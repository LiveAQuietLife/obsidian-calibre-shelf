// Calibre Shelf — query.js

// ---------- helpers ----------
const fold = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function stripHtml(html) {
  if (!html) return "";
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ").trim();
}

function validDate(s) {
  if (!s) return null;
  const d = new Date(s);
  if (isNaN(d) || d.getUTCFullYear() < 1000) return null; // Calibre uses 0101 for "unknown"
  return d;
}

/** Split a query into tokens, honouring "quoted phrases", field:value and -negation. */
function parseQuery(q) {
  const out = [];
  // field:=value means exact match (used by the filter dropdowns and side panel)
  const re = /(-?)(?:(#?\w+):(=?))?(?:"([^"]*)"|(\S+))/g;
  let m;
  while ((m = re.exec(q || ""))) {
    const value = fold(m[4] !== undefined ? m[4] : m[5]);
    if (!value) continue;
    const field = m[2] ? m[2].toLowerCase() : null;
    out.push({
      neg: m[1] === "-", field, exact: !!m[3], value, raw: m[0],
      key: field ? FIELD_ALIASES[field] || null : null,
    });
  }
  return out;
}

/** Positive filters on these fields combine with OR (PDF or EPUB); everything else is AND. */
const OR_FIELDS = new Set(["authors", "formats", "publisher", "language", "series"]);

function matchQuery(book, toks) {
  const groups = new Map();
  for (const t of toks) {
    if (!t.neg && t.key && OR_FIELDS.has(t.key)) {
      if (!groups.has(t.key)) groups.set(t.key, []);
      groups.get(t.key).push(t);
    } else if (!matchToken(book, t)) return false;
  }
  for (const g of groups.values()) if (!g.some((t) => matchToken(book, t))) return false;
  return true;
}

/**
 * Make Calibre custom columns searchable. cols: [{ label, multiple }]. Each gets the field "label" (or "#label"
 * when the label is taken by a built-in field, like "tag"); "#label" always works. Single-value columns
 * combine with OR (Commentary or Monograph), multi-value ones with AND, like tags. Returns the field name used for each.
 */
function registerCustomFields(cols) {
  for (const k of Object.keys(FIELD_ALIASES)) if (FIELD_ALIASES[k].startsWith("c:")) delete FIELD_ALIASES[k];
  for (const k of [...OR_FIELDS]) if (k.startsWith("c:")) OR_FIELDS.delete(k);
  const fields = {};
  for (const { label, multiple } of cols) {
    const key = `c:${label}`;
    const field = FIELD_ALIASES[label] ? `#${label}` : label;
    FIELD_ALIASES[field] = key;
    FIELD_ALIASES[`#${label}`] = key;
    if (!multiple) OR_FIELDS.add(key);
    fields[label] = field;
  }
  return fields;
}

/** Build a filter token as it appears in the search box. */
function filterToken(field, value) {
  return `${field}:=${quoteIfNeeded(value)}`;
}

const FIELD_ALIASES = {
  title: "title", t: "title",
  author: "authors", authors: "authors", a: "authors", by: "authors",
  tag: "tags", tags: "tags", subject: "tags",
  publisher: "publisher", pub: "publisher",
  series: "series",
  format: "formats", fmt: "formats", ext: "formats",
  lang: "language", language: "language",
  isbn: "isbn",
  year: "year",
  desc: "description", description: "description",
  rating: "rating", stars: "rating",
  note: "note", notes: "note",
  convert: "convert",
};

const READABLE = ["PDF", "EPUB"];
const yes = (v) => /^(y|yes|true|1)$/.test(v);

function matchToken(book, tok) {
  let hit;
  const f = tok.field && FIELD_ALIASES[tok.field];
  if (!f) {
    hit = book._hay.includes(tok.field ? fold(tok.field + ":") + tok.value : tok.value);
  } else if (f === "rating") {
    hit = book.rating >= parseFloat(tok.value || "0");
  } else if (f.startsWith("c:")) {
    const v = (book._f.custom && book._f.custom[f.slice(2)]) || [];
    hit = v.some(tok.exact ? (x) => x === tok.value : (x) => x.includes(tok.value));
  } else if (f === "note") {
    // book.hasNote is kept up to date by the plugin's note index
    hit = !!book.hasNote === yes(tok.value);
  } else if (f === "convert") {
    // "Needs converting": no format Obsidian can open
    hit = !book.formats.some((x) => READABLE.includes(x)) === yes(tok.value);
  } else if (f === "year") {
    const m = tok.value.match(/^(\d{4})?(-)?(\d{4})?$/);
    if (m && book.year) {
      const lo = m[1] ? +m[1] : -Infinity;
      const hi = m[2] ? (m[3] ? +m[3] : Infinity) : (m[1] ? +m[1] : Infinity);
      hit = book.year >= lo && book.year <= hi;
    } else hit = false;
  } else {
    const v = book._f[f];
    const test = tok.exact ? (x) => x === tok.value : (x) => x.includes(tok.value);
    hit = Array.isArray(v) ? v.some(test) : test(v || "");
  }
  return tok.neg ? !hit : hit;
}

function quoteIfNeeded(s) {
  return /[\s"]/.test(s) ? `"${s.replace(/"/g, "")}"` : s;
}

export { fold, stripHtml, validDate, parseQuery, FIELD_ALIASES, OR_FIELDS, matchQuery, matchToken, filterToken, quoteIfNeeded, registerCustomFields };
