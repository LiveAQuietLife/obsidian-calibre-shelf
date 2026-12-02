// Calibre Shelf — calibre.js
// Links into the Calibre desktop app, using its calibre:// link type:
//   calibre://show-book/<library-id>/<book-id>
// The library id is the library folder's name with spaces turned into underscores
// ("Calibre Library" → "Calibre_Library"; Calibre's library_id_from_path). Names with
// other characters than letters, digits and _ are sent as "_hex_-<hex>" (UTF-8 bytes).
import { Notice } from "obsidian";
import { shell } from "electron";

function encodeLibraryId(folderName) {
  const name = folderName.replace(/ /g, "_");
  if (/^[A-Za-z0-9_]+$/.test(name)) return name;
  const hex = Array.from(new TextEncoder().encode(name)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `_hex_-${hex}`;
}

/** The library id used in links: the library folder's name (Calibre names libraries after their folders), or "_" for whichever library Calibre has open. */
function libraryId(plugin) {
  if (plugin.settings.useOpenLibrary) return "_";
  const name = plugin.settings.libraryPath.split("/").filter(Boolean).pop() || "calibre";
  return encodeLibraryId(name);
}

function calibreUrl(plugin, book) {
  return `calibre://show-book/${libraryId(plugin)}/${encodeURIComponent(book.id)}`;
}

function openInCalibre(plugin, book) {
  if (!/^\d+$/.test(String(book.id))) {
    new Notice("This book has no Calibre ID in its metadata.opf, so Calibre can't be asked to show it.");
    return;
  }
  const url = calibreUrl(plugin, book);
  const failed = (e) => {
    console.warn("Calibre Shelf: could not open", url, e);
    new Notice("Couldn't open Calibre. Is it installed on this computer?");
  };
  try {
    shell.openExternal(url).catch(failed);
  } catch (e) { failed(e); }
}

// ---------- the sync reminder ----------
// Calibre's FAQ: don't run a file-syncing tool and Calibre at the same time; Google Drive loses data.
const CALIBRE_SYNC_FAQ = "https://manual.calibre-ebook.com/faq.html#i-am-getting-errors-with-my-calibre-library-on-a-networked-drive-nas";
const SYNC_WARNING = "Syncing your vault also syncs your Calibre library. Calibre advises against running a sync tool while Calibre is open, as the library can be corrupted, and says Google Drive loses data. Pause syncing while Calibre is open, edit in Calibre on one computer only, and keep backups.";

/** The sync reminder with a link to Calibre's advice. `onDismiss` adds a "Got it" button. */
function syncWarning(parent, onDismiss) {
  const box = parent.createDiv({ cls: "cs-sync-warning" });
  const p = box.createEl("p");
  p.appendText(SYNC_WARNING + " ");
  p.createEl("a", { text: "Calibre's advice", href: CALIBRE_SYNC_FAQ });
  if (onDismiss) {
    const ok = box.createEl("button", { text: "Got it" });
    ok.onclick = () => { box.remove(); onDismiss(); };
  }
  return box;
}

export { libraryId, calibreUrl, openInCalibre, syncWarning, SYNC_WARNING, CALIBRE_SYNC_FAQ };
