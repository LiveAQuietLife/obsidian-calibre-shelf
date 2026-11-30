// Tests for src/epub.js: the zip reader in Node, and chapterAt. Run: node test/epub.test.js
// (Reading a table of contents needs a browser DOM, so that part is tested inside Obsidian.)
import zlib from "node:zlib";
import assert from "node:assert";
const E = await import("../src/epub.js");

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

/** A zip with the given files; deflated unless stored is true. */
function makeZip(files, stored = false) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name), raw = Buffer.from(text);
    const data = stored ? raw : zlib.deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const buf = Buffer.concat([...locals, cd, end]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

(async () => {
  await test("zip reader: deflated and stored entries", async () => {
    for (const stored of [false, true]) {
      const zip = E.readZip(makeZip({ mimetype: "application/epub+zip", "OEBPS/ch1.xhtml": "<p>Héllo — chapter one</p>" }, stored));
      assert.strictEqual(await zip.text("mimetype"), "application/epub+zip");
      assert.strictEqual(await zip.text("OEBPS/ch1.xhtml"), "<p>Héllo — chapter one</p>");
      assert.strictEqual(await zip.text("missing"), null);
    }
  });

  await test("not a zip", async () => {
    await assert.rejects(async () => E.readZip(new ArrayBuffer(40)), /not a zip/);
  });

  await test("chapterAt: last entry at or before the position", () => {
    const toc = [
      { title: "Contents", at: [0, 0] },
      { title: "Part One", at: [2, 0] },
      { title: "Chapter 1", at: [2, 0] },
      { title: "Chapter 2", at: [2, 5000] },
      { title: "Chapter 3", at: [4, 0] },
    ];
    assert.strictEqual(E.chapterAt(toc, [1, 10]), "Contents");
    assert.strictEqual(E.chapterAt(toc, [2, 10]), "Chapter 1", "a part and its first chapter at the same place: the chapter");
    assert.strictEqual(E.chapterAt(toc, [2, 5000]), "Chapter 2");
    assert.strictEqual(E.chapterAt(toc, [3, 0]), "Chapter 2");
    assert.strictEqual(E.chapterAt(toc, [9, 0]), "Chapter 3");
    assert.strictEqual(E.chapterAt([{ title: "Ch 1", at: [3, 0] }], [1, 0]), null, "before the first chapter: none");
    assert.strictEqual(E.chapterAt(null, [1, 0]), null);
  });

  await test("chapter titles: dot leaders removed, figures skipped", () => {
    assert.strictEqual(E.tidyTitle("Preface . . . . . . . . . . 17"), "Preface");
    assert.strictEqual(E.tidyTitle("1 Searching for a Missional Hermeneutic . . . . . 33"), "1 Searching for a Missional Hermeneutic");
    assert.strictEqual(E.tidyTitle("Introduction . . . . xiii"), "Introduction");
    assert.strictEqual(E.tidyTitle("Chapter 3"), "Chapter 3", "a real number stays");
    assert.strictEqual(E.tidyTitle("  Part   One  "), "Part One");
    for (const t of ["Figure 1. The Ugaritic alphabet", "Fig. 2 Marduk", "Table 3: Dates", "Plate IV", "Map 2"]) assert.ok(E.NOT_A_CHAPTER.test(t), t);
    for (const t of ["Chapter 1: What was Leviathan?", "Table of Figures", "Mapping the Exile", "Imagery in Revelation"]) assert.ok(!E.NOT_A_CHAPTER.test(t), t);
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
