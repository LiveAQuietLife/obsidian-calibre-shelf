// Tests for src/highlights.js (and how notes.js renders mixed sources). Run: node test/highlights.test.js
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";
import { testLibrary } from "./local-library.js";

const stub = {
  Modal: class {}, Setting: class {}, Notice: class {}, TFile: class {}, Platform: {},
  normalizePath: (p) => p, moment: () => ({ format: () => "" }),
};
stubModules({ obsidian: stub });
const H = await import("../src/highlights.js");
const N = await import("../src/notes.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

// A calibre:annotation <meta> the way Calibre writes it (JSON, XML-escaped, in content="…").
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const meta = (entry) => `<meta name="calibre:annotation" content="${esc(JSON.stringify(entry))}"/>`;
const hl = (uuid, text, spine, cfi, extra = {}) => ({ type: "highlight", uuid, highlighted_text: text, spine_index: spine, start_cfi: cfi,
  toc_family_titles: ["Part I", `Chapter ${spine}`], timestamp: "2026-08-01T00:00:00.000Z", ...extra });
const opf = (...entries) => `<?xml version="1.0"?><package><metadata>\n<meta name="calibre:timestamp" content="x"/>\n${entries.map(meta).join("\n")}\n</metadata></package>`;
const appWith = (files) => ({ vault: { getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path] } });

