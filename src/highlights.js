// Calibre Shelf — highlights.js
// Reading a book's highlights from the readers we support. Each "highlight reader" turns one program's
// storage into the same item shape, and readAnnotations merges them per book file in reading order:
//   { kind: "highlight" | "note", text, note, page, order, chapter, source }
// Supported: Finally A Reader (.annotations.json beside the book) and Calibre's own viewer
// (calibre:annotation entries in the book's metadata.opf). Nothing here ever writes.
import { tidyTitle, loadToc, chapterAt } from "./epub.js";

const SOURCE_NAMES = { far: "Finally A Reader", calibre: "Calibre viewer" };

const collapse = (s) => (s || "").replace(/\s+/g, " ").trim();

function compareOrder(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] === undefined ? -Infinity : a[i], y = b[i] === undefined ? -Infinity : b[i];
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

async function readText(app, path) {
  try {
    if (!(await app.vault.adapter.exists(path))) return null;
    return await app.vault.adapter.read(path);
  } catch (e) {
    console.warn("Calibre Shelf: could not read", path, e);
    return null;
  }
}

// ---------- Finally A Reader ----------
/** Where Finally A Reader keeps a file's annotations. */
function sidecarPath(file) {
  const ext = file.extension.toLowerCase();
  if (ext === "epub") return `${file.path}.annotations.json`;
  if (ext === "pdf") return file.path.replace(/\.pdf$/i, "") + ".annotations.json";
  return null;
}

function topRect(rects) {
  let best = null;
  for (const r of rects || []) if (!best || r.page < best.page || (r.page === best.page && r.y < best.y)) best = r;
  return best;
}

/** Finally A Reader's .annotations.json → items. EPUB order is [section, character]. */
function farItems(data, pdf) {
  const items = [];
  for (const h of (data && data.highlights) || []) {
    const text = collapse(h.text);
    if (!text) continue;
    let page = null, order = [Infinity];
    if (pdf) {
      const r = topRect(h.rects);
      page = r ? r.page : h.page || null;
      order = [page || 0, r ? r.y : 0];
    } else if (h.epub && Array.isArray(h.epub.start)) order = h.epub.start;
    items.push({ kind: "highlight", text, note: (h.note || "").trim(), page, order, source: "far" });
  }
  for (const n of (data && data.notes) || []) {
    const text = (n.text || "").trim();
    if (!text) continue;
    let page = null, order = [Infinity];
    if (pdf) { page = n.page || null; order = [page || 0, n.position ? n.position.y : 0]; }
    else if (n.epub && Array.isArray(n.epub.at)) order = n.epub.at;
    items.push({ kind: "note", text, page, order, source: "far" });
  }
  return items;
}

const finallyAReader = {
  id: "far",
  async read(app, book) {
    const out = [];
    for (const file of book.files) {
      const p = sidecarPath(file);
      if (!p) continue;
      const raw = await readText(app, p);
      if (raw === null) continue;
      let data;
      try { data = JSON.parse(raw); } catch (e) { console.warn("Calibre Shelf: could not read", p, e); continue; }
      out.push({ file, items: farItems(data, file.extension.toLowerCase() === "pdf") });
    }
    return out;
  },
};

// ---------- Calibre's viewer ----------
const ENTITIES = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (m, e) => {
  if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()];
});

/** Numbers in a CFI path ("/2/4[id]/12/1:425" → [2, 4, 12, 1, 425]), for ordering within a section. */
const cfiSteps = (cfi) => (String(cfi || "").match(/\d+/g) || []).map(Number);

/**
 * calibre:annotation entries in a metadata.opf → [{ format, items }].
 * Calibre stores each annotation once per user (local viewer, web, "*") under one uuid, and keeps deleted
 * ones as { removed: true }. The newest copy of each uuid wins; removed ones and bookmarks are dropped.
 */
