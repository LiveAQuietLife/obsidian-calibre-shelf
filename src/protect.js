// Calibre Shelf — protect.js
// Obsidian's "Delete attachments when deleting files" (Settings → Files and links) treats any
// non-note file linked only from the deleted note as its attachment. A literature note links its book (the
// {{bookLink}} line, PDF page links), so deleting the note would offer to delete the book from the Calibre
// library, or delete it without asking when that setting is "Always". Calibre would then list a book whose
// file is gone. While Obsidian deletes a note, this keeps files inside the library: books are deleted in Calibre.
//
// How: FileManager.promptForDeletion (public) deletes the note and then its unlinked attachments through
// FileManager.trashFile (public). Both are wrapped on the app's FileManager while the plugin is loaded:
// 1. If every file Obsidian would offer as an attachment is in the library, the attachment step is skipped for
//    that one deletion, so the "Delete file attachments?" dialog never opens. Obsidian reads the setting
//    synchronously when promptForDeletion starts; it's set to "never" in memory (never saved) for that moment
//    and put back straight away. If a later Obsidian reads it elsewhere, the dialog simply shows again and 2 applies.
// 2. During a note's deletion, trashFile skips files inside the library (a note with a book and other attachments,
//    where the dialog still opens).
// Either way a notice says the book was kept, with a Show in Calibre button. Unwrapped on unload.
import { Notice, TFile } from "obsidian";

const SETTING = "deleteUnlinkedAttachments";

/**
 * Replace obj[name] with wrap(original). Returns an undo function. If something else has wrapped the method
 * since, undo leaves its wrapper in place and makes ours pass straight through to the original.
 */
function wrapMethod(obj, name, wrap) {
  const hadOwn = Object.prototype.hasOwnProperty.call(obj, name);
  const original = obj[name];
  let active = true;
  const wrapped = wrap(original);
  const wrapper = function (...args) {
    return (active ? wrapped : original).apply(this, args);
  };
  obj[name] = wrapper;
  return () => {
    active = false;
    if (obj[name] !== wrapper) return; // someone wrapped us; stay in the chain as a pass-through
    if (hadOwn) obj[name] = original;
    else delete obj[name];
  };
}

/**
 * The files Obsidian would offer as a note's attachments: non-note files the note links to that no other
 * note links to. Errs on the side of listing more (anything not .md), which only means the dialog isn't skipped.
 */
function attachmentCandidates(app, note) {
  const resolved = (app.metadataCache && app.metadataCache.resolvedLinks) || {};
  const own = resolved[note.path];
  if (!own) return [];
  const targets = new Set(Object.keys(own).filter((p) => !p.toLowerCase().endsWith(".md")));
  for (const [from, links] of Object.entries(resolved)) {
    if (from === note.path) continue;
    for (const p of Object.keys(links)) targets.delete(p);
  }
  return [...targets].map((p) => app.vault.getFileByPath(p)).filter(Boolean);
}

/** Run fn with a vault setting changed in memory only (never saved), put back before fn's first await returns. */
function withConfig(vault, key, value, fn) {
  const config = vault && vault.config;
  if (!config || typeof config !== "object") return fn();
  const hadOwn = Object.prototype.hasOwnProperty.call(config, key);
  const before = config[key];
  config[key] = value;
  try {
    return fn();
  } finally {
    if (hadOwn) config[key] = before;
    else delete config[key];
  }
}

/**
 * Keep library files when Obsidian deletes a note's attachments. `inLibrary(path)` says whether a path is in the
 * library. Optional `books.bookFor(file)` returns the file's book (with a Calibre id) or null, and
 * `books.show(book)` shows it in Calibre: the notice gets a Show in Calibre button when the kept files are one book.
 */
function protectLibraryFiles(plugin, inLibrary, books = {}) {
  const { app } = plugin;
  const fm = app.fileManager;
  let deleting = null; // the note being deleted
  let kept = [];

  const undoPrompt = wrapMethod(fm, "promptForDeletion", (original) => async function (file) {
    if (deleting || !(file instanceof TFile) || file.extension !== "md" || inLibrary(file.path)) {
      return original.call(this, file);
    }
    deleting = file;
    kept = [];
    const setting = app.vault.getConfig ? app.vault.getConfig(SETTING) : undefined;
    const candidates = setting === "never" ? [] : attachmentCandidates(app, file);
    const onlyBooks = candidates.length > 0 && candidates.every((f) => inLibrary(f.path));
    let done = false;
    try {
      done = await (onlyBooks
        ? withConfig(app.vault, SETTING, "never", () => original.call(this, file))
        : original.call(this, file));
      if (done && onlyBooks) kept = candidates;
      return done;
    } finally {
      deleting = null;
      if (done && kept.length) keptNotice(kept, books);
    }
  });
  const undoTrash = wrapMethod(fm, "trashFile", (original) => function (file) {
    if (deleting && file !== deleting && file && inLibrary(file.path)) {
      if (!kept.includes(file)) kept.push(file);
      return Promise.resolve(true); // as if done, so Obsidian carries on with the rest
    }
    return original.call(this, file);
  });
  plugin.register(() => { undoTrash(); undoPrompt(); });
}

/** "Calibre Shelf kept … in your Calibre library", with a Show in Calibre button when it's one book. */
function keptNotice(kept, { bookFor, show } = {}) {
  const what = kept.length === 1 ? `"${kept[0].name}"` : `${kept.length} book files`;
  const notice = new Notice(`Calibre Shelf kept ${what} in your Calibre library. To delete a book, delete it in Calibre.`, 10000);
  if (!bookFor || !show) return;
  const found = kept.map((f) => bookFor(f));
  const ids = new Set(found.map((b) => b && String(b.id)));
  if (ids.size !== 1 || !found[0] || !/^\d+$/.test(String(found[0].id))) return;
  if (!notice.messageEl || typeof notice.messageEl.createEl !== "function") return;
  const btn = notice.messageEl.createEl("button", { text: "Show in Calibre", cls: "cs-notice-button" });
  btn.addEventListener("click", (e) => { e.stopPropagation(); show(found[0]); notice.hide(); });
}

export { protectLibraryFiles, wrapMethod, attachmentCandidates };
