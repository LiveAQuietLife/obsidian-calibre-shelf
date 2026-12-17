// Calibre Shelf — notes.js
// Literature notes: a note for a book, made from a template, with the book's
// highlights (Finally A Reader, Calibre's viewer; see highlights.js) in a marked
// section that "Update highlights" can refresh without touching anything else in the note.
import { Modal, Setting, Notice, TFile, normalizePath, moment } from "obsidian";
import { calibreUrl } from "./calibre.js";
import { fold, stripHtml } from "./query.js";
import { readAnnotations, countAnnotations, sourcesUsed, sidecarPath, SOURCE_NAMES } from "./highlights.js";

/** The readers we can take highlights from, for messages: "Finally A Reader and Calibre's viewer". */
const SUPPORTED = "Finally A Reader and Calibre's viewer";

// ---------- note names: "Lastname, Firstname. Title" (same rules as Book Import Check) ----------
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const PARTICLES = new Set(["da", "dal", "de", "del", "den", "der", "di", "du", "la", "le", "st", "st.", "ten", "ter", "van", "von"]);
const wordCount = (s) => s.trim().split(/\s+/).filter(Boolean).length;

function normalizeSuffix(s) {
  const bare = s.replace(/\.$/, "");
  return /^(jr|sr)$/i.test(bare) ? bare.charAt(0).toUpperCase() + bare.slice(1).toLowerCase() + "." : bare.toUpperCase();
}

/** "Kenneth L. Gentry Jr." -> "Gentry, Jr., Kenneth L." */
function flipName(raw) {
  let name = (raw || "").trim().replace(/\s+/g, " ").replace(/\((author|editor|ed\.?)\)$/i, "").trim();
  if (!name || /^unknown/i.test(name)) return "";
  let suffix = "";
  if (name.includes(",")) {
    const segments = name.split(/\s*,\s*/).filter(Boolean);
    const plain = segments.filter((s) => !SUFFIX.test(s));
    const found = segments.find((s) => SUFFIX.test(s));
    // "Kenneth L. Gentry, Jr." still needs flipping; "Hendricks, Howard G." is already flipped.
    if (!(found && plain.length === 1 && wordCount(plain[0]) > 1)) return name;
    name = plain[0];
    suffix = normalizeSuffix(found);
  }
  const words = name.split(" ");
  if (!suffix && words.length > 1 && SUFFIX.test(words[words.length - 1])) suffix = normalizeSuffix(words.pop());
  if (words.length === 1) return suffix ? `${words[0]}, ${suffix}` : words[0];
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has(words[start - 1].toLowerCase())) start--;
  const last = words.slice(start).join(" ");
  const given = words.slice(0, start).join(" ");
  return suffix ? `${last}, ${suffix}, ${given}` : `${last}, ${given}`;
}

/** One author: flipped. Two: "Pratchett, Terry and Neil Gaiman". Three or more: the first only. */
function sortAuthor(authors) {
  if (!authors.length) return "";
  const first = flipName(authors[0]);
  return authors.length === 2 && first ? `${first} and ${authors[1]}` : first;
}

function lastName(authors) {
  return authors.length ? flipName(authors[0]).split(",")[0].trim() : "";
}

