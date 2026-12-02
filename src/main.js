// Calibre Shelf — main.js
import { Plugin, TFile, TFolder, Notice, debounce, normalizePath } from "obsidian";
import { shell } from "electron";
import { VIEW_TYPE, ICON, IN_OBSIDIAN, DEFAULTS } from "./constants.js";
import { parseOpf, calibreColumns, affectsLibrary, findLibraries, LIBRARY_MARKERS, PREFS_FILE } from "./library.js";
import { registerCustomFields } from "./query.js";
import { setCustomFilters } from "./filters.js";
import { loadToc } from "./epub.js";
import { ShelfView } from "./view.js";
import { BookSuggest, BookModal } from "./modals.js";
import { literatureNote, refreshHighlights, bookForNote, buildNoteIndex, titleKey, renderHighlights } from "./notes.js";
import { readAnnotations } from "./highlights.js";
import { openInCalibre } from "./calibre.js";
import { ShelfSettings } from "./settings.js";
import { protectLibraryFiles } from "./protect.js";

// ---------- plugin ----------
class CalibreShelfPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    // Before 0.6.4 Show in Calibre had a "Calibre library name" text setting; only "_" (the open library) is kept.
    if ("calibreLibraryId" in this.settings) {
      const old = this.settings.calibreLibraryId;
      if (typeof old === "string" && old.trim() === "_") this.settings.useOpenLibrary = true;
      delete this.settings.calibreLibraryId;
      await this.saveSettings();
    }
    this.books = [];
    this.byId = new Map();
    this.byPath = new Map();
    this.byTitle = new Map();
    this.columns = [];
    this.loaded = false;

    this.registerView(VIEW_TYPE, (leaf) => new ShelfView(leaf, this));
    this.addRibbonIcon(ICON, "Open Calibre Shelf", () => this.activateView());
    this.addCommand({ id: "open-shelf", name: "Open library", callback: () => this.activateView() });
    this.addCommand({
      id: "quick-find",
      name: "Find a book…",
      callback: async () => { await this.ensureLoaded(); new BookSuggest(this).open(); },
    });
    this.addCommand({ id: "reload", name: "Reload library", callback: () => this.reload(true) });

    // These work while reading a book from the library, or from the book's literature note.
    const forActiveBook = (id, name, run) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const book = this.bookForActive();
        if (!book) return false;
        if (!checking) {
          Promise.resolve(run(book)).catch((e) => {
            console.error(`Calibre Shelf: ${name} failed`, e);
            new Notice(`Calibre Shelf: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
        return true;
      },
    });
    forActiveBook("literature-note", "Open or create literature note for this book", (b) => literatureNote(this, b));
    forActiveBook("update-highlights", "Update highlights in literature note", (b) => refreshHighlights(this, b));
    forActiveBook("show-in-calibre", "Show this book in Calibre", (b) => openInCalibre(this, b));
    forActiveBook("book-details", "Show this book's details", (b) => new BookModal(this, b, null).open());

    this.addSettingTab(new ShelfSettings(this.app, this));
    // Deleting a literature note mustn't delete its book (Obsidian's "Delete attachments when deleting files").
    protectLibraryFiles(this, (path) => this.inLibrary(path), {
      bookFor: (file) => this.bookForPath(file.path),
      show: (book) => openInCalibre(this, book),
    });
    // Handy for checking things from the developer console
    this.parseOpf = parseOpf;
    this.epubToc = (file) => loadToc(this.app, file);
    // The highlights section a book's note would get, without writing anything: await plugin.previewHighlights("206")
    this.previewHighlights = async (id) => renderHighlights(await readAnnotations(this.app, this.byId.get(String(id))));
    this.app.workspace.onLayoutReady(() => this.ensureLoaded());

    const changed = debounce(() => this.reload(false), 1500, true);
    const inLib = (f) => f && this.inLibrary(f.path);
    // Only files that change the shelf reload it (not reader side files such as .annotations.json).
    const affects = (path, f) => affectsLibrary(path, this.settings.libraryPath, f instanceof TFolder);
    this.app.workspace.onLayoutReady(() => {
      // A library added to the vault while none is loaded (its metadata.db or prefs file appears) is picked up too.
      const newLibrary = (f) => !this.books.length && LIBRARY_MARKERS.includes(f.name);
      // Settings follow folders and files renamed or moved in Obsidian (first, so the reload below sees the new path).
      this.registerEvent(this.app.vault.on("rename", (f, old) => { void this.followRename(f.path, old).then((lib) => lib && changed()); }));
      this.registerEvent(this.app.vault.on("create", (f) => this.loaded && (affects(f.path, f) || newLibrary(f)) && changed()));
      this.registerEvent(this.app.vault.on("delete", (f) => this.loaded && affects(f.path, f) && changed()));
      // metadata.opf: a book's details changed. The prefs file: Calibre's column list changed.
      const watched = (f) => f.name === "metadata.opf" || f.path === `${this.settings.libraryPath}/${PREFS_FILE}`;
      this.registerEvent(this.app.vault.on("modify", (f) => inLib(f) && watched(f) && this.loaded && changed()));
      this.registerEvent(this.app.vault.on("rename", (f, old) => this.loaded && (affects(f.path, f) || affects(old, f)) && changed()));
      // Keep the "open in a tab" marks current.
      const tabsChanged = debounce(() => this.refreshOpenMarks(), 300, true);
      this.registerEvent(this.app.workspace.on("layout-change", tabsChanged));
      this.registerEvent(this.app.workspace.on("file-open", tabsChanged));
      this.registerEvent(this.app.metadataCache.on("changed", (f) => f.extension === "md" && tabsChanged()));
      // Keep the "has a literature note" marks current.
      const notesChanged = debounce(() => this.notesChanged(), 500, true);
      const isNote = (f) => f && f.path && f.path.endsWith(".md");
      this.registerEvent(this.app.metadataCache.on("changed", (f) => isNote(f) && notesChanged()));
      this.registerEvent(this.app.vault.on("delete", (f) => isNote(f) && notesChanged()));
      this.registerEvent(this.app.vault.on("rename", (f, old) => (isNote(f) || old.endsWith(".md")) && notesChanged()));
    });
  }

  async saveSettings() { await this.saveData(this.settings); }

  /** Is this vault path inside the library folder? */
  inLibrary(path) {
    const lib = this.settings.libraryPath;
    return !!(lib && path && path.startsWith(lib + "/"));
  }

  /**
   * A file or folder was renamed or moved from `old` to `path`: update the library folder, notes folder and
   * template file settings that pointed at it (or inside it). Returns true when the library folder moved.
   */
  async followRename(path, old) {
    const s = this.settings;
    let changed = false, library = false;
    for (const key of ["libraryPath", "notesFolder", "templatePath"]) {
      if (!s[key]) continue;
      const cur = normalizePath(s[key]);
      const next = cur === old ? path : cur.startsWith(old + "/") ? path + cur.slice(old.length) : null;
      if (next === null || next === s[key]) continue;
      s[key] = next;
      changed = true;
      if (key === "libraryPath") library = true;
    }
    if (changed) await this.saveSettings();
    return library;
  }

  /** Calibre custom columns in use (with at least one value) become search fields and dropdowns. */
  registerColumns(books) {
    const cols = new Map();
    for (const bk of books) {
      for (const [label, c] of Object.entries(bk.custom || {})) {
        if (!c.values.length) continue;
        if (!cols.has(label)) cols.set(label, { label, name: c.name, datatype: c.datatype, multiple: c.multiple });
      }
    }
    const list = [...cols.values()].sort((x, y) => x.name.localeCompare(y.name));
    const fields = registerCustomFields(list);
    this.columns = list.map((c) => Object.assign(c, { field: fields[c.label] }));
    setCustomFilters(this.columns);
  }

  /** Which books have literature notes (Map of book id → note), worked out once and kept until notes change. */
  noteIndex() {
    if (!this._noteIndex) {
      this._noteIndex = buildNoteIndex(this);
      for (const b of this.books) b.hasNote = this._noteIndex.has(String(b.id));
    }
    return this._noteIndex;
  }

  notesChanged() {
    if (!this.loaded) return;
    const before = this._noteIndex;
    this._noteIndex = null;
    const after = this.noteIndex();
    const same = before && before.size === after.size && [...after].every(([id, f]) => before.get(id) === f);
    if (same) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ShelfView) leaf.view.onNotesChanged();
    }
  }

  /** Load the library once; callers arriving while it loads wait for the same load. */
  async ensureLoaded() {
    if (this.loaded) return;
    if (!this.loading) this.loading = this.reload(false).finally(() => { this.loading = null; });
    await this.loading;
  }

  /** The library book for the active file: a book file itself, or a note with calibre-id in its frontmatter. */
  bookForActive() {
    const file = this.app.workspace.getActiveFile();
    return file ? this.bookForPath(file.path) : null;
  }

  /** The library book a vault file belongs to: one of its book files, or a note with calibre-id in its frontmatter. */
  bookForPath(path) {
    if (!path || !this.loaded) return null;
    if (this.inLibrary(path)) return this.byPath.get(path) || null;
    if (path.endsWith(".md")) return bookForNote(this, path);
    return null;
  }

  /** Books open in tabs, as the book itself or its literature note: Map of book id → { book, tabs: [{ leaf, path, isNote }] }. */
  openBooks() {
    const open = new Map();
    this.app.workspace.iterateAllLeaves((leaf) => {
      // Tabs Obsidian hasn't loaded yet still say which file they hold.
      const state = leaf.getViewState();
      const path = (leaf.view && leaf.view.file && leaf.view.file.path) || (state && state.state && state.state.file);
      const book = this.bookForPath(path);
      if (!book) return;
      if (!open.has(book.id)) open.set(book.id, { book, tabs: [] });
      open.get(book.id).tabs.push({ leaf, path, isNote: path.endsWith(".md") });
    });
    return open;
  }

  /** Bring a tab to the front. */
  async goToTab(leaf) {
    await leaf.loadIfDeferred();
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  refreshOpenMarks() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ShelfView) leaf.view.renderOpen();
    }
  }

  /** Switch the shelf to the library in `folder` (from the first-run choice or settings) and load it. */
  async useLibrary(folder) {
    this.settings.libraryPath = folder;
    await this.saveSettings();
    await this.reload(true);
  }

  async reload(announce) {
    // First run (no library folder set yet): use the vault's Calibre library if there's exactly one.
    // A folder that is set but missing is never replaced on its own; it may just not have synced yet.
    this.foundLibraries = findLibraries(this.app);
    if (!this.settings.libraryPath && this.foundLibraries.length === 1) {
      this.settings.libraryPath = this.foundLibraries[0];
      await this.saveSettings();
      new Notice(`Calibre Shelf: using the Calibre library in "${this.settings.libraryPath}". You can change it in settings.`);
    }
    const root = this.settings.libraryPath ? this.app.vault.getAbstractFileByPath(this.settings.libraryPath) : null;
    if (!(root instanceof TFolder)) {
      this.books = [];
      this.byId = new Map();
      this.byPath = new Map();
      this.byTitle = new Map();
      this.loaded = true;
      this.refreshViews();
      if (announce) {
        new Notice(this.settings.libraryPath ? `Calibre Shelf: folder "${this.settings.libraryPath}" not found.`
          : "Calibre Shelf: no Calibre library found in this vault.");
      }
      return;
    }
    const opfs = [];
    const walk = (folder) => {
      for (const c of folder.children) {
        if (c instanceof TFolder) walk(c);
        else if (c instanceof TFile && c.name === "metadata.opf") opfs.push(c);
      }
    };
    walk(root);
    // Calibre's own column list decides which custom columns exist (null → trust the .opf files).
    const columns = await calibreColumns(this.app, this.settings.libraryPath);
    this.calibreColumnLabels = columns;
    const books = [];
    await Promise.all(opfs.map(async (f) => {
      try {
        const b = parseOpf(await this.app.vault.cachedRead(f), f, columns);
        if (b) books.push(b);
      } catch (e) { console.warn("Calibre Shelf: could not read", f.path, e); }
    }));
    this.books = books;
    this.byId = new Map(books.map((b) => [String(b.id), b]));
    this.byPath = new Map();
    for (const b of books) for (const f of b.files) this.byPath.set(f.path, b);
    this.byTitle = new Map();
    for (const b of books) {
      const k = titleKey(b.title);
      if (!this.byTitle.has(k)) this.byTitle.set(k, []);
      this.byTitle.get(k).push(b);
    }
    this.registerColumns(books);
    this.loaded = true;
    this._noteIndex = null;
    this.noteIndex();
    this.refreshViews();
    if (announce) new Notice(`Calibre Shelf: ${books.length} books loaded.`);
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ShelfView) leaf.view.render();
    }
  }

  async activateView() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (existing) { await this.app.workspace.revealLeaf(existing); return; }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Pick the best format to open: one Obsidian can display, else the first file. */
  bestFile(book) {
    for (const ext of IN_OBSIDIAN) {
      const f = book.files.find((x) => x.extension.toLowerCase() === ext);
      if (f && (ext !== "epub" || this.canOpenInObsidian(f))) return f;
    }
    return book.files[0] || null;
  }

  canOpenInObsidian(file) {
    const ext = file.extension.toLowerCase();
    return ext === "pdf" || !!(this.app.viewRegistry && this.app.viewRegistry.getTypeByExtension &&
      this.app.viewRegistry.getTypeByExtension(ext));
  }

  async openFile(file, newTab = true) {
    if (!file) { new Notice("This book has no files."); return; }
    if (this.canOpenInObsidian(file)) {
      await this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(file);
    } else {
      this.openExternally(file);
    }
  }

  /**
   * Open a book in the computer's default app through Electron's shell.openPath, which reports failures
   * (Obsidian's undocumented openWithDefaultApp fails silently). On Windows, a format with no app gets
   * Windows' "Pick an app" box: openPath waits for it, and a cancel also returns "". Elsewhere it returns an error.
   */
  openExternally(file) {
    const ext = file.extension.toLowerCase();
    const failed = (why) => {
      console.warn("Calibre Shelf: could not open", file.path, why);
      new Notice(`No app on this computer opens .${ext} files. Convert the book to EPUB in Calibre, or choose an app for .${ext} files in your system settings.`, 10000);
    };
    let path;
    try { path = this.app.vault.adapter.getFullPath(file.path); } catch (e) { failed(e); return; }
    shell.openPath(path).then((err) => { if (err) failed(err); }, failed);
  }

  showInFolder(path) {
    if (typeof this.app.showInFolder === "function") this.app.showInFolder(path);
    else new Notice("Not available on this device.");
  }

  coverSrc(book) {
    const file = book.cover && this.app.vault.getFileByPath(book.cover);
    return file ? this.app.vault.getResourcePath(file) : null;
  }
};

export default CalibreShelfPlugin;
