// Calibre Shelf — modals.js
import { Modal, FuzzySuggestModal, Notice, Menu, sanitizeHTMLToDom } from "obsidian";
import { VIEW_TYPE } from "./constants.js";
import { filterToken } from "./query.js";
import { openInCalibre, SYNC_WARNING, CALIBRE_SYNC_FAQ } from "./calibre.js";
import { findNote, literatureNote, refreshHighlights } from "./notes.js";

function stars(r) {
  const full = Math.round(r);
  return "★".repeat(full) + "☆".repeat(Math.max(0, 5 - full));
}

function bookMenu(plugin, b) {
  const menu = new Menu();
  for (const f of b.files) {
    const inside = plugin.canOpenInObsidian(f);
    menu.addItem((i) => i.setTitle(`Open ${f.extension.toUpperCase()}${inside ? "" : " (default app)"}`)
      .setIcon(inside ? "book-open" : "external-link").onClick(() => { void plugin.openFile(f); }));
  }
  menu.addSeparator();
  const note = findNote(plugin, b);
  menu.addItem((i) => i.setTitle(note ? "Open literature note" : "Create literature note…").setIcon("file-pen-line")
    .onClick(() => { void literatureNote(plugin, b); }));
  if (note) {
    menu.addItem((i) => i.setTitle("Update highlights in note").setIcon("highlighter")
      .onClick(() => { void refreshHighlights(plugin, b); }));
  }
  menu.addItem((i) => i.setTitle("Show in Calibre").setIcon("square-arrow-out-up-right").onClick(() => openInCalibre(plugin, b)));
  menu.addSeparator();
  const best = plugin.bestFile(b);
  if (best) {
    menu.addItem((i) => i.setTitle("Copy link to book").setIcon("link").onClick(async () => {
      await navigator.clipboard.writeText(`[[${best.path}|${b.title}]]`);
      new Notice("Link copied");
    }));
  }
  menu.addItem((i) => i.setTitle("Copy citation").setIcon("quote").onClick(async () => {
    await navigator.clipboard.writeText(citation(b));
    new Notice("Citation copied");
  }));
  menu.addItem((i) => i.setTitle("Show in system explorer").setIcon("folder-open")
    .onClick(() => plugin.showInFolder(best ? best.path : b.folder)));
  return menu;
}

