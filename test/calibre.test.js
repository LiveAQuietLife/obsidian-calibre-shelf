// Tests for src/calibre.js (calibre:// links). Run: node test/calibre.test.js
import assert from "node:assert";
import { stubModules } from "./stub-modules.js";

stubModules({ obsidian: { Notice: class {} }, electron: { shell: {} } });
const C = await import("../src/calibre.js");

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n     ", e.message); process.exitCode = 1; }
};
const id = (libraryPath, useOpenLibrary = false) => C.libraryId({ settings: { libraryPath, useOpenLibrary } });

test("library ids: Calibre turns spaces into underscores", () => {
  assert.strictEqual(id("calibre"), "calibre");
  assert.strictEqual(id("Books/Calibre Library"), "Calibre_Library");
  assert.strictEqual(id("My_Books"), "My_Books");
});

test("library ids: other characters are hex-encoded, after the space rule", () => {
  // "Bücher Bibliothek" → "Bücher_Bibliothek" as UTF-8 hex
  const hex = Buffer.from("Bücher_Bibliothek", "utf8").toString("hex");
  assert.strictEqual(id("Bücher Bibliothek"), `_hex_-${hex}`);
  assert.strictEqual(id("my-library"), `_hex_-${Buffer.from("my-library").toString("hex")}`);
});

test("library ids: the open library, and a show-book link", () => {
  assert.strictEqual(id("Calibre Library", true), "_");
  const url = C.calibreUrl({ settings: { libraryPath: "Calibre Library", useOpenLibrary: false } }, { id: "206" });
  assert.strictEqual(url, "calibre://show-book/Calibre_Library/206");
});

console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
