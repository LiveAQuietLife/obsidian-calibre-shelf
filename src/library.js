// Calibre Shelf — library.js
import { TFile } from "obsidian";
import { BOOK_EXTS } from "./constants.js";
import { fold, stripHtml, validDate } from "./query.js";

// ---------- library loading ----------
/**
 * @param columns Set of custom column labels Calibre currently has (from calibreColumns), or null to accept
 *   every column the .opf mentions. Calibre leaves deleted columns in a book's .opf until that book is edited.
 */
function parseOpf(xml, opfFile, columns = null) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const md = doc.getElementsByTagName("metadata")[0];
  if (!md) return null;
  const DC = "http://purl.org/dc/elements/1.1/";
  const all = (name) => Array.from(md.getElementsByTagNameNS(DC, name));
  const first = (name) => { const e = all(name)[0]; return e ? e.textContent.trim() : ""; };
  const meta = {};
  for (const m of Array.from(md.getElementsByTagName("meta"))) {
    const n = m.getAttribute("name");
    if (n) meta[n] = m.getAttribute("content");
  }
  const ids = {};
  for (const e of all("identifier")) {
    const scheme = (e.getAttribute("opf:scheme") || e.getAttributeNS("http://www.idpf.org/2007/opf", "scheme") || "").toLowerCase();
    if (scheme) ids[scheme] = e.textContent.trim();
  }
  const authors = all("creator")
    .filter((e) => { const r = e.getAttribute("opf:role"); return !r || r === "aut"; })
    .map((e) => e.textContent.trim()).filter(Boolean);
  const authorSort = (all("creator")[0] && all("creator")[0].getAttribute("opf:file-as")) || authors[0] || "";

  // Calibre "your own columns" (custom columns): calibre:user_metadata:#label → JSON with name, datatype, #value#
  // No prototype: a column labelled e.g. "constructor" must not find Object's method instead of nothing.
  const custom = Object.create(null);
  for (const [k, raw] of Object.entries(meta)) {
    const m = /^calibre:user_metadata:#(.+)$/.exec(k);
    if (!m) continue;
    if (columns && !columns.has(m[1].toLowerCase())) continue;
    let col;
    try { col = JSON.parse(raw); } catch { continue; }
    const values = customValues(col);
    custom[m[1].toLowerCase()] = { name: col.name || m[1], datatype: col.datatype || "text", multiple: !!(col.is_multiple && Object.keys(col.is_multiple).length), values };
  }
  const pages = custom.pages && custom.pages.values.length ? custom.pages.values[0] : null;

  const folder = opfFile.parent;
  const files = folder ? folder.children.filter((f) => f instanceof TFile && BOOK_EXTS.includes(f.extension.toLowerCase())) : [];
  const coverFile = folder ? folder.children.find((f) => f instanceof TFile && /^cover\.(jpe?g|png|webp)$/i.test(f.name)) : null;

  const published = validDate(first("date"));
  const added = validDate(meta["calibre:timestamp"]);
  const description = first("description");
  const book = {
    id: ids.calibre || folder.path,
    folder: folder.path,
    title: first("title") || folder.name,
    titleSort: meta["calibre:title_sort"] || first("title"),
    authors,
    authorSort,
    publisher: first("publisher"),
    tags: all("subject").map((e) => e.textContent.trim()).filter(Boolean),
    language: all("language").map((e) => e.textContent.trim()).join(", "),
    series: meta["calibre:series"] || "",
    seriesIndex: meta["calibre:series_index"] || "",
    rating: meta["calibre:rating"] ? parseFloat(meta["calibre:rating"]) / 2 : 0,
    description,
    published,
    year: published ? published.getUTCFullYear() : null,
    added,
    isbn: ids.isbn || "",
    identifiers: ids,
    pages,
    custom,
    files,
    formats: files.map((f) => f.extension.toUpperCase()),
    cover: coverFile ? coverFile.path : null,
  };
  book._f = {
    title: fold(book.title),
    authors: book.authors.map(fold),
    tags: book.tags.map(fold),
    publisher: fold(book.publisher),
    series: fold(book.series),
    formats: book.formats.map(fold),
    language: fold(book.language),
    isbn: fold(book.isbn),
    description: fold(stripHtml(description)),
    custom: Object.assign(Object.create(null), Object.fromEntries(Object.entries(custom).map(([k, c]) => [k, c.values.map(fold)]))),
  };
  const customHay = Object.entries(custom).filter(([, c]) => c.datatype !== "comments").flatMap(([k]) => book._f.custom[k]);
  book._hay = [book._f.title, ...book._f.authors, ...book._f.tags, book._f.publisher, book._f.series,
    book._f.isbn, book._f.description, ...customHay].join(" \u0001 ");
  return book;
}

