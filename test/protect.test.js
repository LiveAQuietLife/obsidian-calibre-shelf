// Tests for src/protect.js: deleting a note keeps its book. Run: node test/protect.test.js
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";

class TFile { constructor(path) { this.path = path; this.name = path.split("/").pop(); this.extension = this.name.split(".").pop(); } }
const notices = [];
class Notice {
  constructor(m) { this.message = m; this.hidden = false; notices.push(this); }
  hide() { this.hidden = true; }
}
stubModules({ obsidian: { TFile, Notice } });
const P = await import("../src/protect.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

const BOOK = "calibre/A/Book (1)/Book.epub";
const BOOK_PDF = "calibre/A/Book (1)/Book.pdf";
const PIC = "attachments/pic.png";

// An app whose FileManager.promptForDeletion works like Obsidian 1.16's: it reads the setting synchronously first,
// asks "Delete file?" (awaited), trashes the note, works out the unlinked attachments from resolvedLinks, then
// trashes them ("always") or shows the "Delete file attachments?" dialog ("ask") whose answer is `dialogAnswer`.
function makeApp({ links, setting = "ask", confirm = true, dialogAnswer = "delete" }) {
  const files = new Map();
  const file = (p) => { if (!files.has(p)) files.set(p, new TFile(p)); return files.get(p); };
  Object.values(links).forEach((l) => Object.keys(l).forEach(file));
  Object.keys(links).forEach(file);
  const vault = {
    config: { deleteUnlinkedAttachments: setting },
    getConfig(k) { return this.config[k] === undefined ? "ask" : this.config[k]; },
    getFileByPath: (p) => files.get(p) || null,
  };
  const metadataCache = { resolvedLinks: links };
  // Methods on the prototype, as on Obsidian's FileManager (the plugin wraps them on the instance).
  const fm = Object.assign(Object.create({
    async trashFile(f) { this.trashed.push(f.path); delete links[f.path]; return true; },
    async promptForDeletion(f) {
      const mode = vault.getConfig("deleteUnlinkedAttachments");
      if (!(await Promise.resolve(confirm))) return false;
      const own = { ...(links[f.path] || {}) };
      if (!(await this.trashFile(f))) return false;
      for (const from of Object.keys(links)) for (const p of Object.keys(links[from])) delete own[p];
      const att = Object.keys(own).filter((p) => !p.endsWith(".md")).map((p) => files.get(p));
      if (mode === "never" || !att.length) return true;
      if (mode === "always") { for (const a of att) await this.trashFile(a); return true; }
      this.dialogs.push(att.map((a) => a.path));
      if (dialogAnswer === "delete") for (const a of att) await this.trashFile(a);
      return true;
    },
  }), { trashed: [], dialogs: [] });
  return { vault, metadataCache, fileManager: fm, file };
}

const setup = (opts, books = {}) => {
  const app = makeApp(opts);
  const unloaders = [];
  const plugin = { app, register: (fn) => unloaders.push(fn) };
  P.protectLibraryFiles(plugin, (p) => p.startsWith("calibre/"), books);
  notices.length = 0;
  return { app, fm: app.fileManager, unload: () => unloaders.forEach((fn) => fn()) };
};
const noteLinks = (...targets) => ({ "notes/Book.md": Object.fromEntries(targets.map((t) => [t, 1])) });

(async () => {
  await test("Ask: a note linking only its book is deleted with no attachments dialog; book kept, setting back", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK), setting: "ask" });
    assert.strictEqual(await fm.promptForDeletion(app.file("notes/Book.md")), true);
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md"]);
    assert.deepStrictEqual(fm.dialogs, [], "no dialog");
    assert.strictEqual(app.vault.config.deleteUnlinkedAttachments, "ask", "setting restored");
    assert.ok(notices[0].message.includes("Book.epub"));
  });

  await test("Setting not in the vault's config (Obsidian's default) stays unset afterwards", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK), setting: undefined });
    delete app.vault.config.deleteUnlinkedAttachments;
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.ok(!("deleteUnlinkedAttachments" in app.vault.config));
    assert.deepStrictEqual(fm.dialogs, []);
  });

  await test("Always: book kept, nothing trashed but the note", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK, BOOK_PDF), setting: "always" });
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md"]);
    assert.ok(notices[0].message.includes("2 book files"));
  });

  await test("Book plus a real attachment: dialog still shows; Delete trashes the picture and keeps the book", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK, PIC), setting: "ask" });
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.deepStrictEqual(fm.dialogs, [[BOOK, PIC]]);
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md", PIC]);
    assert.ok(notices[0].message.includes("Book.epub"));
  });

  await test("Cancelling Delete file? changes nothing and shows no notice", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK), confirm: false });
    assert.strictEqual(await fm.promptForDeletion(app.file("notes/Book.md")), false);
    assert.deepStrictEqual(fm.trashed, []);
    assert.strictEqual(notices.length, 0);
    assert.strictEqual(app.vault.config.deleteUnlinkedAttachments, "ask");
  });

  await test("A book another note also links isn't an attachment: no notice", async () => {
    const links = { ...noteLinks(BOOK), "notes/Other.md": { [BOOK]: 1 } };
    const { app, fm } = setup({ links });
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md"]);
    assert.strictEqual(notices.length, 0);
  });

  await test("Never: Obsidian's own behaviour, no notice", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK), setting: "never" });
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md"]);
    assert.strictEqual(notices.length, 0);
  });

  await test("Notice gets a Show in Calibre button for one book (even two of its files), not for several books", async () => {
    const shown = [];
    const book = { id: "63" };
    const books = { bookFor: (f) => (f.path.startsWith("calibre/A/") ? book : { id: "7" }), show: (b) => shown.push(b.id) };
    const el = () => ({ buttons: [], createEl(tag, o) { const b = { ...o, on: {}, addEventListener(t, fn) { this.on[t] = fn; } }; this.buttons.push(b); return b; } });
    Object.defineProperty(Notice.prototype, "messageEl", { configurable: true, get() { return this._el || (this._el = el()); } });
    let { app, fm } = setup({ links: noteLinks(BOOK, BOOK_PDF) }, books);
    await fm.promptForDeletion(app.file("notes/Book.md"));
    const btn = notices[0].messageEl.buttons[0];
    assert.strictEqual(btn.text, "Show in Calibre");
    btn.on.click({ stopPropagation() {} });
    assert.deepStrictEqual(shown, ["63"]);
    assert.ok(notices[0].hidden);
    ({ app, fm } = setup({ links: noteLinks(BOOK, "calibre/B/Other (7)/Other.epub") }, books));
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.strictEqual(notices[0].messageEl.buttons.length, 0);
    delete Notice.prototype.messageEl;
  });

  await test("deleting a book file itself, or trashing outside a note's deletion, is left alone", async () => {
    const { app, fm } = setup({ links: noteLinks(BOOK) });
    await fm.promptForDeletion(app.file(BOOK));
    await fm.trashFile(app.file("calibre/A/Book (1)/cover.jpg"));
    assert.deepStrictEqual(fm.trashed, [BOOK, "calibre/A/Book (1)/cover.jpg"]);
  });

  await test("unload restores Obsidian's methods", async () => {
    const { app, fm, unload } = setup({ links: noteLinks(BOOK), setting: "always" });
    assert.ok(Object.prototype.hasOwnProperty.call(fm, "trashFile"));
    unload();
    assert.ok(!Object.prototype.hasOwnProperty.call(fm, "trashFile") && !Object.prototype.hasOwnProperty.call(fm, "promptForDeletion"));
    await fm.promptForDeletion(app.file("notes/Book.md"));
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md", BOOK]);
  });

  await test("wrapMethod: undo after someone else wraps leaves their wrapper and makes ours pass through", () => {
    const obj = { f: (x) => x + 1 };
    const undo = P.wrapMethod(obj, "f", (orig) => (x) => orig(x) * 10);
    assert.strictEqual(obj.f(1), 20);
    const ours = obj.f;
    obj.f = (x) => ours(x) + 100; // another plugin wraps on top
    undo();
    assert.strictEqual(obj.f(1), 102);
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