function cleanForFileName(s) {
  return (s || "").replace(/\s*:\s*/g, "—").replace(/[\\/*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim();
}

/** File name without ".md". */
function buildFileName(author, title) {
  const a = cleanForFileName(author);
  const t = cleanForFileName(title).replace(/[. ]+$/, "");
  if (!t) return "";
  if (!a) return t;
  return `${a}${a.endsWith(".") ? "" : "."} ${t}`;
}

// ---------- the highlights section ----------
// Obsidian comments (%% … %%) mark the section, so they're hidden in Live Preview and Reading view.
// Notes made before 0.5.1 used HTML comments (<!-- … -->); those are still found and switched over on update.
// A section never runs across another start marker: if an end marker was lost, a leftover start marker earlier
// in the note must not pull the user's writing below it into the section (and so out of the note) on update.
const START = /(?:%%|<!--) calibre-shelf:highlights start/;
const REGION = /(?:%%|<!--) calibre-shelf:highlights start(?:(?!(?:%%|<!--) calibre-shelf:highlights start)[\s\S])*?(?:%%|<!--) calibre-shelf:highlights end (?:%%|-->)/;
const MARK_START = "%% calibre-shelf:highlights start %%";
const MARK_END = "%% calibre-shelf:highlights end %%";
const NO_HIGHLIGHTS = `_No highlights found. Calibre Shelf currently supports highlights from **Finally A Reader** and **Calibre's viewer**. Highlight there, then run "Update highlights". Highlights from other readers aren't brought in, but anything you write outside this section is kept._`;

/** A line of someone's text that starts like markdown ("# 1", "- 5", "1. Intro", "> said") would otherwise become a heading, list or quote. */
function escapeLineStart(line) {
  const numbered = /^(\d+)([.)])(\s|$)/.exec(line);
  if (numbered) return `${numbered[1]}\\${line.slice(numbered[1].length)}`;
  return /^[#>+*\-=|`~]/.test(line) ? `\\${line}` : line;
}

/**
 * A highlight is the book's own text, so nothing in it should turn into Markdown: *emphasis*, _emphasis_, `code`,
 * [[links]], [x](links), [^footnotes], <tags>, ==marks==, ~~strike~~, %%comments%%, $math$ or #tags. Escaped
 * characters still read as typed. Plain [brackets], common in scholarly quotes, stay as they are.
 */
function escapeInline(text) {
  return text
    .replace(/[\\*_`$]/g, "\\$&")
    .replace(/\[(?=[[^])/g, "\\[")
    .replace(/\](?=[([\]])/g, "\\]")
    .replace(/<(?=[A-Za-z/!?])/g, "\\<")
    .replace(/([=~%])(?=\1)/g, "\\$1")
    .replace(/(^|\s|\()#(?=[^\s#])/g, "$1\\#");
}

function renderHighlights(sets) {
  const lines = [MARK_START];
  const withItems = sets.filter((s) => s.items.length);
  if (!withItems.length) lines.push(NO_HIGHLIGHTS);
  const multi = withItems.length > 1;
  // Only when a book has highlights from more than one reader does each one say where it came from.
  const label = sourcesUsed(withItems).length > 1 ? (it) => ` *(${SOURCE_NAMES[it.source]})*` : () => "";
  for (const set of withItems) {
    if (multi) lines.push(`### From the ${set.file.extension.toUpperCase()}`, "");
    let chapter = null;
    for (const it of set.items) {
      // A heading whenever the chapter changes (EPUBs; PDFs have page links instead)
      if (it.chapter && it.chapter !== chapter) {
        if (lines[lines.length - 1] !== "" && lines.length > 1) lines.push("");
        lines.push(`${multi ? "####" : "###"} ${it.chapter}`, "");
        chapter = it.chapter;
      }
      const at = (it.page ? ` ([[${set.file.path}#page=${it.page}|p. ${it.page}]])` : "") + label(it);
      if (it.kind === "highlight") {
        lines.push(`- "${escapeInline(it.text)}"${at}`);
        if (it.note) {
          const noteLines = it.note.split(/\r?\n/).map(escapeLineStart);
          lines.push(`\t- ${noteLines[0]}`, ...noteLines.slice(1).map((l) => (l ? `\t  ${l}` : "")));
        }
      } else {
        const noteLines = it.text.split(/\r?\n/).map(escapeLineStart);
        lines.push(`- **Note:** ${noteLines[0]}${at}`, ...noteLines.slice(1).map((l) => (l ? `  ${l}` : "")));
      }
    }
    lines.push("");
  }
  while (lines[lines.length - 1] === "") lines.pop();
  lines.push(MARK_END);
  return lines.join("\n");
}

// ---------- templates ----------
const DEFAULT_TEMPLATE = `---
title: "{{title}}"
author: "{{author}}"
publisher: "{{publisher}}"
year: {{year}}
pages: "{{pages}}"
calibre-id: {{calibreId}}
created: {{date:YYYY-MM-DD}}T{{time:HH:mm}}
aliases:
  - "{{lastName}} {{year}}"
---

# {{title}}

**Book:** {{bookLink}} · {{calibreMarkdownLink}}

## Highlights

{{highlights}}
`;

/** Every {{token}} a template can use, with a short description (shown in settings). */
const TOKEN_HELP = [
  ["title", "Title"],
  ["author", "All authors, separated by commas (also {{authors}})"],
  ["authorLastFirst", 'As in the file name: "Pratchett, Terry and Neil Gaiman"'],
  ["lastName", "First author's surname, for aliases like \"Austen 1813\""],
  ["year", "Year published (also {{publishDate}}, as in Global Book Search templates)"],
  ["published", "Full publication date, YYYY-MM-DD"],
  ["publisher", "Publisher"],
  ["pages", "Pages, when Calibre has them (also {{totalPage}})"],
  ["isbn", "ISBN"],
  ["tags", "Calibre tags, separated by commas"],
  ["series / seriesIndex", "Series name and number"],
  ["language", "Language"],
  ["description", "Calibre's description, as plain text"],
  ["cover / coverEmbed", "Cover image path / the cover shown in the note"],
  ["bookLink / bookFile", "Link to the book file / its path"],
  ["formats", "Formats in the library, e.g. EPUB, PDF"],
  ["calibreId / calibreUuid", "Calibre's ids for the book"],
  ["calibreLink / calibreMarkdownLink", "calibre:// link / a ready-made [Show in Calibre](…) link"],
  ["highlights", `Highlights and notes from ${SUPPORTED} (kept up to date by Update highlights)`],
  ["highlightCount", "How many highlights and notes"],
  ["date:FORMAT / time:FORMAT", "Today's date or time, e.g. {{date:YYYY-MM-DD}}"],
  ["your Calibre columns", "By their label, e.g. {{category}} for a column labelled category. Empty when the book has no value."],
];

function tokenValues(plugin, book, opts) {
  const best = plugin.bestFile(book);
  const url = /^\d+$/.test(String(book.id)) ? calibreUrl(plugin, book) : "";
  const title = opts.title || book.title;
  const year = book.year ? String(book.year) : "";
  const values = {
    title,
    author: book.authors.join(", "),
    authors: book.authors.join(", "),
    firstAuthor: book.authors[0] || "",
    authorLastFirst: sortAuthor(book.authors),
    lastName: lastName(book.authors),
    year,
    publishDate: year,
    published: book.published ? book.published.toISOString().slice(0, 10) : "",
    publisher: book.publisher,
    pages: book.pages || "",
    totalPage: book.pages || "",
    isbn: book.isbn,
    tags: book.tags.join(", "),
    series: book.series,
    seriesIndex: book.seriesIndex,
    language: book.language,
    description: stripHtml(book.description),
    cover: book.cover || "",
    coverEmbed: book.cover ? `![[${book.cover}|150]]` : "",
    bookFile: best ? best.path : "",
    bookLink: best ? `[[${best.path}|${title.replace(/[|\]]/g, "")}]]` : "",
    formats: [...new Set(book.formats)].join(", "),
    calibreId: String(book.id),
    calibreUuid: book.identifiers.uuid || "",
    calibreLink: url,
    calibreMarkdownLink: url ? `[Show in Calibre](${url})` : "",
    highlights: opts.highlights,
    highlightCount: String(opts.count),
    fileName: opts.fileName || "",
  };
  // Calibre custom columns: {{category}} etc. (built-in tokens win if a name is taken)
  const tokenName = /^[A-Za-z]\w*$/;
  for (const [label, c] of Object.entries(book.custom || {})) {
    if (!(label in values) && tokenName.test(label)) values[label] = c.values.join(", ");
  }
  // Columns the library uses but this book's metadata doesn't mention yet: empty, not a leftover {{token}}
  for (const col of plugin.columns || []) {
    if (!(col.label in values) && tokenName.test(col.label)) values[col.label] = "";
  }
  return values;
}

/** Fill {{tokens}}. Inside the frontmatter, values are kept on one line and escaped when they sit in "double quotes". Unknown tokens are left as they are. */
function renderTemplate(template, values) {
  const sub = (text, inFrontmatter) => text.replace(/\{\{\s*([A-Za-z]\w*)(?::([^}]*))?\s*\}\}/g, (all, name, arg, offset, whole) => {
    let v;
    if (name === "date") v = moment().format(arg ? arg.trim() : "YYYY-MM-DD");
    else if (name === "time") v = moment().format(arg ? arg.trim() : "HH:mm");
    else if (Object.prototype.hasOwnProperty.call(values, name)) v = values[name] == null ? "" : String(values[name]);
    else return all;
    if (inFrontmatter) {
      v = v.replace(/\s*\r?\n\s*/g, " ");
      const lineStart = whole.lastIndexOf("\n", offset - 1) + 1;
      const quotes = (whole.slice(lineStart, offset).match(/"/g) || []).length;
      if (quotes % 2 === 1) v = v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    }
    return v;
  });
  const fm = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(template);
  if (!fm) return sub(template, false);
  return sub(fm[0], true) + sub(template.slice(fm[0].length), false);
}

async function loadTemplate(plugin) {
  const p = (plugin.settings.templatePath || "").trim();
  if (p) {
    const f = plugin.app.vault.getAbstractFileByPath(normalizePath(p));
    if (f instanceof TFile) return { text: await plugin.app.vault.read(f), from: f.path };
  }
  return { text: DEFAULT_TEMPLATE, from: null };
}

// ---------- finding a book's note ----------
// String(): a hand-made note's frontmatter title can be a number (title: 1776).
const titleKey = (s) => fold(String(s ?? "").split(/[:—–]/)[0]).replace(/[^a-z0-9]/g, "");

/** The book's literature note, if there is one: by calibre-id / calibre-uuid in frontmatter, else by title and author in the notes folder. */
function findNote(plugin, book) {
  return plugin.noteIndex().get(String(book.id)) || null;
}

/** Every book's literature note in one pass: Map of book id → note file. A note naming the book by calibre-id (or calibre-uuid) wins over a title match. */
function buildNoteIndex(plugin) {
  const index = new Map(), byTitleMatch = new Set();
  const byUuid = new Map(plugin.books.filter((b) => b.identifiers.uuid).map((b) => [b.identifiers.uuid, b]));
  const folder = notesFolder(plugin);
  for (const f of plugin.app.vault.getMarkdownFiles()) {
    const fm = (plugin.app.metadataCache.getFileCache(f) || {}).frontmatter;
    let book = null, strong = false;
    if (fm && fm["calibre-id"] != null) { book = plugin.byId.get(String(fm["calibre-id"])); strong = true; }
    else if (fm && fm["calibre-uuid"]) { book = byUuid.get(fm["calibre-uuid"]); strong = true; }
    else if (folder === "/" || f.path.startsWith(folder + "/")) book = bookForNote(plugin, f.path);
    if (!book) continue;
    const id = String(book.id);
    if (index.has(id) && !(strong && byTitleMatch.has(id))) continue;
    index.set(id, f);
    if (strong) byTitleMatch.delete(id); else byTitleMatch.add(id);
  }
  return index;
}

const notesFolder = (plugin) => normalizePath(plugin.settings.notesFolder || "/");

/** Does a note without calibre-id look like this book's? Same title (before any subtitle) and the first author's surname. */
function sameBook(book, fm, basename) {
  if (titleKey(fm.title || basename.replace(/^[^.]*\.\s*/, "")) !== titleKey(book.title)) return false;
  const surname = fold(lastName(book.authors));
  const who = fold(Array.isArray(fm.author) ? fm.author.join(" ") : String(fm.author || basename));
  return !surname || who.includes(surname);
}

/** The reverse of findNote: the book a note is for, or null. Uses plugin.byId and plugin.byTitle (built on load). */
function bookForNote(plugin, path) {
  const cache = plugin.app.metadataCache.getCache(path);
  const fm = (cache && cache.frontmatter) || {};
  if (fm["calibre-id"] != null) return plugin.byId.get(String(fm["calibre-id"])) || null;
  const folder = notesFolder(plugin);
  if (folder !== "/" && !path.startsWith(folder + "/")) return null;
  const basename = path.split("/").pop().replace(/\.md$/, "");
  const noteTitle = fm.title || basename.replace(/^[^.]*\.\s*/, "");
  const candidates = plugin.byTitle.get(titleKey(noteTitle)) || [];
  const matches = candidates.filter((b) => sameBook(b, fm, basename));
  if (matches.length <= 1) return matches[0] || null;
  // Several books share the title before the subtitle and the author ("Romans: Volume 1", "Romans: Volume 2").
  // Only the full title can tell them apart; if it doesn't, match none rather than risk the wrong book.
  const full = fullTitleKey(noteTitle);
  const exact = matches.filter((b) => fullTitleKey(b.title) === full);
  return exact.length === 1 ? exact[0] : null;
}

/** The whole title, subtitle included, letters and digits only ("Romans: Volume 1" and the file name's "Romans—Volume 1" agree). */
const fullTitleKey = (s) => fold(s).replace(/[^a-z0-9]/g, "");

// ---------- create and update ----------
async function createNote(plugin, book, { title, fileName, folder }) {
  const { vault } = plugin.app;
  const sets = await readAnnotations(plugin.app, book);
  const count = countAnnotations(sets);
  const tpl = await loadTemplate(plugin);
  const content = renderTemplate(tpl.text, tokenValues(plugin, book, { title, fileName, highlights: renderHighlights(sets), count }));
  const dir = normalizePath(folder || "/");
  if (dir !== "/" && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
  const path = normalizePath(`${dir === "/" ? "" : dir + "/"}${fileName}.md`);
  const file = await vault.create(path, content);
  return { file, count };
}

/** Refresh the highlights section (adding one at the end if the note has none), and record the calibre-id. */
async function updateHighlights(plugin, book, file) {
  const sets = await readAnnotations(plugin.app, book);
  const count = countAnnotations(sets);
  const block = renderHighlights(sets);
  let added = false, broken = false;
  await plugin.app.vault.process(file, (text) => {
    if (REGION.test(text)) return text.replace(REGION, () => block);
    // A start marker with no end marker after it: we can't tell where the old highlights stop, so change nothing.
    if (START.test(text)) { broken = true; return text; }
    added = true;
    return `${text.replace(/\s+$/, "")}\n\n## Highlights\n\n${block}\n`;
  });
  if (broken) {
    throw new Error(`"${file.basename}" has the start of a highlights section but no end marker, so nothing was changed. ` +
      `Put "${MARK_END}" back after the old highlights (or delete the start marker), then update again.`);
  }
  await plugin.app.fileManager.processFrontMatter(file, (fm) => {
    if (fm["calibre-id"] == null && /^\d+$/.test(String(book.id))) fm["calibre-id"] = Number(book.id);
  });
  return { count, added };
}

async function openNote(plugin, file) {
  await plugin.app.workspace.getLeaf("tab").openFile(file);
}

// ---------- the "create a literature note" dialog ----------
class LitNoteModal extends Modal {
  constructor(plugin, book) {
    super(plugin.app);
    this.plugin = plugin;
    this.book = book;
    this.title = book.title;
    this.author = sortAuthor(book.authors);
    this.folder = plugin.settings.notesFolder || "";
  }

  async onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass("cs-litnote-modal");
    contentEl.createEl("h3", { text: "Create literature note" });
    const sets = await readAnnotations(this.app, this.book);
    const count = countAnnotations(sets);
    const tpl = await loadTemplate(this.plugin);

    new Setting(contentEl).setName("Title").setDesc("Used in the file name and the note.")
      .addText((t) => { t.setValue(this.title).onChange((v) => { this.title = v; this.refresh(); }); t.inputEl.addClass("cs-wide"); });
    new Setting(contentEl).setName("Author").setDesc("For the file name: last name, first name.")
      .addText((t) => { t.setValue(this.author).onChange((v) => { this.author = v; this.refresh(); }); t.inputEl.addClass("cs-wide"); });
    new Setting(contentEl).setName("Folder")
      .addText((t) => t.setValue(this.folder).onChange((v) => { this.folder = v.trim(); this.refresh(); }));

    this.previewEl = contentEl.createDiv("cs-litnote-preview");
    const info = contentEl.createDiv("cs-litnote-info");
    const all = sets.flatMap((s) => s.items);
    const h = all.filter((i) => i.kind === "highlight").length, n = all.length - h;
    const parts = [h && `${h} highlight${h === 1 ? "" : "s"}`, n && `${n} note${n === 1 ? "" : "s"}`].filter(Boolean);
    const from = sourcesUsed(sets).map((id) => SOURCE_NAMES[id]).join(" and ");
    info.createDiv({ text: count ? `${parts.join(" and ")} from ${from} will be included.` : `No highlights yet. Supported: ${SUPPORTED}. The note gets an empty highlights section you can update later.` });
    info.createDiv({ cls: "cs-muted", text: tpl.from ? `Template: ${tpl.from}` : "Template: built-in (no template file set, or it wasn't found)" });

    this.buttonsEl = contentEl.createDiv("cs-litnote-buttons");
    this.refresh();
  }

  path() {
    const name = buildFileName(this.author, this.title);
    const dir = normalizePath(this.folder || "/");
    return { name, path: name ? normalizePath(`${dir === "/" ? "" : dir + "/"}${name}.md`) : "" };
  }

  refresh() {
    if (!this.previewEl) return;
    const { name, path } = this.path();
    this.previewEl.empty();
    this.previewEl.createSpan({ cls: "cs-muted", text: "File: " });
    this.previewEl.createEl("code", { text: path || "(needs a title)" });
    const existing = path ? this.app.vault.getAbstractFileByPath(path) : null;

    const b = this.buttonsEl;
    b.empty();
    if (existing instanceof TFile) {
      b.createDiv({ cls: "cs-litnote-warn", text: "A note with this name already exists." });
      const open = b.createEl("button", { text: "Open it" });
      open.onclick = async () => { this.close(); await openNote(this.plugin, existing); };
      const add = b.createEl("button", { cls: "mod-cta", text: "Add highlights to it" });
      add.onclick = async () => {
        this.close();
        await updateAndReport(this.plugin, this.book, existing);
        await openNote(this.plugin, existing);
      };
      return;
    }
    const cancel = b.createEl("button", { text: "Cancel" });
    cancel.onclick = () => this.close();
    const create = b.createEl("button", { cls: "mod-cta", text: "Create note" });
    create.disabled = !name;
    create.onclick = async () => {
      create.disabled = true;
      try {
        const { file, count } = await createNote(this.plugin, this.book, { title: this.title, fileName: name, folder: this.folder });
        this.close();
        new Notice(`Created ${file.basename}${count ? ` with ${count} highlight${count === 1 ? "" : "s"}` : ""}`);
        if (this.plugin.settings.openNoteAfterCreate) await openNote(this.plugin, file);
      } catch (e) {
        console.error("Calibre Shelf: could not create note", e);
        new Notice(`Could not create the note: ${e.message}`);
        create.disabled = false;
      }
    };
  }

  onClose() { this.contentEl.empty(); }
}

/** Open the book's note if it has one; otherwise offer to create it. */
async function literatureNote(plugin, book) {
  const existing = findNote(plugin, book);
  if (existing) await openNote(plugin, existing);
  else new LitNoteModal(plugin, book).open();
}

/** Refresh the note's highlights; offer to create the note if there isn't one. */
async function refreshHighlights(plugin, book) {
  const file = findNote(plugin, book);
  if (!file) { new LitNoteModal(plugin, book).open(); return; }
  await updateAndReport(plugin, book, file);
}

/** Update the note's highlights and say how it went, including why nothing changed (e.g. a missing end marker). */
async function updateAndReport(plugin, book, file) {
  try {
    const r = await updateHighlights(plugin, book, file);
    new Notice(`${r.count} highlight${r.count === 1 ? "" : "s"} ${r.added ? "added to" : "updated in"} ${file.basename}`);
  } catch (e) {
    console.error("Calibre Shelf: could not update highlights", e);
    new Notice(`Calibre Shelf: ${e instanceof Error ? e.message : String(e)}`, 15000);
  }
}

export {
  flipName, sortAuthor, buildFileName, sidecarPath, readAnnotations, renderHighlights, escapeInline, renderTemplate, tokenValues,
  DEFAULT_TEMPLATE, TOKEN_HELP, titleKey, findNote, buildNoteIndex, bookForNote, createNote, updateHighlights, literatureNote, refreshHighlights, LitNoteModal,
};
