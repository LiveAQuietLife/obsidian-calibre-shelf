// Calibre Shelf — constants.js

const VIEW_TYPE = "calibre-shelf-view";
const ICON = "gallery-horizontal-end";
const BOOK_EXTS = ["pdf", "epub", "azw3", "azw", "mobi", "htmlz", "txt", "docx", "rtf", "djvu", "cbz", "fb2", "kfx"];
const IN_OBSIDIAN = ["pdf", "epub"]; // PDF native; EPUB via Finally A Reader

const DEFAULTS = {
  libraryPath: "", // blank until chosen: the first run finds the Calibre library in the vault
  sort: "added-desc",
  layout: "grid",
  showFacets: false,
  query: "",
  // Show in Calibre: blank = use the library folder's name; "_" = whichever library Calibre has open
  calibreLibraryId: "",
  // Literature notes. Blank templatePath = the built-in template (DEFAULT_TEMPLATE in notes.js).
  notesFolder: "Literature notes",
  templatePath: "",
  openNoteAfterCreate: true,
  syncWarningDismissed: false, // the sync reminder banner in the shelf
};

export { VIEW_TYPE, ICON, BOOK_EXTS, IN_OBSIDIAN, DEFAULTS };
