import {
  type Candidate,
  type Entry,
  labels,
  type Method,
  message,
  type Profile,
  type Source,
  sample,
} from "../core/model";
import { rpc } from "../core/rpc";
import { rememberScroll, sleep } from "../discovery/dom";
import { Screens } from "./screen";
import { registry, verify } from "./strategies";
export type Score = {
  method: Method;
  tried: number;
  success: Set<string>;
  ms: number;
  warning: number;
  error: string;
  preview?: string;
  size?: string;
};
type Config = {
  items: Candidate[];
  profile: Profile;
  signal: AbortSignal;
  host: HTMLElement;
  collection: string;
  testSize?: number;
  retry?: boolean;
  status: (text: string) => void;
  focus: (c?: Candidate) => void;
  outcome: (item: Candidate, ok: boolean) => void;
};
export function source(c: Candidate): Source {
  return {
    kind: c.kind,
    url: c.url.startsWith("data:") ? "inline" : c.url.slice(0, 8192),
    label: c.label,
    ordinal: c.ordinal,
  };
}
export function recommend(scores: Score[]) {
  const covered = new Set<string>(),
    order: Method[] = [];
  const left = scores.slice();
  while (left.length) {
    const gain = (s: Score) => [...s.success].filter((id) => !covered.has(id)).length;
    left.sort((a, b) => gain(b) - gain(a));
    const row = left.shift()!;
    if (!gain(row)) break;
    order.push(row.method);
    for (const id of row.success) covered.add(id);
  }
  return order;
}
function match(items: Candidate[], pending: Entry[]) {
  const byOrdinal = new Map(items.map((c) => [c.ordinal, c]));
  return pending.map((row) => {
    const item = byOrdinal.get(row.ordinal);
    if (!item || source(item).url !== row.url || item.kind !== row.kind || item.label !== row.label)
      throw Error("Page or selection changed. Rescan and start a new capture.");
    return item;
  });
}
async function preview(data: string) {
  const img = new Image();
  img.src = data;
  await img.decode();
  const canvas = document.createElement("canvas");
  const scale = 110 / Math.max(img.width, img.height);
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL();
}
export async function run(config: Config) {
  const { host, profile, signal, collection, testSize, status } = config;
  const enabled = profile.order.filter((m) => !profile.disabled.includes(m));
  if (!enabled.length) throw Error("Enable a capture method.");
  const restore = rememberScroll(host);
  const shots = new Screens(
    (on) => host.style.setProperty("visibility", on ? "hidden" : "visible", "important"),
    signal,
  );
  const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const scores: Score[] = [];
  let items = config.items,
    ids: string[] = [];
  if (testSize) items = sample(items, testSize);
  else if (config.retry) {
    const pending = await rpc("recover", { collection });
    if (!pending.length) throw Error("No gaps in the latest capture of this page.");
    items = match(items, pending);
    ids = pending.map((row) => row.id);
  } else {
    signal.throwIfAborted();
    ids = await rpc("begin", {
      collection,
      items: items.map(source),
      title: document.title.slice(0, 300),
    });
  }
  const saved = new Set<string>();
  const jobs = items.map((item, i) => ({ item, id: ids[i], attempts: [] as string[] }));
  async function pass(method: Method, recovery = false) {
    signal.throwIfAborted();
    const strategy = registry[method];
    const todo = jobs.filter(
      (j) => (testSize || !saved.has(j.item.id)) && strategy.applies(j.item),
    );
    // Reuse verified URL resources within this run only. Rendered crops remain per-element.
    const reusable = !testSize && ["original", "cache", "archive", "inline"].includes(method);
    const copies = new Map<string, string>();
    const group = todo.map((j) => j.item);
    const score: Score = {
      method,
      tried: todo.length,
      success: new Set(),
      ms: 0,
      warning: 0,
      error: "",
    };
    if (!recovery) scores.push(score);
    for (const [index, job] of todo.entries()) {
      signal.throwIfAborted();
      const { item, attempts } = job;
      status(
        `${testSize ? "Assessing" : recovery ? "Recovering" : "Capturing"} · ${labels[method]} · ${index + 1} / ${todo.length}`,
      );
      if (profile.highlight) config.focus(item);
      const reuse = copies.get(item.url);
      if (reuse) {
        await rpc("save", { id: job.id, reuse, attempts });
        saved.add(item.id);
        config.outcome(item, true);
        continue;
      }
      const start = performance.now();
      let verified: Awaited<ReturnType<typeof verify>> | undefined;
      try {
        const blob = await strategy.get(item, { shots, group, token, signal });
        verified = await verify(blob);
      } catch (e) {
        score.error = message(e).slice(0, 180);
        attempts.push(`${labels[method]} — ${score.error}`);
      } finally {
        score.ms += performance.now() - start;
      }
      signal.throwIfAborted();
      if (!verified) continue;
      const { data, ...dimensions } = verified;
      if (testSize) {
        if (!score.preview) {
          score.preview = await preview(data);
          score.size = `${dimensions.width} × ${dimensions.height}`;
        }
      } else {
        await rpc("save", { id: job.id, data, details: { method, ...dimensions }, attempts });
        if (reusable) copies.set(item.url, job.id);
        config.outcome(item, true);
      }
      if (dimensions.warning) score.warning++;
      score.success.add(item.id);
      saved.add(item.id);
    }
    shots.reset();
  }
  try {
    for (const method of enabled) await pass(method);
    if (!testSize && saved.size < items.length) {
      await sleep(400);
      for (const method of enabled.filter((m) =>
        ["pixels", "canvas", "screenshot", "tiles"].includes(m),
      ))
        await pass(method, true);
      for (const job of jobs)
        if (!saved.has(job.item.id)) {
          signal.throwIfAborted();
          await rpc("save", { id: job.id, attempts: job.attempts });
          config.outcome(job.item, false);
        }
    }
    return { scores, total: items.length, saved: saved.size };
  } finally {
    shots.reset();
    if (enabled.includes("archive")) await rpc("release", { token }).catch(() => {});
    config.focus();
    restore();
  }
}
