// Calibre Shelf — query.js

// ---------- helpers ----------
// String(): frontmatter values can be numbers (title: 1776) or lists, not only text.
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Named entities seen in Calibre descriptions (publisher blurbs); numeric ones (&#8217; &#x2019;) are decoded too.
const ENTITIES = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", sbquo: "‚", bdquo: "„", laquo: "«", raquo: "»",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", shy: "",
  copy: "©", reg: "®", trade: "™", deg: "°", sect: "§", para: "¶", dagger: "†", Dagger: "‡",
};
// &#128;–&#159; in old Windows-made blurbs mean Windows-1252 characters (&#146; is an apostrophe), as browsers read them.
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

/** Decode HTML entities in one pass, so "&amp;lt;" becomes "&lt;", not "<". Unknown ones are left as they are. */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (n >= 0x80 && n <= 0x9f) return CP1252[n - 0x80];
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

function stripHtml(html) {
  if (!html) return "";
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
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

// No prototype, so typed field names like "constructor:" or "toString:" are unknown fields, not Object's methods.
const FIELD_ALIASES = Object.assign(Object.create(null), {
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
});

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
    const v = (book._f.custom && Object.hasOwn(book._f.custom, f.slice(2)) && book._f.custom[f.slice(2)]) || [];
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

export { fold, stripHtml, decodeEntities, validDate, parseQuery, FIELD_ALIASES, OR_FIELDS, matchQuery, matchToken, filterToken, quoteIfNeeded, registerCustomFields };
