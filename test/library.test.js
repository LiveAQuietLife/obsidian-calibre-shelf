// Tests for src/library.js that don't need Obsidian. Run: node test/library.test.js
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";
import { testLibrary } from "./local-library.js";

const stub = { TFile: class {} };
stubModules({ obsidian: stub });
const L = await import("../src/library.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

(async () => {
  await test("column list: only custom fields, lowercase labels", () => {
    const json = JSON.stringify({ field_metadata: {
      title: { label: "title", is_custom: false },
      "#pages": { label: "pages", is_custom: true },
      "#Category": { label: "Category", is_custom: true },
      "#nolabel": { is_custom: true },
    } });
    assert.deepStrictEqual([...L.parseColumnList(json)].sort(), ["category", "nolabel", "pages"]);
  });

  await test("column list: no custom columns → empty set (not null)", () => {
    const s = L.parseColumnList(JSON.stringify({ field_metadata: { title: { label: "title" } } }));
    assert.ok(s instanceof Set && s.size === 0);
  });

  await test("column list: bad or missing data → null (fall back to .opf)", () => {
    assert.strictEqual(L.parseColumnList("not json"), null);
    assert.strictEqual(L.parseColumnList("{}"), null);
    assert.strictEqual(L.parseColumnList("null"), null);
  });

  await test("calibreColumns: missing file → null; present file → labels", async () => {
    const files = { "calibre/metadata_db_prefs_backup.json": JSON.stringify({ field_metadata: { "#pages": { label: "pages", is_custom: true } } }) };
    const app = { vault: { getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path] } };
    assert.deepStrictEqual([...await L.calibreColumns(app, "calibre")], ["pages"]);
    assert.strictEqual(await L.calibreColumns(app, "elsewhere"), null);
  });

  await test("affectsLibrary: book files, covers, opf, prefs, folders reload; side files don't", () => {
    const a = (p, folder) => L.affectsLibrary(p, "calibre", folder);
    assert.ok(a("calibre/A/B (1)/Book - A.epub"));
    assert.ok(a("calibre/A/B (1)/Book - A.PDF"));
    assert.ok(a("calibre/A/B (1)/cover.jpg"));
    assert.ok(a("calibre/A/B (1)/metadata.opf"));
    assert.ok(a("calibre/metadata_db_prefs_backup.json"));
    assert.ok(a("calibre/A/B (1)", true));
    assert.ok(!a("calibre/A/B (1)/Book - A.epub.annotations.json"), "FAR EPUB sidecar");
    assert.ok(!a("calibre/A/B (1)/Book - A.annotations.json"), "FAR PDF sidecar");
    assert.ok(!a("calibre/A/B (1)/notes.md"));
    assert.ok(!a("calibrex/A/B.epub"), "outside the library");
    assert.ok(!a("sources/Book.pdf"));
  });

  // The real file, when the vault is on this machine (Vince's library: only Pages after deleting Commentary and Secular).
  const real = testLibrary ? path.join(testLibrary, L.PREFS_FILE) : "";
  if (real && fs.existsSync(real)) {
    await test("real library: deleted columns are gone from the list", () => {
      const s = L.parseColumnList(fs.readFileSync(real, "utf8"));
      assert.ok(s && s.has("pages"), "pages present");
      assert.ok(!s.has("commentary") && !s.has("secular"), "deleted columns absent");
    });
  }

  await test("finding libraries: folders with metadata.db or the prefs backup, once each, sorted", () => {
    const paths = [
      "Books/Calibre/metadata.db", "Books/Calibre/metadata_db_prefs_backup.json", "Books/Calibre/Austen/Emma (3)/metadata.opf",
      "calibre/metadata_db_prefs_backup.json", // synced without the .db
      "notes/metadata.db.md", "metadata.db", // not a marker / top level doesn't count
    ];
    assert.deepStrictEqual(L.libraryFolders(paths), ["Books/Calibre", "calibre"]);
    assert.deepStrictEqual(L.libraryFolders([]), []);
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
