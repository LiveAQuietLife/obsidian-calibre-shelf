// Tests for src/protect.js: deleting a note keeps its book. Run: node test/protect.test.js
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";

class TFile { constructor(path) { this.path = path; this.name = path.split("/").pop(); this.extension = this.name.split(".").pop(); } }
const notices = [];
stubModules({ obsidian: { TFile, Notice: class { constructor(m) { notices.push(m); } } } });
const P = await import("../src/protect.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

// A file manager that works like Obsidian's: promptForDeletion trashes the file, then its unlinked attachments.
class FakeFileManager {
  constructor(attachments) { this.attachments = attachments; this.trashed = []; }
  async trashFile(f) { this.trashed.push(f.path); return true; }
  async promptForDeletion(f) {
    if (!(await this.trashFile(f))) return false;
    for (const a of this.attachments[f.path] || []) await this.trashFile(a);
    return true;
  }
}

const setup = () => {
  const fm = new FakeFileManager({
    "notes/Book.md": [new TFile("calibre/A/Book (1)/Book.epub"), new TFile("attachments/pic.png")],
  });
  const unloaders = [];
  const plugin = { app: { fileManager: fm }, register: (fn) => unloaders.push(fn) };
  P.protectLibraryFiles(plugin, (p) => p.startsWith("calibre/"));
  return { fm, unload: () => unloaders.forEach((fn) => fn()) };
};

(async () => {
  await test("deleting a note keeps the book in the library, other attachments go", async () => {
    notices.length = 0;
    const { fm } = setup();
    assert.strictEqual(await fm.promptForDeletion(new TFile("notes/Book.md")), true);
    assert.deepStrictEqual(fm.trashed, ["notes/Book.md", "attachments/pic.png"]);
    assert.ok(notices[0].includes("Book.epub"));
  });

  await test("deleting a book file itself, or trashing outside a note's deletion, is left alone", async () => {
    const { fm } = setup();
    await fm.promptForDeletion(new TFile("calibre/A/Book (1)/Book.epub"));
    await fm.trashFile(new TFile("calibre/A/Book (1)/cover.jpg"));
    assert.deepStrictEqual(fm.trashed, ["calibre/A/Book (1)/Book.epub", "calibre/A/Book (1)/cover.jpg"]);
  });

  await test("unload restores Obsidian's methods", async () => {
    const { fm, unload } = setup();
    assert.ok(Object.prototype.hasOwnProperty.call(fm, "trashFile"));
    unload();
    assert.ok(!Object.prototype.hasOwnProperty.call(fm, "trashFile") && !Object.prototype.hasOwnProperty.call(fm, "promptForDeletion"));
    await fm.promptForDeletion(new TFile("notes/Book.md"));
    assert.strictEqual(fm.trashed.length, 3);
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

  console.log(`\n${passed} passed`);
})();
