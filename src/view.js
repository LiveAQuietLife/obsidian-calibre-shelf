// Calibre Shelf — view.js
import { ItemView, Notice, debounce, setIcon } from "obsidian";
import { VIEW_TYPE, ICON } from "./constants.js";
import { fold, parseQuery, FIELD_ALIASES, OR_FIELDS, matchQuery, matchToken, filterToken } from "./query.js";
import { allFilters } from "./filters.js";
import { syncWarning } from "./calibre.js";
import { stars, bookMenu, BookModal, HelpModal } from "./modals.js";

// Sorts titles and authors: case- and accent-insensitive, numbers in order ("Vol. 2" before "Vol. 10").
const COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

// ---------- main view ----------
class ShelfView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.pageSize = 120;
    this.shown = this.pageSize;
    // The search is saved with the settings once typing pauses, not on every keystroke.
    this.saveQuery = debounce(() => { void this.plugin.saveSettings(); }, 1500, true);
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Calibre Shelf"; }
  getIcon() { return ICON; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("calibre-shelf");
    const s = this.plugin.settings;

    // toolbar
    const bar = root.createDiv("cs-toolbar");
    const facetBtn = bar.createEl("button", { cls: "clickable-icon cs-icon-btn", attr: { "aria-label": "Show or hide the side panel" } });
    setIcon(facetBtn, "panel-left");
    facetBtn.onclick = async () => { s.showFacets = !s.showFacets; await this.plugin.saveSettings(); this.applyFacetVisibility(); };

    const searchWrap = bar.createDiv("cs-search search-input-container");
    this.searchEl = searchWrap.createEl("input", {
      type: "search",
      attr: { placeholder: 'Search… e.g. austen tag:classics year:1800-1850 -format:pdf', spellcheck: "false" },
    });
    this.searchEl.value = s.query || "";
    const clear = searchWrap.createDiv({ cls: "search-input-clear-button" });
    clear.onclick = () => { this.searchEl.value = ""; this.onQuery(); this.searchEl.focus(); };
    this.searchEl.addEventListener("input", debounce(() => this.onQuery(), 150, true));

    const help = bar.createEl("button", { cls: "clickable-icon cs-icon-btn", attr: { "aria-label": "Search help" } });
    setIcon(help, "help-circle");
    help.onclick = () => new HelpModal(this.app).open();

    this.sortEl = bar.createEl("select", { cls: "dropdown" });
    for (const [v, label] of [
      ["added-desc", "Recently added"], ["added-asc", "Oldest added"],
      ["title-asc", "Title A–Z"], ["title-desc", "Title Z–A"],
      ["author-asc", "Author A–Z"], ["author-desc", "Author Z–A"],
      ["year-desc", "Published (newest)"], ["year-asc", "Published (oldest)"],
      ["rating-desc", "Rating"],
    ]) this.sortEl.createEl("option", { value: v, text: label });
    this.sortEl.value = s.sort;
    this.sortEl.onchange = async () => { s.sort = this.sortEl.value; await this.plugin.saveSettings(); this.renderResults(); };

    this.layoutBtn = bar.createEl("button", { cls: "clickable-icon cs-icon-btn" });
    this.layoutBtn.onclick = async () => {
      s.layout = s.layout === "grid" ? "list" : "grid";
      await this.plugin.saveSettings();
      this.renderResults();
    };

    const reload = bar.createEl("button", { cls: "clickable-icon cs-icon-btn", attr: { "aria-label": "Reload library" } });
    setIcon(reload, "refresh-cw");
    reload.onclick = () => { void this.plugin.reload(true); };

    // filter dropdowns
    this.filterBarEl = root.createDiv("cs-filterbar");

    // body
    const body = root.createDiv("cs-body");
    this.facetsEl = body.createDiv("cs-facets");
    const main = body.createDiv("cs-main");
    this.openEl = main.createDiv("cs-open-strip");
    // The sync reminder, until dismissed (also in settings, Help and the "no library" screen).
    if (!s.syncWarningDismissed) syncWarning(main, () => { s.syncWarningDismissed = true; void this.plugin.saveSettings(); });
    this.statusEl = main.createDiv("cs-status");
    this.resultsEl = main.createDiv("cs-results");
    this.applyFacetVisibility();
    this.registerDomEvent(window, "resize", () => this.closeDropdown());
    this.registerDomEvent(main, "scroll", () => this.closeDropdown());

    if (!this.plugin.loaded) {
      this.statusEl.setText("Loading library…");
      await this.plugin.ensureLoaded(); // renders every shelf view when done
    } else this.render();
  }

  onClose() { this.closeDropdown(); this.saveQuery.run(); return Promise.resolve(); }

  applyFacetVisibility() {
    this.facetsEl.toggleClass("is-hidden", !this.plugin.settings.showFacets);
    this.renderFacets();
  }

  onQuery() {
    this.plugin.settings.query = this.searchEl.value;
    this.shown = this.pageSize;
    this.renderResults();
    this.renderFilterBar();
    this.renderFacets();
    if (this.dropdown) this.dropdown.redraw();
    this.saveQuery();
  }

  tokens() { return parseQuery(this.searchEl ? this.searchEl.value : ""); }

  setTokens(toks, extra) {
    const q = toks.map((t) => t.raw).concat(extra ? [extra] : []).join(" ");
    this.searchEl.value = q ? q + " " : "";
    this.onQuery();
  }

  /** Is value currently picked (exact, positive) for this field? */
  isActive(field, value) {
    const key = FIELD_ALIASES[field], v = fold(value);
    return this.tokens().some((t) => t.key === key && t.exact && !t.neg && t.value === v);
  }

  selected(field) {
    const key = FIELD_ALIASES[field];
    return this.tokens().filter((t) => t.key === key && !t.neg);
  }

  /** Add or remove an exact filter for one value. */
  toggleFilter(field, value) {
    const key = FIELD_ALIASES[field], v = fold(value);
    const toks = this.tokens();
    const i = toks.findIndex((t) => t.key === key && t.exact && !t.neg && t.value === v);
    if (i >= 0) { toks.splice(i, 1); this.setTokens(toks); }
    else this.setTokens(toks, filterToken(field, value));
  }

  /** Replace every filter on a field with a single value (or none). */
  setSingle(field, value) {
    const key = FIELD_ALIASES[field];
    this.setTokens(this.tokens().filter((t) => !(t.key === key && !t.neg)), value ? `${field}:${value}` : null);
  }

  /** Remove every pick for a filter (for Format, also "Needs converting"). */
  clearField(field) {
    const def = allFilters().find((d) => d.field === field);
    const keys = [FIELD_ALIASES[field], def && def.extra && FIELD_ALIASES[def.extra.field]].filter(Boolean);
    this.setTokens(this.tokens().filter((t) => !(keys.includes(t.key) && !t.neg)));
  }

  /** Turn a list filter's extra choice (e.g. "Needs converting") on or off. */
  toggleExtra(extra) {
    const key = FIELD_ALIASES[extra.field];
    const toks = this.tokens();
    const on = toks.some((t) => t.key === key && !t.neg);
    if (on) this.setTokens(toks.filter((t) => !(t.key === key && !t.neg)));
    else this.setTokens(toks, `${extra.field}:${extra.value}`);
  }

  clearAllFilters() { this.setTokens(this.tokens().filter((t) => !t.key)); }

  filterBooks(toks) {
    this.plugin.noteIndex(); // makes sure book.hasNote is current for note: filters
    return toks.length ? this.plugin.books.filter((b) => matchQuery(b, toks)) : this.plugin.books.slice();
  }

  /** Books used for counting a facet: for "any of" fields, ignore that field's own picks. */
  facetBase(key) {
    const toks = this.tokens();
    return this.filterBooks(OR_FIELDS.has(key) ? toks.filter((t) => !(t.key === key && !t.neg)) : toks);
  }

  filtered() {
    const books = this.filterBooks(this.tokens());
    const [key, dir] = this.plugin.settings.sort.split("-");
    const mul = dir === "desc" ? -1 : 1;
    const cmpStr = COLLATOR.compare; // one collator: localeCompare with options builds a new one per call (slow on big libraries)
    const getters = {
      added: (b) => (b.added ? b.added.getTime() : 0),
      year: (b) => (b.published ? b.published.getTime() : (dir === "desc" ? -Infinity : Infinity)),
      rating: (b) => b.rating,
    };
    books.sort((a, b) => {
      let r;
      if (key === "title") r = cmpStr(a.titleSort || a.title, b.titleSort || b.title);
      else if (key === "author") r = cmpStr(a.authorSort, b.authorSort) || cmpStr(a.title, b.title);
      else r = getters[key](a) - getters[key](b) || 0;
      return r * mul || cmpStr(a.title, b.title);
    });
    return books;
  }

  render() {
    if (!this.resultsEl) return;
    this.renderOpen();
    this.renderResults();
    this.renderFilterBar();
    this.renderFacets();
  }

  countValues(books, values) {
    const counts = new Map();
    for (const b of books) for (const v of values(b)) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  // ----- dropdown filter bar -----
  renderFilterBar() {
    const bar = this.filterBarEl;
    if (!bar) return;
    bar.empty();
    let any = false;
    for (const def of allFilters()) {
      const parts = this.selected(def.field).map((t) => (def.display ? def.display(t.value) : this.originalCase(def, t.value)));
      if (def.extra && this.selected(def.extra.field).length) parts.unshift(def.extra.short);
      if (parts.length) any = true;
      const btn = bar.createEl("button", { cls: "cs-filter-btn", attr: { "data-filter": def.field } });
      if (parts.length) btn.addClass("is-active");
      if (this.dropdown && this.dropdown.field === def.field) btn.addClass("is-open");
      let label = def.label;
      if (parts.length === 1) label += `: ${parts[0]}`;
      else if (parts.length > 1) label += ` (${parts.length})`;
      btn.createSpan({ cls: "cs-filter-label", text: label });
      setIcon(btn.createSpan({ cls: "cs-filter-chevron" }), "chevron-down");
      btn.onclick = () => this.openDropdown(def, btn);
    }
    if (any) {
      const clear = bar.createEl("button", { cls: "cs-filter-clear", text: "Clear filters" });
      clear.onclick = () => this.clearAllFilters();
    }
  }

  /** Show a picked value the way it's written in the library, not lower-cased. */
  originalCase(def, folded) {
    if (!def.values) return folded;
    for (const b of this.plugin.books) for (const v of def.values(b)) if (fold(v) === folded) return v;
    return folded;
  }

  closeDropdown() {
    if (!this.dropdown) return;
    this.dropdown.cleanup();
    this.dropdown = null;
    if (this.filterBarEl) this.filterBarEl.querySelectorAll(".is-open").forEach((e) => e.removeClass("is-open"));
  }

  openDropdown(def, btn) {
    const same = this.dropdown && this.dropdown.field === def.field;
    this.closeDropdown();
    if (same) return;
    btn.addClass("is-open");

    // The button's own document, so the dropdown also works in a popout window.
    const doc = btn.ownerDocument;
    const win = doc.defaultView || window;
    const pop = doc.body.createDiv("cs-popover");
    const r = btn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 4}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, win.innerWidth - 320))}px`;

    const onDown = (e) => {
      if (pop.contains(e.target)) return;
      const b = e.target.closest && e.target.closest(".cs-filter-btn");
      if (b && b.dataset.filter === def.field) return; // its own button toggles it shut
      this.closeDropdown();
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); this.closeDropdown(); } };
    doc.addEventListener("mousedown", onDown, true);
    doc.addEventListener("keydown", onKey, true);

    this.dropdown = {
      field: def.field, redraw: () => {},
      cleanup: () => {
        doc.removeEventListener("mousedown", onDown, true);
        doc.removeEventListener("keydown", onKey, true);
        pop.remove();
      },
    };
    this.dropdown.redraw = def.kind === "list" ? this.buildListDropdown(pop, def) : this.buildChoiceDropdown(pop, def);
  }

  buildListDropdown(pop, def) {
    const input = pop.createEl("input", { type: "search", cls: "cs-pop-search", attr: { placeholder: `Find ${def.plural.toLowerCase()}…` } });
    pop.createDiv({ cls: "cs-pop-hint", text: def.hint || (def.field === "tag" ? "Books must have every checked tag" : "Books matching any checked item") });
    const list = pop.createDiv("cs-pop-list");
    const foot = pop.createDiv("cs-pop-foot");
    const LIMIT = 300;
    const draw = () => {
      list.empty();
      foot.empty();
      const entries = this.countValues(this.facetBase(FIELD_ALIASES[def.field]), def.values);
      // keep picked values visible even if they now have 0 matches
      for (const t of this.selected(def.field)) {
        const name = this.originalCase(def, t.value);
        if (t.exact && !entries.some(([v]) => v === name)) entries.push([name, 0]);
      }
      const f = fold(input.value);
      const extraOn = def.extra && this.selected(def.extra.field).length > 0;
      if (def.extra && !f) {
        const base = this.facetBase(FIELD_ALIASES[def.field]);
        const probe = parseQuery(`${def.extra.field}:${def.extra.value}`)[0];
        const n = base.filter((b) => matchToken(b, probe)).length;
        const row = list.createDiv({ cls: "cs-pop-item cs-pop-extra" + (extraOn ? " is-active" : "") });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = extraOn;
        row.createSpan({ cls: "cs-facet-name", text: def.extra.label });
        row.createSpan({ cls: "cs-count", text: String(n) });
        row.onclick = (e) => { e.preventDefault(); this.toggleExtra(def.extra); };
      }
      const rows = entries
        .filter(([v]) => !f || fold(v).includes(f))
        .map(([v, n]) => [v, n, this.isActive(def.field, v)])
        .sort((a, b) => (b[2] - a[2]) || b[1] - a[1] || a[0].localeCompare(b[0]));
      for (const [v, n, on] of rows.slice(0, LIMIT)) {
        const row = list.createDiv({ cls: "cs-pop-item" + (on ? " is-active" : "") });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = on;
        row.createSpan({ cls: "cs-facet-name", text: v });
        row.createSpan({ cls: "cs-count", text: String(n) });
        row.onclick = (e) => { e.preventDefault(); this.toggleFilter(def.field, v); };
      }
      if (!rows.length) list.createDiv({ cls: "cs-muted cs-pop-empty", text: "Nothing matches" });
      else if (rows.length > LIMIT) list.createDiv({ cls: "cs-muted cs-pop-empty", text: "Type to find more…" });
      if (this.selected(def.field).length || extraOn) {
        const c = foot.createEl("a", { text: `Clear ${def.plural.toLowerCase()}` });
        c.onclick = () => this.clearField(def.field);
      }
    };
    input.addEventListener("input", draw);
    draw();
    window.setTimeout(() => input.focus(), 0);
    return draw;
  }

  buildChoiceDropdown(pop, def) {
    const list = pop.createDiv("cs-pop-list");
    const draw = () => {
      list.empty();
      // A single choice: count each option as if it were the one picked, so the others stay visible.
      const key = FIELD_ALIASES[def.field];
      const base = this.filterBooks(this.tokens().filter((t) => !(t.key === key && !t.neg)));
      const current = this.selected(def.field).map((t) => t.value)[0] || null;
      for (const opt of [{ label: def.anyLabel, value: null }, ...def.options(base)]) {
        const n = opt.value ? base.filter((b) => matchToken(b, parseQuery(`${def.field}:${opt.value}`)[0])).length : base.length;
        if (opt.value && !n && opt.value !== current) continue;
        const on = current === opt.value;
        const row = list.createDiv({ cls: "cs-pop-item" + (on ? " is-active" : "") });
        const rb = row.createEl("input", { type: "radio" });
        rb.checked = on;
        row.createSpan({ cls: "cs-facet-name", text: opt.label });
        row.createSpan({ cls: "cs-count", text: String(n) });
        row.onclick = (e) => { e.preventDefault(); this.setSingle(def.field, opt.value); };
      }
    };
    draw();
    return draw;
  }

  // ----- optional side panel -----
  renderFacets() {
    const el = this.facetsEl;
    if (!el) return;
    el.empty();
    if (!this.plugin.settings.showFacets) return;
    for (const def of allFilters().filter((d) => d.kind === "list")) {
      const entries = this.countValues(this.facetBase(FIELD_ALIASES[def.field]), def.values);
      const box = el.createDiv("cs-facet");
      const head = box.createDiv("cs-facet-head");
      head.createSpan({ text: def.plural });
      head.createSpan({ cls: "cs-count", text: String(entries.length) });
      const filter = box.createEl("input", { type: "search", cls: "cs-facet-filter", attr: { placeholder: `Filter ${def.plural.toLowerCase()}…` } });
      const list = box.createDiv("cs-facet-list");
      const draw = () => {
        list.empty();
        const f = fold(filter.value);
        const shown = entries.filter(([v]) => !f || fold(v).includes(f)).slice(0, f ? 500 : def.limit);
        for (const [v, n] of shown) {
          const row = list.createDiv("cs-facet-item");
          if (this.isActive(def.field, v)) row.addClass("is-active");
          row.createSpan({ cls: "cs-facet-name", text: v });
          row.createSpan({ cls: "cs-count", text: String(n) });
          row.onclick = () => this.toggleFilter(def.field, v);
        }
        if (!shown.length) list.createDiv({ cls: "cs-muted", text: "None" });
      };
      filter.addEventListener("input", draw);
      draw();
    }
  }

  /** No books to show: no library chosen yet, the folder is missing, or it holds no books. Offers the libraries found in the vault. */
  renderNoBooks(el) {
    const plugin = this.plugin;
    const folder = plugin.settings.libraryPath;
    const found = (plugin.foundLibraries || []).filter((f) => f !== folder);
    const box = el.createDiv({ cls: "cs-empty cs-no-library" });
    const exists = folder && this.app.vault.getAbstractFileByPath(folder);

    if (exists) box.createEl("p", { text: `No Calibre books found in "${folder}".` });
    else if (folder) box.createEl("p", { text: `The library folder "${folder}" isn't in this vault. If it is still syncing, the shelf fills in when it arrives.` });
    else if (found.length) box.createEl("p", { text: "This vault has more than one Calibre library. Which one should the shelf show?" });
    else {
      box.createEl("p", { text: "No Calibre library found in this vault." });
      box.createEl("p", { cls: "cs-muted", text: "Calibre Shelf shows a Calibre library kept inside your vault. To move yours there: in Calibre, click the library button (\"Switch/create library\"), choose \"Move current library to new location\", and pick a folder inside your vault. Calibre still does all the editing; the shelf only reads the library." });
      syncWarning(box);
    }

    if (found.length) {
      if (folder) box.createEl("p", { text: "Calibre libraries in this vault:" });
      const list = box.createDiv({ cls: "cs-library-choices" });
      for (const f of found) {
        const btn = list.createEl("button", { text: f });
        btn.onclick = () => { void plugin.useLibrary(f); };
      }
    }

    const more = box.createDiv({ cls: "cs-library-actions" });
    const again = more.createEl("button", { text: "Look again" });
    again.onclick = () => { void plugin.reload(true); };
    more.createSpan({ cls: "cs-muted", text: "Or set the library folder in Settings → Calibre Shelf." });
  }

  renderResults() {
    const s = this.plugin.settings;
    setIcon(this.layoutBtn, s.layout === "grid" ? "list" : "layout-grid");
    this.layoutBtn.setAttr("aria-label", s.layout === "grid" ? "List view" : "Grid view");

    const books = this.filtered();
    const total = this.plugin.books.length;
    this.statusEl.empty();
    const n = (k) => `${k} book${k === 1 ? "" : "s"}`;
    this.statusEl.setText(books.length === total ? n(total) : `${books.length} of ${n(total)}`);
    if (this.searchEl.value.trim()) {
      const reset = this.statusEl.createEl("a", { cls: "cs-reset", text: "Clear search" });
      reset.onclick = () => { this.searchEl.value = ""; this.onQuery(); };
      const copy = this.statusEl.createEl("a", { cls: "cs-reset", text: "Copy list" });
      copy.setAttr("aria-label", "Copy these books as a list: title, authors, formats");
      copy.onclick = async () => {
        const lines = this.filtered().map((b) => `- ${b.title} — ${b.authors.join(", ")} (${[...new Set(b.formats)].join(", ")})`);
        await navigator.clipboard.writeText(lines.join("\n") + "\n");
        new Notice(`Copied ${lines.length} book${lines.length === 1 ? "" : "s"}`);
      };
    }

    const el = this.resultsEl;
    el.empty();
    el.className = `cs-results cs-${s.layout}`;
    if (!total) { this.renderNoBooks(el); return; }
    if (!books.length) { el.createDiv({ cls: "cs-empty", text: "No books match." }); return; }

    for (const b of books.slice(0, this.shown)) (s.layout === "grid" ? this.card(el, b) : this.row(el, b));

    if (books.length > this.shown) {
      const more = el.createEl("button", { cls: "cs-more", text: `Show more (${books.length - this.shown} remaining)` });
      more.onclick = () => { this.shown += this.pageSize * 2; this.renderResults(); };
    }
    this.markOpen();
  }

  // ----- books open in tabs -----
  /** The "Open in tabs" strip above the results, plus a mark on each open book's cover. */
  renderOpen() {
    if (!this.openEl) return;
    this.openMap = this.plugin.openBooks();
    const el = this.openEl;
    el.empty();
    el.toggleClass("is-hidden", !this.openMap.size);
    if (this.openMap.size) {
      el.createSpan({ cls: "cs-open-label", text: "Open in tabs" });
      for (const { book, tabs } of this.openMap.values()) {
        const chip = el.createDiv("cs-open-chip");
        const src = this.plugin.coverSrc(book);
        if (src) chip.createEl("img", { attr: { src, alt: "" } });
        chip.createSpan({ cls: "cs-open-title", text: book.title });
        const kinds = [tabs.some((t) => !t.isNote) && "book", tabs.some((t) => t.isNote) && "note"].filter(Boolean).join(" + ");
        chip.setAttr("title", `${book.title}\nOpen: ${kinds}\n\nClick for details · Ctrl/Cmd-click to go to the tab · Right-click for more`);
        chip.onclick = (e) => {
          if (e.ctrlKey || e.metaKey) void this.plugin.goToTab(tabs[0].leaf);
          else new BookModal(this.plugin, book, this).open();
        };
        chip.oncontextmenu = (e) => { e.preventDefault(); bookMenu(this.plugin, book).showAtMouseEvent(e); };
      }
    }
    this.markOpen();
  }

  markOpen() {
    if (!this.resultsEl || !this.openMap) return;
    for (const el of this.resultsEl.querySelectorAll("[data-book-id]")) {
      el.toggleClass("is-open", this.openMap.has(el.dataset.bookId));
    }
  }

  coverEl(parent, b) {
    const box = parent.createDiv("cs-cover");
    const src = this.plugin.coverSrc(b);
    if (src) box.createEl("img", { attr: { src, loading: "lazy", alt: "" } });
    else { box.addClass("cs-nocover"); box.createSpan({ text: b.title }); }
    return box;
  }

  bindBook(el, b) {
    el.onclick = (e) => {
      if (e.ctrlKey || e.metaKey) void this.plugin.openFile(this.plugin.bestFile(b));
      else new BookModal(this.plugin, b, this).open();
    };
    el.oncontextmenu = (e) => { e.preventDefault(); bookMenu(this.plugin, b).showAtMouseEvent(e); };
    el.setAttr("title", `${b.title}\n${b.authors.join(", ")}\n\nClick for details · Ctrl/Cmd-click to open · Right-click for more`);
  }

  noteBadge(parent, b) {
    const badge = parent.createDiv({ cls: "cs-note-badge", attr: { "aria-label": "Has a literature note" } });
    setIcon(badge, "file-pen-line");
    if (b.hasNote) parent.parentElement.addClass("has-note");
  }

  /** Update the note marks on the covers already drawn. */
  markNotes() {
    if (!this.resultsEl) return;
    for (const el of this.resultsEl.querySelectorAll("[data-book-id]")) {
      const b = this.plugin.byId.get(el.dataset.bookId);
      el.toggleClass("has-note", !!(b && b.hasNote));
    }
  }

  /** Called by the plugin when a literature note is created, deleted or renamed. */
  onNotesChanged() {
    if (this.tokens().some((t) => t.key === "note")) { this.renderResults(); this.renderFilterBar(); }
    else this.markNotes();
    if (this.dropdown) this.dropdown.redraw();
  }

  openBadge(parent) {
    const badge = parent.createDiv({ cls: "cs-open-badge", attr: { "aria-label": "Open in a tab" } });
    setIcon(badge, "book-open-check");
  }

  card(parent, b) {
    const c = parent.createDiv({ cls: "cs-card", attr: { "data-book-id": b.id } });
    const cover = this.coverEl(c, b);
    this.openBadge(cover);
    this.noteBadge(cover, b);
    const info = c.createDiv("cs-card-info");
    info.createDiv({ cls: "cs-title", text: b.title });
    info.createDiv({ cls: "cs-author", text: b.authors.join(", ") });
    const badges = info.createDiv("cs-badges");
    for (const f of new Set(b.formats)) badges.createSpan({ cls: "cs-badge", text: f });
    this.bindBook(c, b);
  }

  row(parent, b) {
    const r = parent.createDiv({ cls: "cs-row", attr: { "data-book-id": b.id } });
    const cover = this.coverEl(r, b);
    this.openBadge(cover);
    this.noteBadge(cover, b);
    const info = r.createDiv("cs-row-info");
    info.createDiv({ cls: "cs-title", text: b.title });
    const sub = [b.authors.join(", "), b.year, b.publisher].filter(Boolean).join(" · ");
    info.createDiv({ cls: "cs-author", text: sub });
    if (b.tags.length) {
      const tags = info.createDiv("cs-tags");
      for (const t of b.tags.slice(0, 6)) {
        const chip = tags.createSpan({ cls: "cs-tag", text: t });
        chip.onclick = (e) => { e.stopPropagation(); this.toggleFilter("tag", t); };
      }
    }
    const right = r.createDiv("cs-row-right");
    if (b.rating) right.createDiv({ cls: "cs-stars", text: stars(b.rating) });
    const badges = right.createDiv("cs-badges");
    for (const f of new Set(b.formats)) badges.createSpan({ cls: "cs-badge", text: f });
    this.bindBook(r, b);
  }
}

export { ShelfView };
