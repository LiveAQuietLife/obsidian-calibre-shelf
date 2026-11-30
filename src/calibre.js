// Calibre Shelf — calibre.js
// Links into the Calibre desktop app, using its calibre:// link type:
//   calibre://show-book/<library-id>/<book-id>
// The library id is the library folder's name ("calibre" here). Calibre writes
// names with characters other than letters, digits, - and _ as "_hex_-<hex>".
import { Notice, Platform } from "obsidian";
import { shell } from "electron";

function encodeLibraryId(name) {
  if (/^[A-Za-z0-9_-]+$/.test(name)) return name;
  const hex = Array.from(new TextEncoder().encode(name)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `_hex_-${hex}`;
}

/** The library id Calibre uses in links: the setting, else the library folder's name. */
function libraryId(plugin) {
  const s = (plugin.settings.calibreLibraryId || "").trim();
  if (s) return s === "_" ? "_" : encodeLibraryId(s);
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
  if (Platform.isDesktopApp) {
    try {
      void shell.openExternal(url);
      return;
    } catch { /* fall through */ }
  }
  window.open(url);
}

export { libraryId, calibreUrl, openInCalibre };
