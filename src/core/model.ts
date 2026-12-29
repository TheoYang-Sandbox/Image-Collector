export const limits = {
  file: 32 * 1024 * 1024,
  pixels: 24_000_000,
  request: 8500,
  screenshotGap: 550,
  archive: 128 * 1024 * 1024,
  export: 512 * 1024 * 1024,
};
export const labels = {
  inline: "Embedded data & blobs",
  svg: "Inline SVG",
  canvas: "Canvas bitmap",
  largest: "Largest declared variant",
  cache: "Same-origin cache",
  archive: "Page archive · experimental",
  original: "Original file",
  page: "Page request",
  pixels: "Decoded pixels",
  screenshot: "Viewport crops",
  tiles: "Stitched crops",
};
export type Method = keyof typeof labels;
export const methods = Object.keys(labels) as Method[];
export type Profile = { order: Method[]; disabled: Method[]; highlight: boolean };
export const defaults = (): Profile => ({
  order: [...methods],
  disabled: ["archive", "largest"],
  highlight: true,
});
export type Source = { url: string; kind: string; label: string; ordinal: number };
export type Candidate = Source & {
  el: Element;
  path?: number[];
  alternates: string[];
  x: number;
  y: number;
  id: string;
};
export type Collection = { id: string; name: string; created: number };
export type Run = {
  id: string;
  collection: string;
  page: string;
  title: string;
  created: number;
  count: number;
};
export type Details = { method: Method; width: number; height: number; warning?: string };
export type Entry = Source & {
  id: string;
  run: string;
  collection: string;
  index: number;
  included: boolean;
  error?: string;
  asset?: string;
  details?: Details;
  attempts?: string[];
};
export type Asset = { hash: string; blob: Blob };
export type Saved = Entry & { asset: string; details: Details };
export function isSaved(row: Entry): row is Saved {
  return Boolean(row.asset && row.details);
}
export function collapse(rows: Entry[]) {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (!r.asset) return true;
    if (seen.has(r.asset)) return false;
    seen.add(r.asset);
    return true;
  });
}
export function ordered<T extends { x: number; y: number; path?: number[] }>(rows: T[]) {
  return rows.sort((a, b) => {
    const left = a.path ?? [Math.round(a.y), a.x],
      right = b.path ?? [Math.round(b.y), b.x];
    for (let i = 0; i < Math.min(left.length, right.length); i++)
      if (left[i] !== right[i]) return left[i] - right[i];
    return left.length - right.length;
  });
}
export function inRange(y: number, start?: number, end?: number) {
  return y >= (start ?? -Infinity) && y <= (end ?? Infinity);
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function sample<T extends { kind: string; url: string }>(items: T[], n: number) {
  if (n >= items.length) return items;
  const picks = new Set<T>();
  const groups = new Set<string>();
  const choose = (v: T) => {
    if (picks.size < n) picks.add(v);
  };
  // Allocate half the budget to evenly spaced positions, then cover rarer sources.
  const steps = Math.max(2, Math.floor(n / 2));
  for (let i = 0; i < steps; i++) choose(items[Math.round((i * (items.length - 1)) / (steps - 1))]);
  for (const v of items) {
    const key = v.kind + "|" + v.url.split("/", 3)[2]?.slice(0, 128);
    if (!groups.has(key)) {
      groups.add(key);
      choose(v);
    }
  }
  for (const v of items) choose(v);
  return items.filter((v) => picks.has(v));
}
