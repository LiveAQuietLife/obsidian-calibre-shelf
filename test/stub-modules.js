// Stand-ins for the "obsidian" and "electron" modules, so src/ can be loaded in plain Node.
// Usage (before importing anything from src/):
//   import { stubModules } from "./stub-modules.js";
//   stubModules({ obsidian: { TFile: class {} } });
//   const L = await import("../src/library.js");
// Names a test doesn't supply are exported as undefined, so any src/ import still links.
import { registerHooks } from "node:module";

const KNOWN = {
  obsidian: ["Plugin", "PluginSettingTab", "ItemView", "Modal", "FuzzySuggestModal", "Setting", "Notice", "Menu",
    "TFile", "TFolder", "Platform", "normalizePath", "moment", "debounce", "setIcon", "sanitizeHTMLToDom"],
  electron: ["shell"],
};

let installed = false;
export function stubModules(stubs) {
  globalThis.__calibreShelfStubs = stubs;
  if (installed) return;
  installed = true;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier in KNOWN) return { url: `stub:${specifier}`, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith("stub:")) return next(url, context);
      const name = url.slice(5);
      const given = Object.keys(globalThis.__calibreShelfStubs[name] || {});
      const names = [...new Set([...KNOWN[name], ...given])];
      const source = `const s = globalThis.__calibreShelfStubs[${JSON.stringify(name)}] || {};\n` +
        names.map((n) => `export const ${n} = s[${JSON.stringify(n)}];`).join("\n");
      return { format: "module", source, shortCircuit: true };
    },
  });
}