/** A custom column's value(s) as display strings; [] when empty. */
function customValues(col) {
  const v = col["#value#"];
  if (v === null || v === undefined || v === "") return [];
  if (col.datatype === "bool") return [v ? "Yes" : "No"];
  if (col.datatype === "datetime") { const d = validDate(v); return d ? [d.toISOString().slice(0, 10)] : []; }
  if (col.datatype === "comments") return [stripHtml(String(v))];
  if (col.datatype === "rating") return [`${Math.round(Number(v) / 2)}★`];
  return (Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).filter(Boolean);
}

/**
 * Calibre's current custom column labels, from metadata_db_prefs_backup.json → field_metadata
 * (Calibre rewrites it when columns are added or removed). Returns a Set of lowercase labels, or null
 * when the file is missing or unreadable, so callers fall back to whatever the .opf files say.
 */
function parseColumnList(json) {
  let data;
  try { data = JSON.parse(json); } catch { return null; }
  const fm = data && data.field_metadata;
  if (!fm || typeof fm !== "object") return null;
  const labels = new Set();
  for (const [key, f] of Object.entries(fm)) {
    if (!f || !f.is_custom) continue;
    const label = String(f.label || key.replace(/^#/, "")).toLowerCase();
    if (label) labels.add(label);
  }
  return labels;
}

const PREFS_FILE = "metadata_db_prefs_backup.json";

async function calibreColumns(app, libraryPath) {
  const path = `${libraryPath}/${PREFS_FILE}`;
  try {
    const file = app.vault.getFileByPath(path);
    return file ? parseColumnList(await app.vault.cachedRead(file)) : null;
  } catch (e) {
    console.warn("Calibre Shelf: could not read", path, e);
    return null;
  }
}

/**
 * Does a file created, deleted or renamed at `path` change what the shelf shows? Book folders, book files,
 * covers, metadata.opf and Calibre's column list do. Reader side files (Finally A Reader's .annotations.json,
 * which it writes on the first highlight) and anything else don't, so they no longer reload the library.
 */
function affectsLibrary(path, libraryPath, isFolder = false) {
  if (!path || !path.startsWith(libraryPath + "/")) return false;
  if (isFolder) return true;
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name === "metadata.opf" || path === `${libraryPath}/${PREFS_FILE}`) return true;
  if (/^cover\.(jpe?g|png|webp)$/i.test(name)) return true;
  const dot = name.lastIndexOf(".");
  return dot > 0 && BOOK_EXTS.includes(name.slice(dot + 1).toLowerCase());
}

/** Files that mark a Calibre library's top folder. metadata_db_prefs_backup.json also counts, for a vault synced without .db files. */
const LIBRARY_MARKERS = ["metadata.db", PREFS_FILE];

/**
 * The Calibre libraries in a list of vault file paths: the folders holding metadata.db (or Calibre's
 * prefs backup), sorted. The vault's top level doesn't count (the shelf needs a library folder).
 */
function libraryFolders(paths) {
  const found = new Set();
  for (const p of paths) {
    const slash = p.lastIndexOf("/");
    if (slash <= 0) continue;
    if (LIBRARY_MARKERS.includes(p.slice(slash + 1))) found.add(p.slice(0, slash));
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

/** The Calibre libraries in this vault (folder paths). */
function findLibraries(app) {
  return libraryFolders(app.vault.getFiles().filter((f) => LIBRARY_MARKERS.includes(f.name)).map((f) => f.path));
}

export { parseOpf, parseColumnList, calibreColumns, affectsLibrary, libraryFolders, findLibraries, LIBRARY_MARKERS, PREFS_FILE };
