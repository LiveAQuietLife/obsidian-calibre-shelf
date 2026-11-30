// Calibre Shelf — filters.js

function yearLabel(v) {
  let m;
  if ((m = v.match(/^-(\d{4})$/))) return `Before ${+m[1] + 1}`;
  if ((m = v.match(/^(\d{3})0-\d{3}9$/))) return `${m[1]}0s`;
  return v;
}

/** The filter dropdowns, left to right. */
const FILTERS = [
  {
    kind: "list", field: "format", label: "Format", plural: "Formats", limit: 20, values: (b) => [...new Set(b.formats)],
    // An extra choice at the top of the Format list
    extra: { field: "convert", value: "yes", label: "Needs converting (no EPUB or PDF)", short: "Needs converting" },
  },
  { kind: "list", field: "tag", label: "Tag", plural: "Tags", limit: 60, values: (b) => b.tags },
  { kind: "list", field: "author", label: "Author", plural: "Authors", limit: 60, values: (b) => b.authors },
  { kind: "list", field: "publisher", label: "Publisher", plural: "Publishers", limit: 30, values: (b) => (b.publisher ? [b.publisher] : []) },
  {
    kind: "choice", field: "year", label: "Published", anyLabel: "Any year", display: yearLabel,
    options: (books) => {
      const decades = [...new Set(books.filter((b) => b.year >= 1900).map((b) => Math.floor(b.year / 10) * 10))].sort((a, b) => b - a);
      const opts = decades.map((d) => { const v = `${d}-${d + 9}`; return { label: yearLabel(v), value: v }; });
      if (books.some((b) => b.year && b.year < 1900)) opts.push({ label: "Before 1900", value: "-1899" });
      return opts;
    },
  },
  {
    kind: "choice", field: "rating", label: "Rating", anyLabel: "Any rating",
    display: (v) => (v === "5" ? "★★★★★" : `${v}★ & up`),
    options: () => [5, 4, 3, 2, 1].map((n) => ({ label: n === 5 ? "★★★★★" : `${"★".repeat(n)} & up`, value: String(n) })),
  },
  {
    kind: "choice", field: "note", label: "Note", anyLabel: "With or without a note",
    display: (v) => (v === "yes" ? "Has note" : "No note yet"),
    options: () => [{ label: "Has a literature note", value: "yes" }, { label: "No note yet", value: "no" }],
  },
];

// Dropdowns for Calibre custom columns, set by the plugin after each load (see setCustomFilters).
let CUSTOM = [];

/** Columns worth a dropdown: ones people sort books into, with at least one value in the library. */
const FILTERABLE = new Set(["text", "enumeration", "series", "bool", "int", "float", "rating"]);

/** cols: [{ label, field, name, datatype, multiple }] */
function setCustomFilters(cols) {
  CUSTOM = cols.filter((c) => FILTERABLE.has(c.datatype) && c.label !== "pages").map((c) => ({
    kind: "list", field: c.field, label: c.name, plural: c.name, limit: 60, custom: true,
    hint: c.multiple ? "Books must have every checked value" : "Books matching any checked value",
    values: (b) => (b.custom[c.label] ? b.custom[c.label].values : []),
  }));
}

/** Every dropdown, left to right: Format, Tag, Author, Publisher, your Calibre columns, Published, Rating, Note. */
function allFilters() {
  const i = FILTERS.findIndex((d) => d.field === "year");
  return [...FILTERS.slice(0, i), ...CUSTOM, ...FILTERS.slice(i)];
}

export { yearLabel, FILTERS, setCustomFilters, allFilters };
