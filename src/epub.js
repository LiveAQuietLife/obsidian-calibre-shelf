// Calibre Shelf — epub.js
// Chapter names for EPUB highlights. Finally A Reader records a highlight's place as
// [section, character offset], where the sections are the HTML files of the book's spine,
// in order. This reads the EPUB's table of contents (EPUB 3 nav, else EPUB 2 NCX), places
// each entry at a [section, offset], and answers "which chapter is this position in?".
// Read-only: the EPUB is never changed.

const cache = new Map(); // path → { mtime, toc }

// ---------- a minimal zip reader (EPUBs are zip files) ----------
function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const utf8 = new TextDecoder();
  const entries = new Map();
  for (let n = 0; n < count && dv.getUint32(p, true) === 0x02014b50; n++) {
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    entries.set(utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen)), { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  async function text(name) {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
    const data = bytes.subarray(start, start + e.size);
    if (e.method === 0) return utf8.decode(data);
    if (e.method !== 8) return null;
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Response(stream).text();
  }
  return { text };
}

// ---------- helpers ----------
function parse(text, type) {
  const doc = new DOMParser().parseFromString(text || "", type);
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}
const parseXml = (t) => parse(t, "application/xml");
const parseHtml = (t) => parse(t, "application/xhtml+xml") || new DOMParser().parseFromString(t || "", "text/html");
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
const byName = (el, name) => Array.from(el.getElementsByTagNameNS("*", name));

/** Resolve an href relative to a file inside the book; returns [path, fragment]. */
function resolve(base, href) {
  const [raw, frag = ""] = (href || "").split("#");
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep as is */ }
  const parts = base.split("/").slice(0, -1);
  for (const seg of decoded.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return [parts.join("/"), frag];
}

/** Characters of text before the element with this id, counted the way the text reads. */
function offsetOf(doc, id) {
  if (!id) return 0;
  const target = doc.getElementById(id) || doc.querySelector(`[name="${CSS.escape(id)}"]`);
  const body = doc.body || doc.documentElement;
  if (!target || !body) return 0;
  let n = 0;
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (target.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING || target.contains(node)) break;
    n += node.nodeValue.length;
  }
  return n;
}

// Some books (often converted from Kindle) list figures and tables among the chapters. A highlight
// after "Figure 3" still belongs to the chapter, so those entries are left out.
const NOT_A_CHAPTER = /^(fig(ure)?|table|plate|illustration|map|image|photo|chart|diagram)\.?\s*[\dIVXLC]+\b/i;

/** "Preface . . . . . . 17" (a printed contents page turned into the table of contents) → "Preface". */
function tidyTitle(title) {
  return clean(title).replace(/(\s*\.){3,}\s*[\divxlc]*\s*$/i, "").trim();
}

// ---------- table of contents ----------
function navEntries(doc, navPath) {
  const navs = byName(doc, "nav");
  const toc = navs.find((n) => /\btoc\b/.test(n.getAttribute("epub:type") || n.getAttributeNS("http://www.idpf.org/2007/ops", "type") || "")) || navs[0];
  if (!toc) return [];
  const out = [];
  const walk = (ol, depth) => {
    for (const li of Array.from(ol.children).filter((c) => c.localName === "li")) {
      const a = Array.from(li.children).find((c) => c.localName === "a" || c.localName === "span");
      if (a && a.getAttribute("href")) {
        const [path, frag] = resolve(navPath, a.getAttribute("href"));
        out.push({ title: clean(a.textContent), path, frag, depth });
      }
      const sub = Array.from(li.children).find((c) => c.localName === "ol");
      if (sub) walk(sub, depth + 1);
    }
  };
  const ol = byName(toc, "ol")[0];
  if (ol) walk(ol, 0);
  return out;
}

function ncxEntries(doc, ncxPath) {
  const out = [];
  const walk = (parent, depth) => {
    for (const np of Array.from(parent.children).filter((c) => c.localName === "navPoint")) {
      const label = byName(np, "text")[0];
      const content = Array.from(np.children).find((c) => c.localName === "content");
      if (content && content.getAttribute("src")) {
        const [path, frag] = resolve(ncxPath, content.getAttribute("src"));
        out.push({ title: clean(label && label.textContent), path, frag, depth });
      }
      walk(np, depth + 1);
    }
  };
  const map = byName(doc, "navMap")[0];
  if (map) walk(map, 0);
  return out;
}

/** The book's chapters placed at Finally A Reader positions: [{ title, depth, at: [section, offset] }], in reading order. */
async function loadToc(app, file) {
  const hit = cache.get(file.path);
  if (hit && hit.mtime === file.stat.mtime) return hit.toc;

  const zip = readZip(await app.vault.readBinary(file));
  const container = parseXml(await zip.text("META-INF/container.xml"));
  const rootfile = container && byName(container, "rootfile")[0];
  const opfPath = rootfile && rootfile.getAttribute("full-path");
  const opf = opfPath && parseXml(await zip.text(opfPath));
  if (!opf) throw new Error("no package file");

  const manifest = new Map();
  for (const item of byName(opf, "item")) {
    manifest.set(item.getAttribute("id"), {
      path: resolve(opfPath, item.getAttribute("href") || "")[0],
      type: item.getAttribute("media-type") || "",
      props: item.getAttribute("properties") || "",
    });
  }
  // Same rule as Finally A Reader: every spine item that is HTML, in order.
  const spineEl = byName(opf, "spine")[0];
  const sections = byName(opf, "itemref").map((r) => manifest.get(r.getAttribute("idref"))).filter((i) => i && /html/.test(i.type));
  const sectionOf = new Map(sections.map((s, i) => [s.path, i]));

  let entries = [];
  const nav = [...manifest.values()].find((i) => /\bnav\b/.test(i.props));
  if (nav) {
    const doc = parseHtml(await zip.text(nav.path));
    if (doc) entries = navEntries(doc, nav.path);
  }
  if (!entries.length) {
    const ncxId = spineEl && spineEl.getAttribute("toc");
    const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((i) => /dtbncx/.test(i.type));
    if (ncx) {
      const doc = parseXml(await zip.text(ncx.path));
      if (doc) entries = ncxEntries(doc, ncx.path);
    }
  }

  const docs = new Map();
  const toc = [];
  for (const e of entries) {
    const section = sectionOf.get(e.path);
    const title = tidyTitle(e.title);
    if (section === undefined || !title || NOT_A_CHAPTER.test(title)) continue;
    let offset = 0;
    if (e.frag) {
      if (!docs.has(e.path)) docs.set(e.path, parseHtml(await zip.text(e.path)));
      const doc = docs.get(e.path);
      offset = doc ? offsetOf(doc, e.frag) : 0;
    }
    toc.push({ title, depth: e.depth, at: [section, offset] });
  }
  // Reading order; entries at the same place keep their table-of-contents order (a part, then its first chapter).
  toc.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  cache.set(file.path, { mtime: file.stat.mtime, toc });
  return toc;
}

/** The chapter a Finally A Reader position is in: the last table-of-contents entry at or before it. */
function chapterAt(toc, position) {
  if (!toc || !Array.isArray(position)) return null;
  const [s, o = 0] = position;
  let found = null;
  for (const e of toc) {
    if (e.at[0] < s || (e.at[0] === s && e.at[1] <= o)) found = e;
    else break;
  }
  return found ? found.title : null;
}

export { loadToc, chapterAt, readZip, tidyTitle, NOT_A_CHAPTER };
