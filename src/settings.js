// Calibre Shelf — settings.js
// The settings tab, built from setting definitions (Obsidian 1.13+) so every setting shows up in
// Obsidian's settings search. Parts that change while the tab is open (the libraries found, the
// name links use, the starter template) are `render` rows, worked out each time the tab is drawn.
import { PluginSettingTab, normalizePath } from "obsidian";
import { libraryId, SYNC_WARNING, CALIBRE_SYNC_FAQ } from "./calibre.js";
import { findLibraries } from "./library.js";
import { TOKEN_HELP, DEFAULT_TEMPLATE } from "./notes.js";

const STARTER_TEMPLATE = "Calibre literature note template.md";
const trimSlashes = (v) => String(v ?? "").trim().replace(/^\/+|\/+$/g, "");

class ShelfSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  /** Tidy typed paths before saving. */
  async setControlValue(key, value) {
    if (key === "libraryPath" || key === "notesFolder") value = trimSlashes(value);
    else if (key === "templatePath") value = String(value ?? "").trim();
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
  }

  getSettingDefinitions() {
    const s = this.plugin.settings;
    const vault = this.app.vault;
    return [
      {
        type: "group",
        items: [
          {
            name: "Library folder",
            desc: "Vault folder that holds the Calibre library (the one with metadata.db). Leave blank to have it found for you.",
            aliases: ["calibre", "metadata.db", "path"],
            control: { type: "folder", key: "libraryPath", placeholder: "Found automatically" },
          },
          {
            name: "Libraries found in this vault",
            desc: "Pick one to switch the shelf to it.",
            visible: () => findLibraries(this.app).length > 0,
            render: (setting) => {
              const found = findLibraries(this.app);
              const current = found.includes(s.libraryPath);
              setting.addDropdown((d) => {
                if (!current) d.addOption("", "Pick a library…");
                for (const f of found) d.addOption(f, f);
                d.setValue(current ? s.libraryPath : "");
                d.onChange(async (v) => {
                  if (!v || v === s.libraryPath) return;
                  await this.plugin.useLibrary(v);
                  this.update();
                });
              });
            },
          },
          {
            name: "Reload the shelf",
            desc: "Read the library folder again, e.g. after changing it above.",
            aliases: ["refresh"],
            render: (setting) => {
              setting.addButton((b) => b.setButtonText("Reload").onClick(async () => {
                await this.plugin.reload(true);
                this.update();
              }));
            },
          },
          {
            name: "Syncing",
            desc: SYNC_WARNING,
            aliases: ["sync", "backup", "corruption", "google drive", "dropbox"],
            render: (setting) => {
              setting.setDesc(createFragment((f) => {
                f.appendText(SYNC_WARNING + " ");
                f.createEl("a", { text: "Calibre's advice", href: CALIBRE_SYNC_FAQ });
              }));
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Show in Calibre",
        items: [
          {
            name: "Calibre library name",
            desc: "The name Calibre shows for this library. Leave blank to use the folder's name, or type _ for whichever library Calibre has open.",
            aliases: ["library id", "calibre://"],
            render: (setting) => {
              const describe = () => setting.setDesc(
                `The name Calibre shows for this library. Leave blank to use the folder's name, or type _ for whichever library Calibre has open. Links currently use: ${libraryId(this.plugin)}`
              );
              setting.addText((t) => t.setPlaceholder("(the library folder's name)").setValue(s.calibreLibraryId).onChange(async (v) => {
                s.calibreLibraryId = v.trim();
                await this.plugin.saveSettings();
                describe();
              }));
              describe();
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Literature notes",
        items: [
          {
            name: "Notes folder",
            desc: "Where new literature notes go. Existing notes here are matched to books by title and author. Leave blank for the vault's top level (then notes anywhere in the vault are matched).",
            control: { type: "folder", key: "notesFolder", placeholder: "Literature notes" },
          },
          {
            name: "Template file",
            desc: "The Markdown file new notes are made from. Leave blank to use the built-in template.",
            control: {
              type: "file",
              key: "templatePath",
              placeholder: "Blank: built-in template",
              filter: (f) => f.extension === "md",
              validate: (v) => {
                const path = String(v ?? "").trim();
                if (path && !vault.getFileByPath(normalizePath(path))) return "Not found, so the built-in template is used.";
              },
            },
          },
          {
            name: "Starter template",
            desc: "Writes the built-in template to a file you can edit.",
            render: (setting) => {
              const set = s.templatePath && normalizePath(s.templatePath);
              const exists = set && vault.getFileByPath(set);
              const path = exists ? null : set || STARTER_TEMPLATE;
              setting.setDesc(exists
                ? "Your template file exists. To start again from the built-in template, clear the template file above."
                : `Writes the built-in template to "${path}" and uses it, so you can edit it.`);
              setting.addButton((b) => b.setButtonText("Create starter template").setDisabled(!path).onClick(async () => {
                if (vault.getAbstractFileByPath(path)) return;
                const dir = path.split("/").slice(0, -1).join("/");
                if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
                await vault.create(path, DEFAULT_TEMPLATE);
                s.templatePath = path;
                await this.plugin.saveSettings();
                this.update();
              }));
            },
          },
          {
            name: "Open the note after creating it",
            control: { type: "toggle", key: "openNoteAfterCreate" },
          },
          {
            name: "Template tokens",
            desc: "Write these in double braces, e.g. {{title}}. Templates written for Global Book Search ({{author}}, {{publishDate}}, {{totalPage}}, {{date:…}}) work too.",
            aliases: TOKEN_HELP.map(([name]) => name),
            render: (setting) => {
              const details = setting.descEl.createEl("details", { cls: "cs-token-help" });
              details.createEl("summary", { text: "Show the tokens" });
              const table = details.createEl("table");
              for (const [name, desc] of TOKEN_HELP) {
                const tr = table.createEl("tr");
                tr.createEl("td").createEl("code", { text: name });
                tr.createEl("td", { text: desc });
              }
            },
          },
        ],
      },
    ];
  }
}

export { ShelfSettings };