(async () => {
  await test("Calibre viewer: one copy per uuid, newest wins, removed and bookmarks dropped", () => {
    const xml = opf(
      { format: "EPUB", user_type: "web", user: "Veronica", annotation: hl("A", "Text  A & \"quoted\" <b>", 6, "/2/4/12/1:0") },
      { format: "EPUB", user_type: "local", user: "viewer", annotation: hl("A", "Text  A & \"quoted\" <b>", 6, "/2/4/12/1:0") },
      { format: "EPUB", user_type: "web", user: "*", annotation: hl("A", "Text  A & \"quoted\" <b>", 6, "/2/4/12/1:0") },
      { format: "EPUB", user_type: "local", user: "viewer", annotation: hl("B", "Deleted later", 3, "/2/2") },
      { format: "EPUB", user_type: "local", user: "viewer", annotation: { type: "highlight", uuid: "B", removed: true, timestamp: "2026-09-01T00:00:00.000Z" } },
      { format: "EPUB", user_type: "local", user: "viewer", annotation: { type: "bookmark", title: "Mark", pos: "epubcfi(/2)", pos_type: "epubcfi" } },
      { format: "EPUB", user_type: "local", user: "viewer", annotation: hl("C", "Earlier section", 2, "/2/8/1:5", { notes: "My thought" }) },
    );
    const sets = H.calibreAnnotations(xml);
    assert.strictEqual(sets.length, 1);
    assert.strictEqual(sets[0].format, "epub");
    const items = sets[0].items;
    assert.deepStrictEqual(items.map((i) => i.text).sort(), ["Earlier section", 'Text A & "quoted" <b>']);
    const c = items.find((i) => i.text === "Earlier section");
    assert.strictEqual(c.note, "My thought");
    assert.strictEqual(c.chapter, "Chapter 2", "deepest table-of-contents title");
    assert.strictEqual(c.source, "calibre");
  });

  await test("Calibre viewer: a deletion older than the highlight doesn't hide it", () => {
    const xml = opf(
      { format: "EPUB", annotation: { type: "highlight", uuid: "X", removed: true, timestamp: "2026-01-01T00:00:00.000Z" } },
      { format: "EPUB", annotation: hl("X", "Re-made", 1, "/2", { timestamp: "2026-02-01T00:00:00.000Z" }) },
    );
    assert.deepStrictEqual(H.calibreAnnotations(xml)[0].items.map((i) => i.text), ["Re-made"]);
  });

  await test("FAR + Calibre in one EPUB: one list in reading order, each labelled", async () => {
    const book = { folder: "calibre/Y/Book (1)", files: [{ path: "calibre/Y/Book (1)/Book.epub", extension: "epub" }] };
    const files = {
      "calibre/Y/Book (1)/Book.epub.annotations.json": JSON.stringify({ highlights: [
        { text: "far in section 6", epub: { start: [6, 100] } },
        { text: "far in section 2", epub: { start: [2, 50] } },
      ] }),
      "calibre/Y/Book (1)/metadata.opf": opf(
        { format: "EPUB", annotation: hl("1", "calibre in section 4", 4, "/2/4/1:0", { toc_family_titles: ["Four"] }) },
        { format: "EPUB", annotation: hl("2", "calibre in section 6", 6, "/2/4/1:0", { toc_family_titles: ["Six"] }) },
      ),
    };
    const sets = await H.readAnnotations(appWith(files), book);
    assert.strictEqual(sets.length, 1);
    assert.deepStrictEqual(sets[0].items.map((i) => i.text), ["far in section 2", "calibre in section 4", "far in section 6", "calibre in section 6"]);
    assert.deepStrictEqual(H.sourcesUsed(sets), ["far", "calibre"]);
    const md = N.renderHighlights(sets);
    assert.ok(md.includes('- "far in section 2" *(Finally A Reader)*'), md);
    assert.ok(md.includes('- "calibre in section 4" *(Calibre viewer)*'), md);
  });

  await test("one source only: no labels; Calibre AZW3 highlights go with the AZW3 file", async () => {
    const book = { folder: "calibre/K/B (154)", files: [
      { path: "calibre/K/B (154)/B.azw3", extension: "azw3" }, { path: "calibre/K/B (154)/B.epub", extension: "epub" }] };
    const files = { "calibre/K/B (154)/metadata.opf": opf({ format: "AZW3", annotation: hl("Q", "In the Kindle file", 6, "/2/4/2/22/1:287") }) };
    const sets = await H.readAnnotations(appWith(files), book);
    assert.strictEqual(sets.length, 1);
    assert.strictEqual(sets[0].file.extension, "azw3");
    const md = N.renderHighlights(sets);
    assert.ok(md.includes('- "In the Kindle file"\n') || md.includes('- "In the Kindle file"\n<!--') || /- "In the Kindle file"$/m.test(md), md);
    assert.ok(!md.includes("*(Calibre viewer)*"), "no label when there's only one source");
    assert.ok(md.includes("### Chapter 6"));
  });

  await test("no highlights anywhere: placeholder names the supported readers", async () => {
    const book = { folder: "calibre/Z/C (9)", files: [{ path: "calibre/Z/C (9)/C.pdf", extension: "pdf" }] };
    const sets = await H.readAnnotations(appWith({ "calibre/Z/C (9)/metadata.opf": opf() }), book);
    assert.strictEqual(H.countAnnotations(sets), 0);
    const md = N.renderHighlights(sets);
    assert.ok(md.includes("**Finally A Reader** and **Calibre's viewer**"), md);
  });

  // Vince's library, when this machine has it: the 5 books with Calibre viewer highlights.
  const lib = testLibrary;
  const read = (rel) => fs.readFileSync(path.join(lib, rel), "utf8");
  if (lib && fs.existsSync(path.join(lib, "Brad H. Young"))) {
    await test("real library: Calibre viewer highlights", () => {
      const count = (rel) => H.calibreAnnotations(read(rel)).reduce((n, s) => n + s.items.length, 0);
      assert.strictEqual(count("Brad H. Young/The Parables_ Jewish Tradition and (172)/metadata.opf"), 1, "3 copies → 1");
      assert.strictEqual(count("Gordon John Wenham/Genesis 1-15, Volume 1 (206)/metadata.opf"), 2);
      assert.strictEqual(count("Stephen Kendrick/The Battle Plan for Prayer (154)/metadata.opf"), 1, "bookmark skipped");
      const w = H.calibreAnnotations(read("John H. Walton/The Lost World of Genesis One_ 2 (T (124)/metadata.opf"))[0].items[0];
      assert.strictEqual(w.chapter, "Proposition 1: Genesis 1 Is Ancient Cosmology");
    });
  }

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
