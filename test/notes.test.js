// Tests for src/notes.js that don't need Obsidian. Run: node test/notes.test.js
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";

// Stand-ins for the parts of the obsidian module notes.js touches at load time or in these tests.
const stub = {
  Modal: class {}, Setting: class {}, Notice: class {}, TFile: class {}, Platform: {},
  normalizePath: (p) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/",
  moment: () => ({ format: (f) => (f === "HH:mm" ? "09:05" : "2026-11-29") }),
};
stubModules({ obsidian: stub });
const N = await import("../src/notes.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

(async () => {
  await test("file names follow Book Import Check", () => {
    assert.strictEqual(N.sortAuthor(["Kenneth L. Gentry Jr."]), "Gentry, Jr., Kenneth L.");
    assert.strictEqual(N.sortAuthor(["Craig S. Keener", "John H. Walton"]), "Keener, Craig S. and John H. Walton");
    assert.strictEqual(N.sortAuthor(["A B", "C D", "E F"]), "B, A");
    assert.strictEqual(N.sortAuthor(["Bauckham, Richard(Author)"]), "Bauckham, Richard");
    assert.strictEqual(N.buildFileName("Grubb, Norman Percy", "Rees Howells: Intercessor"), "Grubb, Norman Percy. Rees Howells—Intercessor");
    assert.strictEqual(N.buildFileName("Gentry, Jr., Kenneth L.", "Before Jerusalem Fell"), "Gentry, Jr., Kenneth L. Before Jerusalem Fell");
  });

  await test("sidecar paths match Finally A Reader", () => {
    assert.strictEqual(N.sidecarPath({ path: "a/b.epub", extension: "epub" }), "a/b.epub.annotations.json");
    assert.strictEqual(N.sidecarPath({ path: "a/b.pdf", extension: "pdf" }), "a/b.annotations.json");
    assert.strictEqual(N.sidecarPath({ path: "a/b.azw3", extension: "azw3" }), null);
  });

  await test("PDF highlights: reading order, page links, notes", async () => {
    const pdf = { path: "calibre/X/Book.pdf", extension: "pdf" };
    const files = {
      "calibre/X/Book.annotations.json": JSON.stringify({
        highlights: [
          { text: "second  on page 12", rects: [{ page: 12, y: 0.5 }], note: "" },
          { text: "first on page 12", rects: [{ page: 12, y: 0.1 }], note: "My thought\nline two" },
          { text: "on page 3", rects: [{ page: 3, y: 0.9 }] },
          { text: "   " },
        ],
        notes: [{ text: "# A loose note", page: 7, position: { x: 0, y: 0.2 } }],
      }),
    };
    const app = { vault: { getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path] } };
    const sets = await N.readAnnotations(app, { files: [pdf] });
    assert.deepStrictEqual(sets[0].items.map((i) => i.page), [3, 7, 12, 12]);
    const md = N.renderHighlights(sets);
    assert.ok(md.startsWith("%% calibre-shelf:highlights start %%\n"));
    assert.ok(md.endsWith("\n%% calibre-shelf:highlights end %%"));
    assert.ok(md.includes('- "on page 3" ([[calibre/X/Book.pdf#page=3|p. 3]])'));
    assert.ok(md.includes('- "first on page 12" ([[calibre/X/Book.pdf#page=12|p. 12]])\n\t- My thought\n\t  line two'));
    assert.ok(md.includes('- "second on page 12"'), "whitespace collapsed");
    assert.ok(md.includes("- **Note:** \\# A loose note ([[calibre/X/Book.pdf#page=7|p. 7]])"), "markdown at line start escaped");
    assert.ok(md.indexOf("first on page 12") < md.indexOf("second on page 12"));
  });

  await test("EPUB + PDF: one heading per format; none = placeholder", async () => {
    const files = {
      "b.epub.annotations.json": JSON.stringify({ highlights: [{ text: "later", epub: { start: [5, 10] } }, { text: "earlier", epub: { start: [3, 999] } }] }),
      "b.annotations.json": JSON.stringify({ highlights: [{ text: "pdf one", rects: [{ page: 1, y: 0 }] }] }),
    };
    const app = { vault: { getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path] } };
    const sets = await N.readAnnotations(app, { files: [{ path: "b.epub", extension: "epub" }, { path: "b.pdf", extension: "pdf" }] });
    const md = N.renderHighlights(sets);
    assert.ok(md.includes("### From the EPUB") && md.includes("### From the PDF"));
    assert.ok(md.indexOf("earlier") < md.indexOf("later"));
    assert.ok(N.renderHighlights([]).includes("No highlights found"));
  });

  await test("Update highlights: old <!-- --> markers are replaced by %% %%; your text around them is kept", async () => {
    const OLD = '<!-- calibre-shelf:highlights start · this section is replaced by "Update highlights"; write your own notes outside it -->\n- "stale"\n<!-- calibre-shelf:highlights end -->';
    const notes = {
      old: `# Book\n\nMy intro.\n\n## Highlights\n\n${OLD}\n\nMy closing thoughts.\n`,
      fresh: "# Book\n\n%% calibre-shelf:highlights start %%\n- \"stale\"\n%% calibre-shelf:highlights end %%\n\nAfter.\n",
    };
    const files = { "b.annotations.json": JSON.stringify({ highlights: [{ text: "new one", rects: [{ page: 2, y: 0 }] }] }) };
    const plugin = { app: {
      vault: {
        getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path],
        process: async (f, fn) => { notes[f.name] = fn(notes[f.name]); },
      },
      fileManager: { processFrontMatter: async () => {} },
    } };
    const book = { id: "9", files: [{ path: "b.pdf", extension: "pdf" }] };
    for (const name of ["old", "fresh"]) {
      const r = await N.updateHighlights(plugin, book, { name });
      assert.strictEqual(r.added, false, `${name}: section found, not added again`);
      assert.ok(!notes[name].includes("<!--") && !notes[name].includes("stale"), notes[name]);
      assert.ok(notes[name].includes('%% calibre-shelf:highlights start %%\n- "new one" ([[b.pdf#page=2|p. 2]])\n%% calibre-shelf:highlights end %%'), notes[name]);
    }
    assert.ok(notes.old.startsWith("# Book\n\nMy intro.\n\n## Highlights\n\n%%") && notes.old.endsWith("%%\n\nMy closing thoughts.\n"));
    assert.ok(notes.fresh.endsWith("%%\n\nAfter.\n"));
  });

  await test("templates: tokens, dates, frontmatter quoting, unknown tokens kept", () => {
    const out = N.renderTemplate(
      '---\ntitle: "{{title}}"\nyear: {{year}}\ncreated: {{date:YYYY-MM-DD}}T{{time:HH:mm}}\n---\n# {{title}}\n{{desc}}\n{{other}}',
      { title: 'Say "Hi"\nthere', year: "1979", desc: "two\nlines" }
    );
    assert.ok(out.includes('title: "Say \\"Hi\\" there"'), out);
    assert.ok(out.includes("year: 1979"));
    assert.ok(out.includes("created: 2026-11-29T09:05"));
    assert.ok(out.includes('# Say "Hi"\nthere'), "body is not escaped");
    assert.ok(out.includes("two\nlines"));
    assert.ok(out.includes("{{other}}"));
  });

  await test("EPUB chapter headings when the chapter changes", () => {
    const set = { file: { path: "b.epub", extension: "epub" }, items: [
      { kind: "highlight", text: "one", note: "", chapter: "Chapter 1" },
      { kind: "highlight", text: "two", note: "", chapter: "Chapter 1" },
      { kind: "note", text: "thought", chapter: "Chapter 2" },
    ] };
    const md = N.renderHighlights([set]);
    assert.ok(md.includes('### Chapter 1\n\n- "one"\n- "two"\n\n### Chapter 2\n\n- **Note:** thought'), md);
    assert.strictEqual((md.match(/### Chapter 1/g) || []).length, 1);
  });

  await test("custom columns are template tokens", () => {
    const plugin = { settings: { libraryPath: "calibre", useOpenLibrary: false }, bestFile: () => null, columns: [{ label: "category" }, { label: "shelf_name" }] };
    const base = { id: "1", title: "T", authors: ["A B"], tags: [], formats: [], identifiers: {}, publisher: "", isbn: "", series: "", seriesIndex: "", language: "", description: "" };
    const withCol = N.tokenValues(plugin, { ...base, custom: { category: { values: ["Commentary"] } } }, { highlights: "", count: 0 });
    assert.strictEqual(withCol.category, "Commentary");
    assert.strictEqual(withCol.shelf_name, "", "a column this book doesn't mention yet comes out empty");
    const out = N.renderTemplate("---\nsource-type: {{category}}\n---\n[{{shelf_name}}]", withCol);
    assert.ok(out.includes("source-type: Commentary") && out.includes("[]"), out);
    const builtIn = N.tokenValues(plugin, { ...base, custom: { title: { values: ["Not this"] } } }, { highlights: "", count: 0 });
    assert.strictEqual(builtIn.title, "T", "built-in tokens win");
  });

  await test("notes without calibre-id: volumes with the same title and author are told apart, or not matched", () => {
    const book = (id, title) => ({ id, title, authors: ["Douglas J. Moo"], identifiers: {} });
    const v1 = book("1", "Romans: Volume 1"), v2 = book("2", "Romans: Volume 2"), other = book("3", "Galatians");
    const books = [v1, v2, other];
    const byTitle = new Map();
    for (const b of books) { const k = N.titleKey(b.title); if (!byTitle.has(k)) byTitle.set(k, []); byTitle.get(k).push(b); }
    const fms = {};
    const plugin = {
      settings: { notesFolder: "Lit" }, books, byId: new Map(books.map((b) => [b.id, b])), byTitle,
      app: { metadataCache: { getCache: (p) => (p in fms ? { frontmatter: fms[p] } : null) } },
    };
    assert.strictEqual(N.bookForNote(plugin, "Lit/Moo, Douglas J. Romans—Volume 2.md"), v2, "file name picks the volume");
    fms["Lit/a.md"] = { title: "Romans: Volume 1", author: "Douglas J. Moo" };
    assert.strictEqual(N.bookForNote(plugin, "Lit/a.md"), v1, "frontmatter title picks the volume");
    fms["Lit/b.md"] = { title: "Romans", author: "Douglas J. Moo" };
    assert.strictEqual(N.bookForNote(plugin, "Lit/b.md"), null, "ambiguous: no match rather than the wrong volume");
    assert.strictEqual(N.bookForNote(plugin, "Lit/Moo, Douglas J. Galatians.md"), other, "a single match still works");
    fms["Lit/c.md"] = { "calibre-id": 2, title: "Romans" };
    assert.strictEqual(N.bookForNote(plugin, "Lit/c.md"), v2, "calibre-id wins");
  });

  await test("highlight text is the book's: no Markdown inside it", () => {
    const e = N.escapeInline;
    assert.strictEqual(e("plain words, 50% off = fine"), "plain words, 50% off = fine");
    assert.strictEqual(e("*faith* and _works_"), "\\*faith\\* and \\_works\\_");
    assert.strictEqual(e("see [[Romans]] or `code`"), "see \\[[Romans\\]] or \\`code\\`");
    assert.strictEqual(e("[a](b) and a note[^1]"), "[a\\](b) and a note\\[^1]");
    assert.strictEqual(e("Armstrong [Tübingen: Mohr, 1962] 39; [sic]"), "Armstrong [Tübingen: Mohr, 1962] 39; [sic]", "plain brackets stay");
    assert.strictEqual(e("a <b>bold</b> claim, 3 < 4"), "a \\<b>bold\\</b> claim, 3 < 4");
    assert.strictEqual(e("==marked== ~~struck~~ %%hidden%%"), "\\==marked\\== \\~~struck\\~~ \\%%hidden\\%%");
    assert.strictEqual(e("costs $5 and $10"), "costs \\$5 and \\$10");
    assert.strictEqual(e("#tag here, (#also) but C# and # alone stay"), "\\#tag here, (\\#also) but C# and # alone stay");
    assert.strictEqual(e("a\\b"), "a\\\\b");
    const set = { file: { path: "calibre/A/B (1)/B.epub", extension: "epub" }, items: [{ kind: "highlight", text: "the *one* God", note: "", order: [1] }] };
    assert.ok(N.renderHighlights([set]).includes('- "the \\*one\\* God"'));
  });

  await test("a lost end marker never costs the user's writing", async () => {
    const S = "%% calibre-shelf:highlights start %%", E = "%% calibre-shelf:highlights end %%";
    const notes = {
      // An old start marker left behind above the user's essay, then a complete section added later.
      leftover: `# Book\n\n${S}\n- "old"\n\nMY ESSAY\n\n## Highlights\n\n${S}\n- "stale"\n${E}\n`,
      // A start marker with no end marker at all.
      noEnd: `# Book\n\n${S}\n- "old"\n\nMY ESSAY\n`,
    };
    const files = { "b.annotations.json": JSON.stringify({ highlights: [{ text: "new one", rects: [{ page: 2, y: 0 }] }] }) };
    let frontmatterTouched = 0;
    const plugin = { app: {
      vault: {
        getFileByPath: (p) => (p in files ? { path: p } : null), cachedRead: async (f) => files[f.path],
        process: async (f, fn) => { notes[f.name] = fn(notes[f.name]); },
      },
      fileManager: { processFrontMatter: async () => { frontmatterTouched++; } },
    } };
    const book = { id: "9", files: [{ path: "b.pdf", extension: "pdf" }] };

    const r = await N.updateHighlights(plugin, book, { name: "leftover", basename: "leftover" });
    assert.strictEqual(r.added, false);
    assert.ok(notes.leftover.includes("MY ESSAY"), notes.leftover);
    assert.ok(notes.leftover.includes('- "new one"') && !notes.leftover.includes("stale"), notes.leftover);
    assert.ok(notes.leftover.startsWith(`# Book\n\n${S}\n- "old"\n\nMY ESSAY`), "the leftover start marker and essay are untouched");

    const before = notes.noEnd;
    frontmatterTouched = 0;
    await assert.rejects(() => N.updateHighlights(plugin, book, { name: "noEnd", basename: "noEnd" }), /no end marker/);
    assert.strictEqual(notes.noEnd, before, "note unchanged");
    assert.strictEqual(frontmatterTouched, 0, "frontmatter unchanged");
  });

  await test("frontmatter titles that aren't text (title: 1776) match, never throw", () => {
    assert.strictEqual(N.titleKey(1776), "1776");
    assert.strictEqual(N.titleKey(null), "");
    const b1776 = { id: "5", title: "1776", authors: ["David McCullough"], identifiers: {} };
    const books = [b1776];
    const fms = {
      "Lit/x.md": { title: 1776, author: "David McCullough" },
      "Lit/y.md": { title: ["a", "list"], author: 42 },
      "Lit/z.md": { title: true },
    };
    const mdFiles = Object.keys(fms).map((path) => ({ path }));
    const plugin = {
      settings: { notesFolder: "Lit" }, books, byId: new Map([["5", b1776]]), byTitle: new Map([[N.titleKey("1776"), [b1776]]]),
      app: {
        vault: { getMarkdownFiles: () => mdFiles },
        metadataCache: { getCache: (p) => ({ frontmatter: fms[p] }), getFileCache: (f) => ({ frontmatter: fms[f.path] }) },
      },
    };
    assert.strictEqual(N.bookForNote(plugin, "Lit/x.md"), b1776);
    assert.strictEqual(N.bookForNote(plugin, "Lit/y.md"), null);
    assert.strictEqual(N.bookForNote(plugin, "Lit/z.md"), null);
    const index = N.buildNoteIndex(plugin);
    assert.strictEqual(index.get("5"), mdFiles[0]);
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
