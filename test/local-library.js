// The developer's own Calibre library, for the tests that check real books: "testLibrary" in
// local.config.json (not in the repo), e.g. { "testLibrary": "C:/path/to/vault/calibre" }.
// Without it, those tests are skipped.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "local.config.json");
export const testLibrary = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).testLibrary || "" : "";