function calibreAnnotations(opfXml) {
  const newest = new Map();
  for (const tag of opfXml.match(/<meta\b[^>]*>/g) || []) {
    if (!/\bname="calibre:annotation"/.test(tag)) continue;
    const m = /\bcontent="([^"]*)"/.exec(tag);
    if (!m) continue;
    let entry;
    try { entry = JSON.parse(decodeXml(m[1])); } catch { continue; }
    const a = entry && entry.annotation;
    if (!a || a.type !== "highlight" || !a.uuid) continue;
    const prev = newest.get(a.uuid);
    if (!prev || String(a.timestamp || "") > String(prev.a.timestamp || "")) newest.set(a.uuid, { a, format: String(entry.format || "") });
  }
  const byFormat = new Map();
  for (const { a, format } of newest.values()) {
    if (a.removed) continue;
    const text = collapse(a.highlighted_text);
    if (!text) continue;
    const titles = Array.isArray(a.toc_family_titles) ? a.toc_family_titles : [];
    const chapter = titles.length ? tidyTitle(titles[titles.length - 1]) || null : null;
    // [section, ∞, …cfi]: same section numbers as Finally A Reader; within a section, after its highlights.
    const order = Number.isInteger(a.spine_index) ? [a.spine_index, Infinity, ...cfiSteps(a.start_cfi)] : [Infinity];
    const key = format.toLowerCase();
    if (!byFormat.has(key)) byFormat.set(key, []);
    byFormat.get(key).push({ kind: "highlight", text, note: (a.notes || "").trim(), page: null, order, chapter, source: "calibre" });
  }
  return [...byFormat].map(([format, items]) => ({ format, items }));
}

const calibreViewer = {
  id: "calibre",
  async read(app, book) {
    if (!book.folder || !book.files.length) return [];
    const xml = await readText(app, `${book.folder}/metadata.opf`);
    if (!xml || !xml.includes("calibre:annotation")) return [];
    return calibreAnnotations(xml).map(({ format, items }) => ({
      // The book file in that format; if it's gone (e.g. converted and deleted), the first file.
      file: book.files.find((f) => f.extension.toLowerCase() === format) || book.files[0],
      items,
    }));
  },
};

const SOURCES = [finallyAReader, calibreViewer];

// ---------- all sources together ----------
/** Every book file that has highlights from any source: [{ file, items }], items in reading order. */
async function readAnnotations(app, book) {
  const byPath = new Map();
  for (const source of SOURCES) {
    let sets = [];
    try { sets = await source.read(app, book); } catch (e) { console.warn(`Calibre Shelf: ${source.id} highlights failed`, e); }
    for (const { file, items } of sets) {
      if (!byPath.has(file.path)) byPath.set(file.path, { file, items: [] });
      byPath.get(file.path).items.push(...items);
    }
  }
  const out = [];
  for (const file of book.files) {
    const set = byPath.get(file.path);
    if (!set) continue;
    set.items.sort((a, b) => compareOrder(a.order, b.order));
    // Chapter names from the EPUB's table of contents for items that don't bring their own.
    if (file.extension.toLowerCase() === "epub" && set.items.some((it) => !it.chapter)) {
      try {
        const toc = await loadToc(app, file);
        for (const it of set.items) if (!it.chapter) it.chapter = chapterAt(toc, it.order);
      } catch (e) { console.warn("Calibre Shelf: no chapter names for", file.path, e); }
    }
    out.push(set);
  }
  return out;
}

const countAnnotations = (sets) => sets.reduce((n, s) => n + s.items.length, 0);

/** Which sources a set of highlights came from, in SOURCES order: ["far", "calibre"]. */
const sourcesUsed = (sets) => SOURCES.map((s) => s.id).filter((id) => sets.some((set) => set.items.some((it) => it.source === id)));

export { readAnnotations, countAnnotations, sourcesUsed, sidecarPath, calibreAnnotations, farItems, SOURCE_NAMES };
