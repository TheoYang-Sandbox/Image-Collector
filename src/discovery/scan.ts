import { type Candidate, ordered } from "../core/model";
import {
  ancestors,
  bounds,
  elements,
  parent,
  position,
  rememberScroll,
  scrollable,
  settle,
  sleep,
} from "./dom";

type Status = (text: string) => void;
function resolve(raw: string | null, el: Element) {
  if (!raw?.trim() || raw.trim().startsWith("#")) return "";
  try {
    const u = new URL(raw.trim(), el.baseURI);
    if (/^(https?:|blob:|data:image\/)/i.test(u.href)) return u.href;
  } catch {}
  return "";
}
export function sources(el: Element) {
  const result: { kind: string; url: string; alternates: string[] }[] = [];
  function add(kind: string, raw: string | null, alternates: string[] = []) {
    const url = resolve(raw, el);
    if (url || kind === "Canvas" || kind === "SVG") result.push({ kind, url, alternates });
  }
  if (el.localName === "img" || (el.localName === "input" && el.getAttribute("type") === "image")) {
    const image = el as HTMLImageElement;
    const opts: Element[] = [];
    if (el.parentElement?.localName === "picture")
      opts.push(...el.parentElement.querySelectorAll("source"));
    opts.push(el);
    const variants = opts
      .filter(
        (node) => !node.getAttribute("media") || matchMedia(node.getAttribute("media")!).matches,
      )
      .flatMap((node) =>
        ["srcset", "data-srcset", "data-lazy-srcset", "data-original-srcset"].flatMap((key) =>
          [
            ...(node.getAttribute(key) || "").matchAll(
              /(?:^|,)\s*([^\s,]+)(?:\s+([\d.]+)(w|x))?\s*(?=,|$)/g,
            ),
          ].map((m) => ({
            src: resolve(m[1], el),
            size: Number(m[2] || 1) * (m[3] === "w" ? 1 : image.width),
          })),
        ),
      )
      .sort((a, b) => b.size - a.size)
      .map((v) => v.src);
    const lazy = ["data-original", "data-src", "data-lazy-src", "data-original-src"]
      .map((k) => resolve(el.getAttribute(k), el))
      .filter(Boolean);
    const link = el.closest("a[href]")?.getAttribute("href") || "";
    if (/\.(?:jpe?g|webp|png|avif|gif|svg)(?:[?#]|$)/i.test(link))
      variants.unshift(resolve(link, el));
    const active = resolve(image.currentSrc || el.getAttribute("src"), el);
    const url =
      lazy.length && (!active || image.naturalWidth <= 1) ? lazy[0] : active || variants[0];
    add(
      "Image",
      url,
      [...new Set([...variants, ...lazy, active])].filter((u) => u && u !== url),
    );
  } else if (el.localName === "canvas") add("Canvas", "");
  else if (el.localName === "video") add("Poster", el.getAttribute("poster"));
  else if (el.localName === "svg" && !el.parentElement?.closest("svg")) add("SVG", "");
  else if (el.localName === "image")
    add("SVG image", el.getAttribute("href") || el.getAttribute("xlink:href"));
  for (const pseudo of [null, "::before", "::after"]) {
    const style = getComputedStyle(el, pseudo);
    if (pseudo && ["none", "normal"].includes(style.content)) continue;
    for (const property of [
      "background-image",
      "border-image-source",
      "list-style-image",
      "mask-image",
      "content",
    ]) {
      const value = style.getPropertyValue(property);
      for (const match of value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
        add(`CSS ${property}${pseudo || ""}`, match[1] ?? match[2] ?? match[3]);
      }
    }
  }
  return result;
}
async function sweep(root: Element, up: boolean, signal: AbortSignal, status: Status) {
  const move = (top: number) => root.scrollTo({ top, behavior: "instant" });
  move(up ? root.scrollHeight : 0);
  for (;;) {
    signal.throwIfAborted();
    if (!root.isConnected || !root.clientHeight) return;
    await settle(signal);
    const max = root.scrollHeight - root.clientHeight;
    const here = root.scrollTop;
    status(
      (up ? "Checking upward" : "Preparing page") +
        " · " +
        Math.round((100 * (up ? max - here : here)) / Math.max(1, max)) +
        "%",
    );
    if (up ? here <= 1 : here >= max - 1) {
      if (!up) {
        await sleep(300);
        if (root.scrollHeight - root.clientHeight > here + 1) continue;
      }
      break;
    }
    const delta = Math.max(1, Math.floor(root.clientHeight * 0.7));
    move(up ? here - delta : here + delta);
    if (Math.abs(root.scrollTop - here) < 0.5) {
      move(up ? 0 : max);
      if (Math.abs(root.scrollTop - here) < 0.5)
        throw Error("Scrolling stalled. Check the page and scan again.");
    }
  }
}
export async function discover(host: Element, signal: AbortSignal, status: Status) {
  const restore = rememberScroll(host);
  const doc = document.scrollingElement || document.documentElement;
  try {
    await sweep(doc, false, signal, status);
    const seen = new Set<Element>([doc]);
    for (;;) {
      const panels = [...elements(document, host)].filter((el) => !seen.has(el) && scrollable(el));
      if (!panels.length) break;
      for (const panel of panels) {
        seen.add(panel);
        panel.scrollIntoView({ block: "center", behavior: "instant" });
        await sweep(panel, false, signal, status);
        await sweep(panel, true, signal, status);
      }
    }
    await sweep(doc, true, signal, status);
    status("Indexing image positions…");
    const rows: Candidate[] = [];
    let i = 0;
    for (const el of elements(document, host)) {
      if (++i % 200 === 0) {
        await sleep(0);
        signal.throwIfAborted();
      }
      const items = sources(el);
      if (!items.length) continue;
      const point = position(el);
      const path = [Math.round(point.y), point.x];
      for (const p of ancestors(parent(el))) {
        if (p !== doc && seen.has(p)) {
          const pos = position(p);
          path.unshift(Math.round(pos.y), pos.x);
        }
      }
      const label = (
        el.getAttribute("alt") ||
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        ""
      ).slice(0, 200);
      for (const s of items)
        rows.push({ ...s, ...point, path, el, label, ordinal: 0, id: String(rows.length) });
    }
    return ordered(rows).map((v, i) => ({ ...v, ordinal: i + 1 }));
  } finally {
    restore();
  }
}
export type Anchor = { el: Element | null; offset: number; y: number };
export function anchor(el: Element | null, y: number): Anchor {
  return { el, offset: el ? y - bounds(el).top : 0, y: y + scrollY };
}
export function coordinate(a?: Anchor) {
  if (!a) return;
  return a.el?.isConnected ? bounds(a.el).top + scrollY + a.offset : a.y;
}
