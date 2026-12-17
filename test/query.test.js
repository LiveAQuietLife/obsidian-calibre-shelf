// Tests for src/query.js. Run: node test/query.test.js
import assert from "node:assert";
const Q = await import("../src/query.js");

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};

const book = (title, extra = {}) => {
  const b = { title, authors: [], tags: [], formats: ["EPUB"], rating: 0, year: 2000, custom: {}, ...extra };
  b._f = {
    title: Q.fold(title), authors: [], tags: (b.tags || []).map(Q.fold), formats: b.formats.map(Q.fold),
    custom: Object.fromEntries(Object.entries(b.custom).map(([k, c]) => [k, c.values.map(Q.fold)])),
  };
  b._hay = [b._f.title, ...Object.values(b._f.custom).flat()].join(" ");
  return b;
};
const find = (books, q) => books.filter((b) => Q.matchQuery(b, Q.parseQuery(q))).map((b) => b.title);

test("custom columns become search fields", () => {
  const fields = Q.registerCustomFields([{ label: "category", multiple: false }, { label: "topics", multiple: true }, { label: "tag", multiple: false }]);
  assert.deepStrictEqual(fields, { category: "category", topics: "topics", tag: "#tag" }, "a label taken by a built-in gets #");
  const books = [
    book("A", { custom: { category: { values: ["Commentary"] }, topics: { values: ["Revelation", "Daniel"] } } }),
    book("B", { custom: { category: { values: ["Monograph"] }, topics: { values: ["Revelation"] } } }),
    book("C", { custom: {} }),
  ];
  assert.deepStrictEqual(find(books, "category:commentary"), ["A"]);
  assert.deepStrictEqual(find(books, "#category:commentary"), ["A"], "#label works too");
  assert.deepStrictEqual(find(books, "category:=Commentary category:=Monograph"), ["A", "B"], "single-value column: any of");
  assert.deepStrictEqual(find(books, "topics:=Revelation topics:=Daniel"), ["A"], "multi-value column: all of");
  assert.deepStrictEqual(find(books, "-category:commentary"), ["B", "C"]);
  assert.deepStrictEqual(find(books, "monograph"), ["B"], "plain words search custom columns");
});

test("re-registering replaces the old columns", () => {
  Q.registerCustomFields([{ label: "shelf", multiple: false }]);
  assert.strictEqual(Q.FIELD_ALIASES.category, undefined);
  assert.strictEqual(Q.FIELD_ALIASES.shelf, "c:shelf");
  assert.ok(!Q.OR_FIELDS.has("c:category"));
});

test("note: and convert:", () => {
  const books = [book("Has", { hasNote: true }), book("Kindle", { formats: ["AZW3"] }), book("Both", { formats: ["AZW3", "PDF"] })];
  assert.deepStrictEqual(find(books, "note:yes"), ["Has"]);
  assert.deepStrictEqual(find(books, "note:no"), ["Kindle", "Both"]);
  assert.deepStrictEqual(find(books, "convert:yes"), ["Kindle"]);
});

test("descriptions: numeric, named and Windows-1252 entities decode once", () => {
  assert.strictEqual(Q.stripHtml("<p>God&#8217;s word &#x2014; a &ldquo;study&rdquo;&#133;</p>"), "God’s word — a “study”…");
  assert.strictEqual(Q.stripHtml("Paul&#146;s letter&#13;&#160;to Rome"), "Paul’s letter to Rome");
  assert.strictEqual(Q.stripHtml("Tom &amp;amp; Jerry, &amp;lt;b&amp;gt;"), "Tom &amp; Jerry, &lt;b&gt;", "decoded once, not twice");
  assert.strictEqual(Q.stripHtml("&unknown; &#0; &#xD800;"), "&unknown; &#0; &#xD800;", "left alone");
  assert.strictEqual(Q.stripHtml("Kierkeg&#229;rd &amp; G&#246;del &#39;quoted&#39; &quot;x&quot;"), "Kierkegård & Gödel 'quoted' \"x\"");
});

test("field names that are Object methods are just unknown fields", () => {
  const books = [book("Alpha"), book("constructor:x is in this title")];
  for (const q of ["constructor:x", "toString:x", "valueOf:1", "hasOwnProperty:a", "__proto__:a", "-constructor:x"]) {
    assert.doesNotThrow(() => find(books, q), q);
  }
  assert.deepStrictEqual(find(books, "constructor:x"), ["constructor:x is in this title"], "searched as plain text, like other unknown fields");
  assert.strictEqual(Q.parseQuery("toString:x")[0].key, null);
  const fields = Q.registerCustomFields([{ label: "constructor", multiple: false }]);
  assert.strictEqual(fields.constructor, "constructor", "a column may be labelled constructor");
  assert.deepStrictEqual(find([book("C", { custom: { constructor: { values: ["Yes"] } } }), book("D")], "constructor:yes"), ["C"]);
  Q.registerCustomFields([]);
});

console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
