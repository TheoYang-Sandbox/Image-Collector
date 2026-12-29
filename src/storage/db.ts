import { type DBSchema, openDB } from "idb";
import type { Asset, Collection, Details, Entry, Run, Source } from "../core/model";

interface Schema extends DBSchema {
  collections: { key: string; value: Collection };
  runs: { key: string; value: Run; indexes: { collection: string } };
  entries: {
    key: string;
    value: Entry;
    indexes: { collection: string; run: string; asset: string };
  };
  assets: { key: string; value: Asset };
}
const name = "pic-v2";
function open() {
  return openDB<Schema>(name, 1, {
    upgrade(db) {
      db.createObjectStore("collections", { keyPath: "id" });
      db.createObjectStore("runs", { keyPath: "id" }).createIndex("collection", "collection");
      const entries = db.createObjectStore("entries", { keyPath: "id" });
      for (const key of ["collection", "run", "asset"] as const) entries.createIndex(key, key);
      db.createObjectStore("assets", { keyPath: "hash" });
    },
  });
}
let connection: ReturnType<typeof open> | undefined;
export function database() {
  connection ??= open();
  return connection;
}
export async function collections() {
  if (!(await indexedDB.databases()).some((db) => db.name === name)) return [];
  return (await (await database()).getAll("collections")).sort((a, b) => b.created - a.created);
}
export async function createCollection(label: string) {
  const title = label.trim();
  if (!title || title.length > 96) throw Error("Use a name between 1 and 96 characters.");
  const row = { id: crypto.randomUUID(), name: title, created: Date.now() };
  await (await database()).add("collections", row);
  return row;
}
export async function begin(page: string, title: string, collection: string, items: Source[]) {
  const db = await database();
  const run: Run = {
    id: crypto.randomUUID(),
    collection,
    page,
    title,
    created: Date.now(),
    count: items.length,
  };
  const tx = db.transaction(["collections", "runs", "entries"], "readwrite");
  if (!(await tx.objectStore("collections").get(collection)))
    throw Error("Collection no longer exists.");
  const rows = items.map(
    (source, index): Entry => ({
      ...source,
      run: run.id,
      collection,
      id: crypto.randomUUID(),
      index,
      included: true,
    }),
  );
  await Promise.all([
    tx.objectStore("runs").add(run),
    ...rows.map((row) => tx.objectStore("entries").add(row)),
    tx.done,
  ]);
  return rows.map((row) => row.id);
}
async function digest(blob: Blob) {
  const data = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(data), (v) => v.toString(16).padStart(2, "0")).join("");
}
// A stored occurrence and its byte reference always commit in one transaction.
export async function checkpoint(
  page: string,
  id: string,
  attempts: string[],
  result?: { blob: Blob; details: Details },
  reuse?: string,
) {
  const hash = result ? await digest(result.blob) : undefined;
  const tx = (await database()).transaction(["assets", "entries", "runs"], "readwrite");
  const rows = tx.objectStore("entries"),
    assets = tx.objectStore("assets");
  const row = await rows.get(id);
  if (!row || (await tx.objectStore("runs").get(row.run))?.page !== page)
    throw Error("This capture is no longer available.");
  if (row.asset) return;
  row.attempts = attempts;
  if (reuse) {
    const previous = await rows.get(reuse);
    if (!previous?.asset || previous.run !== row.run || previous.url !== row.url)
      throw Error("Cannot reuse this saved item.");
    row.asset = previous.asset;
    row.details = previous.details;
    delete row.error;
  } else if (result && hash) {
    if (!(await assets.getKey(hash))) await assets.add({ hash, blob: result.blob });
    row.asset = hash;
    row.details = result.details;
    delete row.error;
  } else row.error = attempts.at(-1) || "No enabled method applies.";
  await rows.put(row);
  await tx.done;
}
export async function interrupted(page: string, collection: string) {
  const db = await database();
  const runs = (await db.getAllFromIndex("runs", "collection", collection))
    .filter((r) => r.page === page)
    .sort((a, b) => b.created - a.created);
  if (!runs.length) return [];
  return (await db.getAllFromIndex("entries", "run", runs[0].id))
    .filter((r) => !r.asset)
    .sort((a, b) => a.index - b.index);
}
export async function include(ids: string[], included: boolean) {
  const tx = (await database()).transaction("entries", "readwrite");
  await Promise.all(
    ids.map(async (id) => {
      const row = await tx.store.get(id);
      if (row) await tx.store.put({ ...row, included });
    }),
  );
  await tx.done;
}
export async function removeCollection(id: string) {
  const tx = (await database()).transaction(
    ["assets", "entries", "runs", "collections"],
    "readwrite",
  );
  const entries = tx.objectStore("entries"),
    runs = tx.objectStore("runs");
  const orphaned = new Set<string>();
  for (const row of await entries.index("collection").getAll(id)) {
    if (row.asset) orphaned.add(row.asset);
    await entries.delete(row.id);
  }
  for (const hash of orphaned)
    if (!(await entries.index("asset").getKey(hash))) await tx.objectStore("assets").delete(hash);
  for (const key of await runs.index("collection").getAllKeys(id)) await runs.delete(key);
  await tx.objectStore("collections").delete(id);
  await tx.done;
}