function citation(b) {
  const a = b.authors;
  let who = "";
  if (a.length) {
    const lastFirst = (n) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p.pop()}, ${p.join(" ")}` : n; };
    who = a.length === 1 ? lastFirst(a[0]) : a.length === 2 ? `${lastFirst(a[0])}, and ${a[1]}` : `${lastFirst(a[0])}, et al`;
    who += ". ";
  }
  const tail = [b.publisher, b.year].filter(Boolean).join(", ");
  return `${who}*${b.title}*.${tail ? " " + tail + "." : ""}`;
}

// ---------- detail modal ----------
class BookModal extends Modal {
  constructor(plugin, book, view) { super(plugin.app); this.plugin = plugin; this.book = book; this.view = view; }
  onOpen() {
    const b = this.book;
    const { contentEl, modalEl } = this;
    modalEl.addClass("calibre-shelf-modal");
    const wrap = contentEl.createDiv("cs-detail");
    const left = wrap.createDiv("cs-detail-left");
    const src = this.plugin.coverSrc(b);
    if (src) left.createEl("img", { cls: "cs-detail-cover", attr: { src, alt: "" } });

    const actions = left.createDiv("cs-actions");
    const open = this.plugin.openBooks().get(b.id);
    for (const tab of open ? open.tabs : []) {
      const go = actions.createEl("button", { cls: "cs-go-tab", text: tab.isNote ? "Go to open note" : `Go to open ${tab.path.split(".").pop().toUpperCase()}` });
      go.onclick = () => { this.close(); void this.plugin.goToTab(tab.leaf); };
    }
    for (const f of b.files) {
      const inside = this.plugin.canOpenInObsidian(f);
      const btn = actions.createEl("button", { cls: inside ? "mod-cta" : "", text: `Open ${f.extension.toUpperCase()}` });
      if (!inside) btn.setAttr("aria-label", "Opens in your default app");
      btn.onclick = () => { this.close(); void this.plugin.openFile(f); };
    }
    const note = findNote(this.plugin, b);
    const noteBtn = actions.createEl("button", { text: note ? "Open literature note" : "Create literature note" });
    if (note) noteBtn.setAttr("aria-label", note.path);
    noteBtn.onclick = () => { this.close(); void literatureNote(this.plugin, b); };
    const cal = actions.createEl("button", { text: "Show in Calibre" });
    cal.onclick = () => { this.close(); openInCalibre(this.plugin, b); };
    const more = actions.createEl("button", { text: "More…" });
    more.onclick = (e) => bookMenu(this.plugin, b).showAtMouseEvent(e);

    const right = wrap.createDiv("cs-detail-right");
    right.createEl("h2", { text: b.title });
    if (b.authors.length) {
      const by = right.createDiv("cs-detail-authors");
      b.authors.forEach((a, i) => {
        if (i) by.appendText(", ");
        const link = by.createEl("a", { text: a });
        link.onclick = () => { void this.filterAndClose("author", a); };
      });
    }
    if (b.series) right.createDiv({ cls: "cs-muted", text: `${b.series}${b.seriesIndex ? " #" + b.seriesIndex : ""}` });

    const facts = right.createDiv("cs-facts");
    const fact = (k, v) => { if (!v) return; facts.createDiv({ cls: "cs-k", text: k }); facts.createDiv({ cls: "cs-v", text: String(v) }); };
    fact("Published", b.published ? b.published.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "");
    fact("Publisher", b.publisher);
    fact("Rating", b.rating ? stars(b.rating) : "");
    fact("Pages", b.pages);
    fact("Language", b.language);
    fact("ISBN", b.isbn);
    fact("Added", b.added ? b.added.toLocaleDateString() : "");
    fact("Formats", [...new Set(b.formats)].join(", "));
    for (const col of this.plugin.columns || []) {
      if (col.label === "pages" || col.datatype === "comments") continue;
      const c = b.custom[col.label];
      if (c && c.values.length) fact(col.name, c.values.join(", "));
    }

    if (b.tags.length) {
      const tags = right.createDiv("cs-tags");
      for (const t of b.tags) {
        const chip = tags.createSpan({ cls: "cs-tag", text: t });
        chip.onclick = () => { void this.filterAndClose("tag", t); };
      }
    }

    if (b.description) {
      const d = right.createDiv("cs-description");
      d.appendChild(sanitizeHTMLToDom(b.description));
    }
  }
  async filterAndClose(field, value) {
    this.close();
    if (!this.view || !this.view.searchEl) {
      await this.plugin.activateView();
      const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
      this.view = leaf && leaf.view;
    }
    if (this.view && this.view.searchEl) {
      this.view.searchEl.value = `${filterToken(field, value)} `;
      this.view.onQuery();
    }
  }
  onClose() { this.contentEl.empty(); }
}

// ---------- quick switcher ----------
class BookSuggest extends FuzzySuggestModal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder("Find a book by title or author…");
    this.setInstructions([
      { command: "↵", purpose: "show details" },
      { command: "ctrl ↵", purpose: "open book" },
    ]);
    // Ctrl/Cmd+Enter picks the highlighted book too; onChooseItem sees the key and opens the book.
    this.scope.register(["Mod"], "Enter", (e) => {
      this.selectActiveSuggestion(e);
      return false;
    });
  }
  getItems() { return this.plugin.books; }
  getItemText(b) { return `${b.title} — ${b.authors.join(", ")}`; }
  renderSuggestion(match, el) {
    super.renderSuggestion(match, el);
    el.addClass("cs-suggest");
    const b = match.item;
    el.createDiv({ cls: "cs-muted", text: [b.year, [...new Set(b.formats)].join(" ")].filter(Boolean).join(" · ") });
  }
  onChooseItem(b, evt) {
    if (evt && (evt.ctrlKey || evt.metaKey)) { void this.plugin.openFile(this.plugin.bestFile(b)); return; }
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    new BookModal(this.plugin, b, leaf && leaf.view).open();
  }
}

// ---------- help ----------
class HelpModal extends Modal {
  onOpen() {
    const c = this.contentEl;
    c.addClass("cs-help");
    c.createEl("h3", { text: "Searching your Calibre library" });
    c.createEl("p", { text: "Plain words search title, author, tags, publisher, series, ISBN and description. Every word must match." });
    const rows = [
      ["darwin species", "words anywhere"],
      ['"natural selection"', "exact phrase"],
      ["author:austen  (a:, by:)", "author contains"],
      ["title:history  (t:)", "title contains"],
      ['tag:"science fiction"', "tag contains"],
      ["publisher:penguin", "publisher contains"],
      ["format:pdf  (fmt:)", "has a format"],
      ["year:2015   year:2010-2020   year:-1950", "published year or range"],
      ["rating:4", "rated at least 4 stars"],
      ["desc:victorian", "description contains"],
      ["note:yes   note:no", "has a literature note, or not yet"],
      ["convert:yes", "needs converting (no EPUB or PDF)"],
      ["-format:azw3", "put - in front to exclude"],
    ];
    const t = c.createEl("table");
    for (const [q, d] of rows) { const tr = t.createEl("tr"); tr.createEl("td").createEl("code", { text: q }); tr.createEl("td", { text: d }); }
    c.createEl("p", { text: "The filter buttons under the search box add these for you. Picks from a list match exactly (written as tag:=…). Several formats, authors or publishers mean \"any of these\"; several tags mean \"all of these\". The side-panel button on the left shows the same lists as a column." });
    c.createEl("p", { text: "Click a book for details, Ctrl/Cmd-click to open it, right-click for more options. The command \"Calibre Shelf: Find a book…\" works from anywhere." });
    c.createEl("p", { text: "Literature notes: \"Create literature note\" in a book's details makes a note from your template, with your highlights. While reading a book (or in its note), the command \"Calibre Shelf: Update highlights in literature note\" refreshes them. Updating replaces only the highlights section, between two hidden %% calibre-shelf:highlights %% markers (visible in Source mode); write your own notes outside it and they're never touched." });
    const sync = c.createEl("p", { text: "Syncing: " });
    sync.appendText(SYNC_WARNING + " ");
    sync.createEl("a", { text: "Calibre's advice", href: CALIBRE_SYNC_FAQ });
    c.createEl("p", { text: "Deleting a literature note: Obsidian may offer to delete the book too (Settings → Files and links → \"Delete attachments when deleting files\"), because the note links to it. Calibre Shelf keeps files in your Calibre library either way. To delete a book, delete it in Calibre." });
    c.createEl("p", { text: "Highlights: Calibre Shelf currently supports highlights from Finally A Reader (recommended) and Calibre's own viewer. Other readers work for reading and for creating notes; their highlights just aren't brought in. Obsidian's built-in PDF viewer has no highlighter. Highlights kept as links in your own notes (the way PDF++ works) aren't collected; keep them in the literature note outside the highlights section." });
  }
  onClose() { this.contentEl.empty(); }
}

export { stars, bookMenu, citation, BookModal, BookSuggest, HelpModal };
