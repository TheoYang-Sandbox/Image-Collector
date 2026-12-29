import {
  type Collection,
  collapse,
  type Entry,
  isSaved,
  labels,
  message,
  type Run,
} from "./core/model";
import { collections, createCollection, database, include, removeCollection } from "./storage/db";
import { archive, download, safeName } from "./storage/export";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <T extends keyof HTMLElementTagNameMap>(name: T, text?: string) => {
  const node = document.createElement(name);
  if (text) node.textContent = text;
  return node;
};
const grid = get("grid"),
  runs = get<HTMLSelectElement>("runs"),
  search = get<HTMLInputElement>("search"),
  view = get<HTMLSelectElement>("view");
const editor = get<HTMLDialogElement>("editor"),
  preview = get<HTMLDialogElement>("preview"),
  nameInput = editor.querySelector("input")!;
const out = get<HTMLButtonElement>("download");
const selected = new Set<string>();
let current: Collection | undefined,
  entries: Entry[] = [],
  pages = new Map<string, Run>(),
  shown: Entry[] = [],
  collapsed = false,
  limit = 96,
  busy = false;
let revision = 0;
function status(s: string) {
  get("status").textContent = s;
}
function guard(fn: () => Promise<void>) {
  return () => void fn().catch((e) => status(message(e)));
}
function nameOf(r: Entry) {
  let name = "";
  try {
    name = decodeURIComponent(new URL(r.url).pathname.split("/").pop() || "");
  } catch {}
  return r.label || name || r.kind;
}
function matching() {
  const term = search.value.toLowerCase().trim();
  return entries.filter(
    (e) =>
      (!runs.value || runs.value === e.run) &&
      (view.value === "all" ||
        (view.value === "missing" ? !e.asset : e.included === (view.value === "included"))) &&
      (!term ||
        [e.label, e.kind, e.url, pages.get(e.run)?.title].join(" ").toLowerCase().includes(term)),
  );
}
function toExport() {
  return entries.filter((e) => (selected.size ? selected.has(e.id) : e.included)).filter(isSaved);
}
function controls() {
  const count = toExport().length;
  out.disabled = busy || !count;
  if (!busy)
    out.textContent = selected.size ? `Export selected (${count})` : `Export included (${count})`;
  get("matches").textContent =
    `${shown.length} shown${selected.size ? ` · ${selected.size} selected` : ""}`;
  for (const id of ["clear", "exclude", "restore"])
    get<HTMLButtonElement>(id).disabled = !selected.size;
  for (const id of ["log", "all"]) get<HTMLButtonElement>(id).disabled = !entries.length;
}
async function populate(img: HTMLImageElement) {
  const hash = img.dataset.hash;
  if (!hash) return;
  const asset = await (await database()).get("assets", hash);
  if (!img.isConnected) return;
  if (!asset) {
    img.alt = "Missing local file";
    return;
  }
  const link = URL.createObjectURL(asset.blob);
  img.onload = img.onerror = () => URL.revokeObjectURL(link);
  img.src = link;
}
const observer = new IntersectionObserver(
  (list) => {
    for (const v of list)
      if (v.isIntersecting) {
        observer.unobserve(v.target);
        void populate(v.target as HTMLImageElement).catch((e) => status(message(e)));
      }
  },
  { rootMargin: "280px" },
);
function image(r: Entry) {
  const img = el("img");
  img.alt = nameOf(r);
  img.dataset.hash = r.asset;
  img.draggable = false;
  observer.observe(img);
  return img;
}
function detail(row: Entry) {
  const page = pages.get(row.run)!;
  const photo = get("photo");
  photo.replaceChildren();
  if (row.asset) photo.append(image(row));
  preview.querySelector("h2")!.textContent = nameOf(row);
  preview.querySelector("p")!.textContent = [
    `${page.title} · ${new Date(page.created).toLocaleString()}`,
    `Page position ${row.ordinal} · ${row.kind}`,
    row.details
      ? `${labels[row.details.method]} · ${row.details.width} × ${row.details.height} px`
      : `Unresolved · ${row.error || "Interrupted"}`,
    row.details?.warning,
    ...(row.attempts || []),
  ]
    .filter(Boolean)
    .join("\n");
  const link = preview.querySelector("a")!;
  link.hidden = !/^https?:/.test(page.page);
  if (!link.hidden) link.href = page.page;
  preview.showModal();
}
async function change(ids: string[], value: boolean) {
  await include(ids, value);
  const set = new Set(ids);
  for (const row of entries) if (set.has(row.id)) row.included = value;
  selected.clear();
  render();
}
function card(row: Entry, count: number) {
  const article = el("article"),
    check = el("input"),
    tile = el("button"),
    meta = el("div"),
    info = el("div");
  check.type = "checkbox";
  check.checked = selected.has(row.id);
  check.ariaLabel = `Select ${nameOf(row)}`;
  check.onchange = () => {
    if (check.checked) selected.add(row.id);
    else selected.delete(row.id);
    controls();
  };
  tile.className = "tile";
  tile.ariaLabel = `Inspect ${nameOf(row)}`;
  if (row.asset) tile.append(image(row));
  else tile.textContent = row.error ? "Unresolved" : "Interrupted";
  tile.onclick = () => detail(row);
  article.append(check, tile);
  if (count > 1 && collapsed)
    article.append(Object.assign(el("span", `${count} copies`), { className: "badge" }));
  meta.className = "meta";
  const title = el("b", nameOf(row));
  title.title = nameOf(row);
  info.append(
    title,
    el(
      "small",
      row.details
        ? `${row.details.width} × ${row.details.height} · ${labels[row.details.method]}`
        : row.error || "Retry from the source page",
    ),
  );
  const remove = el("button", row.included ? "Remove" : "Restore");
  remove.onclick = guard(() => change([row.id], !row.included));
  meta.append(info, remove);
  article.append(meta);
  return article;
}
function render() {
  const matches = matching();
  shown = collapsed ? collapse(matches) : matches;
  const counts = new Map<string, number>();
  for (const row of matches) if (row.asset) counts.set(row.asset, (counts.get(row.asset) || 0) + 1);
  const saved = entries.filter(isSaved).length;
  get("stats").textContent =
    `${entries.length} occurrences · ${saved} saved · ${entries.length - saved} unresolved`;
  get("more").hidden = limit >= shown.length;
  get("empty").hidden = shown.length > 0;
  get("empty").querySelector("h2")!.textContent = entries.length
    ? "No matching images"
    : "Your collection starts here";
  get("empty").querySelector("p")!.textContent = entries.length
    ? "Change the filters or choose another page."
    : "Open a website and click the extension icon. Scan, choose a range, then capture.";
  observer.disconnect();
  grid.replaceChildren(
    ...shown.slice(0, limit).map((r) => card(r, counts.get(r.asset || "") || 1)),
  );
  controls();
}
function filter() {
  limit = 96;
  selected.clear();
  render();
}
async function load() {
  const token = ++revision;
  const list = await collections();
  const folder = list.find((v) => v.id === location.hash.slice(1)) || list[0];
  const db = await database();
  const records = folder ? await db.getAllFromIndex("runs", "collection", folder.id) : [];
  const rows = folder ? await db.getAllFromIndex("entries", "collection", folder.id) : [];
  if (token !== revision) return;
  const same = folder?.id === current?.id;
  current = folder;
  if (!same) {
    search.value = "";
    view.value = "included";
    status("");
    selected.clear();
    limit = 96;
  }
  document.querySelector("nav")!.replaceChildren(
    ...list.map((v) => {
      const b = el("button");
      b.append(el("span", v.name));
      b.className = v.id === folder?.id ? "on" : "";
      b.onclick = () => {
        location.hash = v.id;
      };
      return b;
    }),
  );
  document.querySelector("h1")!.textContent = folder?.name || "Saved images";
  get("manage").hidden = !folder;
  pages = new Map(records.sort((a, b) => a.created - b.created).map((r) => [r.id, r]));
  const index = new Map([...pages.keys()].map((key, i) => [key, i]));
  entries = rows.sort((a, b) => index.get(a.run)! - index.get(b.run)! || a.index - b.index);
  const prev = runs.value;
  runs.replaceChildren(
    new Option("All pages", ""),
    ...records.map((r) => new Option(`${r.title} · ${new Date(r.created).toLocaleString()}`, r.id)),
  );
  if (pages.has(prev)) runs.value = prev;
  render();
}
function edit(create: boolean) {
  editor.querySelector("h2")!.textContent = create ? "New collection" : "Manage collection";
  nameInput.value = create ? "" : current?.name || "";
  get("delete").hidden = create;
  editor.showModal();
  nameInput.focus();
}
get("create").onclick = () => edit(true);
get("manage").onclick = () => edit(false);
get("cancel").onclick = () => editor.close();
editor.querySelector("form")!.onsubmit = (e) => {
  e.preventDefault();
  guard(async () => {
    const name = nameInput.value.trim();
    if (!name) return;
    if (get("delete").hidden) location.hash = (await createCollection(name)).id;
    else if (current) await (await database()).put("collections", { ...current, name });
    editor.close();
    await load();
  })();
};
get("delete").onclick = guard(async () => {
  if (!current || !confirm(`Delete “${current.name}” and all its entries permanently?`)) return;
  await removeCollection(current.id);
  editor.close();
  location.hash = "";
  await load();
});
get("close").onclick = () => preview.close();
get("collapse").onclick = () => {
  collapsed = !collapsed;
  get("collapse").setAttribute("aria-pressed", String(collapsed));
  filter();
};
get("all").onclick = () => {
  for (const r of shown) selected.add(r.id);
  render();
};
get("clear").onclick = () => {
  selected.clear();
  render();
};
get("exclude").onclick = guard(() => change([...selected], false));
get("restore").onclick = guard(() => change([...selected], true));
get("more").onclick = () => {
  limit += 96;
  render();
};
get("log").onclick = () =>
  download(
    new Blob([JSON.stringify({ pages: [...pages.values()], entries }, null, 2)], {
      type: "application/json",
    }),
    "capture-log.json",
  );
out.onclick = guard(async () => {
  if (busy || !current) return;
  const rows = toExport(),
    name = safeName(current.name);
  busy = true;
  controls();
  try {
    const file = await archive(rows, (n) => {
      out.textContent = `Preparing ${n} / ${rows.length}`;
    });
    download(file, `${name}.zip`);
    status(`${rows.length} saved images packaged in page order.`);
  } finally {
    busy = false;
    controls();
  }
});
search.oninput = filter;
runs.onchange = filter;
view.onchange = filter;
const permission: chrome.permissions.Permissions = { permissions: ["pageCapture"] };
async function permissions() {
  const allowed = await chrome.permissions.contains(permission);
  get("permission").textContent = allowed ? "Disable archives" : "Enable archives";
  get("permission").onclick = guard(async () => {
    if (allowed) await chrome.permissions.remove(permission);
    else await chrome.permissions.request(permission);
    await permissions();
  });
}
window.addEventListener("hashchange", guard(load));
window.addEventListener("focus", () => {
  if (!editor.open && !preview.open && !busy) guard(load)();
});
guard(permissions)();
guard(load)();
