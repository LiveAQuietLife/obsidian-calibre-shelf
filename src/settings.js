// Calibre Shelf — settings.js
import { PluginSettingTab, Setting, normalizePath } from "obsidian";
import { libraryId, syncWarning } from "./calibre.js";
import { findLibraries } from "./library.js";
import { TOKEN_HELP, DEFAULT_TEMPLATE } from "./notes.js";

// ---------- settings ----------
class ShelfSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();
    containerEl.empty();

    const found = findLibraries(this.app);
    const libSetting = new Setting(containerEl)
      .setName("Library folder")
      .setDesc(found.length
        ? `Vault folder that holds the Calibre library (the one with metadata.db). Found in this vault: ${found.join(", ")}.`
        : "Vault folder that holds the Calibre library (the one with metadata.db). None found in this vault yet.");
    if (found.length) {
      libSetting.addDropdown((d) => {
        d.addOption("", found.includes(s.libraryPath) ? "Found libraries" : "Pick a found library…");
        for (const f of found) d.addOption(f, f);
        d.setValue(found.includes(s.libraryPath) ? s.libraryPath : "");
        d.onChange(async (v) => {
          if (!v || v === s.libraryPath) return;
          await this.plugin.useLibrary(v);
          this.display();
        });
      });
    }
    libSetting
      .addText((t) => t.setPlaceholder("Found automatically").setValue(s.libraryPath).onChange(async (v) => {
        s.libraryPath = v.replace(/^\/+|\/+$/g, "");
        await save();
      }))
      .addButton((b) => b.setButtonText("Reload").onClick(() => this.plugin.reload(true)));
    syncWarning(containerEl);

    new Setting(containerEl).setName("Show in Calibre").setHeading();
    const idSetting = new Setting(containerEl)
      .setName("Calibre library name")
      .addText((t) => t.setPlaceholder("(the library folder's name)").setValue(s.calibreLibraryId).onChange(async (v) => {
        s.calibreLibraryId = v.trim();
        await save();
        describeId();
      }));
    const describeId = () => idSetting.setDesc(
      `The name Calibre shows for this library. Leave blank to use the folder's name, or type _ for whichever library Calibre has open. Links currently use: ${libraryId(this.plugin)}`
    );
    describeId();

    new Setting(containerEl).setName("Literature notes").setHeading();
    new Setting(containerEl)
      .setName("Notes folder")
      .setDesc("Where new literature notes go. Existing notes here are matched to books by title and author. Leave blank for the vault's top level (then notes anywhere in the vault are matched).")
      .addText((t) => t.setPlaceholder("Literature notes").setValue(s.notesFolder).onChange(async (v) => {
        s.notesFolder = v.replace(/^\/+|\/+$/g, "");
        await save();
      }));

    const tplSetting = new Setting(containerEl)
      .setName("Template file")
      .addText((t) => {
        t.setPlaceholder("Blank: built-in template").setValue(s.templatePath).onChange(async (v) => {
          s.templatePath = v.trim();
          await save();
          describeTpl();
        });
        t.inputEl.addClass("cs-wide");
      })
      .addButton((b) => b.setButtonText("Create starter template").setTooltip("Writes the built-in template to the path above (or to \"Calibre literature note template.md\" if blank), if nothing is there yet")
        .onClick(async () => {
          const path = normalizePath(s.templatePath || "Calibre literature note template.md");
          if (this.app.vault.getAbstractFileByPath(path)) { describeTpl("That file already exists; it was left alone."); return; }
          const dir = path.split("/").slice(0, -1).join("/");
          if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
          await this.app.vault.create(path, DEFAULT_TEMPLATE);
          s.templatePath = path;
          await save();
          this.display();
        }));
    const describeTpl = (extra) => {
      const found = s.templatePath && this.app.vault.getAbstractFileByPath(normalizePath(s.templatePath));
      const status = !s.templatePath ? "Blank, so the built-in template is used. Create the starter template to edit it."
        : found ? "Found." : "Not found, so the built-in template is used.";
      tplSetting.setDesc(`${status} ${extra || ""}`.trim());
    };
    describeTpl();

    new Setting(containerEl)
      .setName("Open the note after creating it")
      .addToggle((t) => t.setValue(s.openNoteAfterCreate).onChange(async (v) => { s.openNoteAfterCreate = v; await save(); }));

    const details = containerEl.createEl("details", { cls: "cs-token-help" });
    details.createEl("summary", { text: "Template tokens" });
    details.createEl("p", { cls: "cs-muted", text: "Write these in double braces, e.g. {{title}}. Templates written for Global Book Search ({{author}}, {{publishDate}}, {{totalPage}}, {{date:…}}) work too." });
    const table = details.createEl("table");
    for (const [name, desc] of TOKEN_HELP) {
      const tr = table.createEl("tr");
      tr.createEl("td").createEl("code", { text: name });
      tr.createEl("td", { text: desc });
    }
  }
}

export { ShelfSettings };
