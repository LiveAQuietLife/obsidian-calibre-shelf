// Build: bundle src/ (ES modules, entry src/main.js) into one main.js with esbuild.
// Run:     node esbuild.config.mjs <version>             e.g. node esbuild.config.mjs 0.5.2
// Plain:   npm run build   (no version: uses package.json's, overwrites, and also writes main.js and styles.css
//          in the repo root, the way a clean-environment build check expects)
// Install: node esbuild.config.mjs <version> --install   also copies the build into your vault (see local.config.json below)
// Force:   add --force to overwrite an existing version folder
// Output:  ./<version>/main.js, manifest.json, styles.css; also updates ./manifest.json (the repo's copy)
import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const given = process.argv[2];
const plain = !/^\d+\.\d+\.\d+$/.test(given || "");
if (plain && given && !given.startsWith("--")) { console.error("Usage: node esbuild.config.mjs [<x.y.z>] [--install] [--force]"); process.exit(1); }
const version = plain ? JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")).version : given;
const install = process.argv.includes("--install");
const force = plain || process.argv.includes("--force");

// Where --install copies the build: "installDir" in local.config.json (not in the repo), e.g.
//   { "installDir": "C:/path/to/vault/.obsidian/plugins/calibre-shelf" }
const localConfig = path.join(here, "local.config.json");
const VAULT_PLUGIN = fs.existsSync(localConfig) ? JSON.parse(fs.readFileSync(localConfig, "utf8")).installDir : null;
if (install && !VAULT_PLUGIN) { console.error("--install needs local.config.json with an \"installDir\" (the plugin folder in your vault)."); process.exit(1); }
const SRC = path.join(here, "src");

const manifest = {
  id: "calibre-shelf",
  name: "Calibre Shelf",
  version,
  minAppVersion: "1.13.0",
  description: "Browse and search a Calibre library kept in your vault. Open books, see their details, and create literature notes with your highlights from Finally A Reader or Calibre's viewer.",
  author: "LiveAQuietLife",
  isDesktopOnly: true,
};

const dir = path.join(here, version);
if (fs.existsSync(dir) && !force) {
  console.error(`${version}/ already exists. Pick a new version, or add --force to overwrite.`);
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(SRC, "main.js")],
  outfile: path.join(dir, "main.js"),
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
  banner: { js: `/* Calibre Shelf ${version}. Bundled by esbuild from src/; see the repository for the source. */` },
  logLevel: "warning",
  legalComments: "inline",
});

const manifestText = JSON.stringify(manifest, null, 2) + "\n";
fs.writeFileSync(path.join(dir, "manifest.json"), manifestText);
fs.writeFileSync(path.join(here, "manifest.json"), manifestText);
fs.copyFileSync(path.join(SRC, "styles.css"), path.join(dir, "styles.css"));

// Sanity check: the CSS comments balance.
const css = fs.readFileSync(path.join(dir, "styles.css"), "utf8");
const opens = (css.match(/\/\*/g) || []).length, closes = (css.match(/\*\//g) || []).length;
if (opens !== closes) { console.error(`styles.css: ${opens} "/*" vs ${closes} "*/"`); process.exit(1); }
const size = fs.statSync(path.join(dir, "main.js")).size;
console.log(`Built ${version}: main.js ${size} bytes; CSS comments balanced (${opens}).`);

if (plain) {
  for (const f of ["main.js", "styles.css"]) fs.copyFileSync(path.join(dir, f), path.join(here, f));
  console.log("Also wrote main.js and styles.css in the repo root.");
}

if (install) {
  for (const f of ["main.js", "manifest.json", "styles.css"]) fs.copyFileSync(path.join(dir, f), path.join(VAULT_PLUGIN, f));
  console.log(`Installed ${version} into the vault. Reload the plugin in Obsidian to pick it up.`);
}
