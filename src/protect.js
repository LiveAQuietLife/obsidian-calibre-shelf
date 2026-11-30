// Calibre Shelf — protect.js
// Obsidian's "Delete attachments when deleting files" (Settings → Files and links) treats any
// non-note file linked only from the deleted note as its attachment. A literature note links its book (the
// {{bookLink}} line, PDF page links), so deleting the note would offer to delete the book from the Calibre
// library, or delete it without asking when that setting is "Always". Calibre would then list a book whose
// file is gone. While Obsidian deletes a note, this keeps files inside the library: books are deleted in Calibre.
//
// How: FileManager.promptForDeletion (public) deletes the note and then its unlinked attachments through
// FileManager.trashFile (public). Both are wrapped on the app's FileManager while the plugin is loaded;
// during a note's deletion, trashFile skips files inside the library. Unwrapped on unload.
import { Notice, TFile } from "obsidian";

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

/** Keep library files when Obsidian deletes a note's attachments. `inLibrary(path)` says whether a path is in the library. */
function protectLibraryFiles(plugin, inLibrary) {
  const fm = plugin.app.fileManager;
  let deleting = null; // the note being deleted
  let kept = [];

  const undoPrompt = wrapMethod(fm, "promptForDeletion", (original) => async function (file) {
    if (deleting || !(file instanceof TFile) || file.extension !== "md" || inLibrary(file.path)) {
      return original.call(this, file);
    }
    deleting = file;
    kept = [];
    try {
      return await original.call(this, file);
    } finally {
      deleting = null;
      if (kept.length) {
        new Notice(`Calibre Shelf kept ${kept.length === 1 ? `"${kept[0].name}"` : `${kept.length} book files`} in your Calibre library. To delete a book, delete it in Calibre.`, 8000);
      }
    }
  });
  const undoTrash = wrapMethod(fm, "trashFile", (original) => function (file) {
    if (deleting && file !== deleting && file && inLibrary(file.path)) {
      kept.push(file);
      return Promise.resolve(true); // as if done, so Obsidian carries on with the rest
    }
    return original.call(this, file);
  });
  plugin.register(() => { undoTrash(); undoPrompt(); });
}

export { protectLibraryFiles, wrapMethod };
