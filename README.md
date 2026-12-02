# Calibre Shelf

Browse and search a [Calibre](https://calibre-ebook.com) library kept in your vault. Open books, see their details, and create literature notes with your highlights from Finally A Reader or Calibre's viewer.

Calibre does all the editing. The shelf only reads your library; it never changes it.

Calibre Shelf is an independent plugin. It isn't affiliated with or endorsed by Calibre or Finally A Reader.

![The shelf: a grid of book covers with the search box and filter dropdowns above](images/shelf.jpg)

![Filtering by author: the dropdown writes the filter into the search box](images/author-filter.jpg)

![The side panel lists formats, tags, authors and publishers with counts](images/side-panel.jpg)

![Book details: cover, facts, description, and buttons to open the book, create a literature note or show it in Calibre](images/book-details.jpg)

## What it does

- **A shelf of covers** (or a list), sorted by date added, title, author, date published or rating.
- **Search** across title, author, tags, publisher, series, ISBN and description, with filters under the search box for format, tag, author, publisher, your own Calibre columns, year, rating and whether a book has a note.
- **Book details**: cover, description, facts and tags. Click an author or tag to see their other books.
- **Open books** inside Obsidian (PDF, and EPUB with [Finally A Reader](https://github.com/david-fcp/finally-a-reader)), or in your default app (AZW3, MOBI and the rest). If no app on your computer opens a format, Windows offers to pick one, or the shelf tells you so.
- **Literature notes** made from your template, with your highlights in reading order, under chapter headings for EPUBs and with page links for PDFs. Run **Update highlights** any time; only the highlights section changes.
- **Show in Calibre** opens Calibre at the book.
- **Find a book…** from anywhere: Enter shows the details, Ctrl/Cmd+Enter opens the book.
- Marks on the covers of books **open in a tab** and books that **have a literature note**, and a **Needs converting** filter for books with no EPUB or PDF.

Desktop only.

## Your Calibre library goes inside your vault

Calibre Shelf shows a Calibre library that lives **inside your Obsidian vault**, for example in a folder called `calibre`. That's what lets Obsidian open the books, link to them from notes, and keep their highlights beside them.

To move your library there: in Calibre, click the library button (**Switch/create library**), choose **Move current library to new location**, and pick a new folder inside your vault. Calibre moves everything and keeps working as before. You go on adding, editing and converting books in Calibre; the shelf picks up the changes.

When you first open the shelf it looks for a Calibre library in your vault (a folder with `metadata.db`) and uses it. If there's more than one, it asks which. You can change it in **Settings → Calibre Shelf**.

Don't drop book files into the library folder yourself: Calibre won't know about them. Add books in Calibre.

## Syncing: read this first

Syncing your vault also syncs your Calibre library. Calibre's own advice is not to run a file-syncing tool while Calibre is open, as the library can be corrupted, and it says Google Drive loses data ([Calibre's FAQ](https://manual.calibre-ebook.com/faq.html#i-am-getting-errors-with-my-calibre-library-on-a-networked-drive-nas)).

- Pause syncing while Calibre is open.
- Edit your library in Calibre on one computer only.
- Don't keep the vault on Google Drive.
- Keep backups.

The shelf itself only reads the library, so it adds no risk of its own.

## Searching

Plain words search title, author, tags, publisher, series, ISBN and description. Every word must match.

| Type | To find |
|---|---|
| `darwin species` | words anywhere |
| `"natural selection"` | an exact phrase |
| `author:austen` (`a:`, `by:`) | author contains |
| `title:history` (`t:`) | title contains |
| `tag:"science fiction"` | tag contains |
| `publisher:penguin` | publisher contains |
| `series:discworld` | series contains |
| `format:pdf` | has a format |
| `year:2015`, `year:2010-2020`, `year:-1950` | published in a year or range |
| `rating:4` | rated at least 4 stars |
| `desc:victorian` | description contains |
| `note:yes`, `note:no` | has a literature note, or not yet |
| `convert:yes` | needs converting (no EPUB or PDF) |
| `-format:azw3` | put `-` in front to exclude |

Picks from the filter lists are exact matches, written as `tag:=…`. Several formats, authors or publishers mean "any of these"; several tags mean "all of these".

**Your own Calibre columns** (Calibre → Preferences → Add your own columns) get a filter of their own and can be searched by their label, e.g. `category:commentary`. `#category:…` always works, even if the label is also a built-in name such as `tag`.

## Literature notes

**Create literature note** (in a book's details, its right-click menu, or a command while reading it) asks for the title, author and folder, then makes the note from your template. The file is named like `Austen, Jane. Pride and Prejudice`.

- **Template**: pick a Markdown file in settings, or leave it blank for the built-in one. **Create starter template** writes the built-in template to a file you can edit. Settings lists every `{{token}}`: title, author, year, publisher, pages, ISBN, tags, series, description, cover, a link to the book, a Show in Calibre link, your Calibre columns by label, `{{date:FORMAT}}` and more. Templates written for Global Book Search work too.
- **Highlights** go between two hidden markers. **Update highlights in literature note** replaces only that section, so anything you write outside it is kept.
- The shelf finds a book's note by `calibre-id` in its properties, or by title and author in your notes folder.

### Where highlights come from

- **[Finally A Reader](https://github.com/david-fcp/finally-a-reader)** (recommended): highlights and notes in EPUBs and PDFs, kept in a small `.annotations.json` file beside the book. PDF highlights link to their page.
- **Calibre's own viewer**: highlights saved to the book's `metadata.opf`.

Other readers work for reading and for creating notes; their highlights just aren't brought in. Obsidian's built-in PDF viewer has no highlighter. Highlights that live as links in your own notes (the way PDF++ works) aren't collected either; they stay where you put them, and you can keep them in the literature note outside the highlights section.

### Deleting a literature note keeps the book

A literature note links to its book. Obsidian's setting **Files and links → Delete attachments when deleting files** treats a file linked only from a deleted note as that note's attachment, so it would offer to delete the book too (or delete it without asking, if the setting is "Always"). Calibre Shelf keeps files in your Calibre library:

- If the book is the note's only attachment, Obsidian's "Delete file attachments?" dialog doesn't appear. The note is deleted and the book stays.
- If the note also has other attachments, such as a pasted image, the dialog appears as usual and may still list the book. Whatever you choose, the book stays.

Either way a notice tells you the book was kept, with a **Show in Calibre** button. To delete a book, delete it in Calibre.

## Show in Calibre

Opens Calibre at the book, using Calibre's `calibre://` links. Calibre names a library after its folder, so the shelf asks for the library by its folder's name. If Show in Calibre opens the wrong library or does nothing, turn on **Use the library Calibre has open** in settings.

## Good to know

- **Big edits in Calibre take a while to show.** Calibre writes each book's details to its `metadata.opf` file a little at a time in the background, so after changing many books at once it can take a few minutes for all of them to reach the shelf.
- **Large libraries**: the shelf itself stays quick with tens of thousands of books (showing and sorting 100,000 takes about a third of a second). Each book is about three files in your vault (the book, its cover and `metadata.opf`), so a very large library mostly affects how long Obsidian takes to index the vault and how much there is to sync.
- The shelf reads each book's `metadata.opf`, not Calibre's database, so it never touches `metadata.db`.
- **A `#` in a book's title breaks links to it.** Calibre keeps `#` in folder and file names, and Obsidian can't link to a file whose path has one (it reads what follows as a heading). The book still shows, opens and gets a literature note, but the note's links to it won't work. Change the title in Calibre (e.g. "C Sharp in Depth") to fix it.

## Settings

- **Library folder**: the vault folder holding your Calibre library. Found for you if left blank.
- **Use the library Calibre has open**: for Show in Calibre (see above).
- **Notes folder**: where new literature notes go.
- **Template file**: the template for new notes; blank for the built-in one.
- **Open the note after creating it**.

All settings show up in Obsidian's settings search.

## Reporting problems and ideas

Open an [issue](https://github.com/LiveAQuietLife/obsidian-calibre-shelf/issues/new/choose): something isn't working, a question, or a suggestion. A made-up book title that shows the problem is as good as a real one, so there's no need to share anything private.

## Notes for reviewers

- **No network requests.** The only outside links are to Calibre's website (in Help and settings) and `calibre://` links to the Calibre desktop app.
- **Writes**: only literature notes (create, and replace the marked highlights section with `Vault.process`, plus `calibre-id` via `FileManager.processFrontMatter`) and the starter template when asked. Nothing in the Calibre library is ever written.
- **Vault-wide file lists**: `vault.getFiles()` runs only to find Calibre libraries (folders holding `metadata.db`), and `vault.getMarkdownFiles()` to match literature notes to books by their `calibre-id` or title. Neither reads any file's contents beyond the properties Obsidian has already cached.
- **Clipboard**: only when you ask. "Copy list" on the shelf, and "Copy link to book" and "Copy citation" in a book's menu, write text with `navigator.clipboard.writeText`. The plugin never reads the clipboard.
- **Desktop only** (`isDesktopOnly: true`). It uses Electron's `shell.openExternal` for `calibre://` links and `shell.openPath` for opening a book in the default app (it reports failures, so the user gets a notice when no app opens a format).
- **Undocumented Obsidian features**, each with a fallback:
  - `app.showInFolder(path)`: "Show in system explorer" in a book's menu (otherwise a notice).
  - `app.viewRegistry.getTypeByExtension(ext)`: whether some plugin can show an EPUB inside Obsidian (otherwise EPUBs open in the default app).
  - `app.vault.config.deleteUnlinkedAttachments`: when every attachment of a note being deleted is a library book, it's set to `"never"` in memory for the synchronous start of `promptForDeletion` (where Obsidian reads it) and put back before that call returns. It's never saved. This only skips the attachments dialog; if Obsidian ever reads the setting later, the dialog shows again and the `trashFile` guard below still keeps the book.
- **Wrapping `FileManager.promptForDeletion` and `FileManager.trashFile`** (`src/protect.js`). Both are public. While Obsidian deletes a note, `trashFile` skips files inside the Calibre library, so "Delete attachments when deleting files" can't remove a book from the library behind Calibre's back. The wrappers are removed on unload, and if another plugin has wrapped the same methods since, ours turns into a pass-through instead of breaking theirs.

## License

MIT
