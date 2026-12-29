import type { Candidate } from "../core/model";
import { rpc } from "../core/rpc";
import { ancestors, bounds, hit, parent, sameBox, settle, sleep, viewport } from "../discovery/dom";
import { bitmapCanvas, png } from "./bytes";
export type Hide = (hidden: boolean) => void;
function guard(el: Element, r: DOMRect, area = false) {
  if (area) return;
  if (!el.isConnected || getComputedStyle(el).visibility !== "visible")
    throw Error("Target hidden");
  const chain = [...ancestors(parent(el))];
  if ([el, ...chain].some((n) => getComputedStyle(n).opacity === "0"))
    throw Error("Invisible target");
  for (const a of chain) {
    if (a === document.scrollingElement) continue;
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(a).overflow) || a.localName === "iframe") {
      const b = bounds(a);
      if (
        r.left < b.left - 0.5 ||
        r.right > b.right + 0.5 ||
        r.top < b.top - 0.5 ||
        r.bottom > b.bottom + 0.5
      )
        throw Error("Clipped by panel");
    }
  }
  for (const dx of [0.06, 0.5, 0.94])
    for (const dy of [0.06, 0.5, 0.94]) {
      const onTop = hit(r.x + dx * r.width, r.y + dy * r.height);
      if (
        !onTop ||
        !(
          onTop === el ||
          el.contains(onTop) ||
          ((getComputedStyle(el).pointerEvents === "none" || onTop.localName === "iframe") &&
            chain.includes(onTop))
        )
      )
        throw Error("Target covered");
    }
}
function fits(r: DOMRect) {
  return (
    r.x >= 0 &&
    r.y >= 0 &&
    r.right <= innerWidth &&
    r.bottom <= innerHeight &&
    r.width >= 1 &&
    r.height >= 1
  );
}
export function checkSource(item: Candidate) {
  if (!item.el.isConnected) throw Error("Element replaced");
  if (item.kind === "Image" && item.el.localName === "img") {
    const img = item.el as HTMLImageElement;
    if (!img.complete || !img.naturalWidth) throw Error("Image did not load");
    if ((img.currentSrc || img.src) !== item.url) throw Error("Source changed");
  }
}
export class Screens {
  constructor(
    private hide: Hide,
    private signal: AbortSignal,
  ) {}
  // A shot may be reused only for candidates that were stable when it was taken.
  private frame?: { view: string; bitmap: ImageBitmap; boxes: Map<Element, DOMRect> };
  reset() {
    this.frame?.bitmap.close();
    this.frame = undefined;
  }
  private async take(el: Element, group: Candidate[]) {
    const view = viewport(),
      key = JSON.stringify(view);
    const before = this.frame?.boxes.get(el);
    if (this.frame && before && this.frame.view === key && sameBox(before, bounds(el)))
      return this.frame.bitmap;
    this.reset();
    const boxes = new Map<Element, DOMRect>();
    for (const target of group) {
      const box = bounds(target.el);
      if (fits(box)) boxes.set(target.el, box);
    }
    this.signal.throwIfAborted();
    const data = await rpc("screen", { view });
    const bitmap = await createImageBitmap(await (await fetch(data)).blob());
    this.frame = { view: key, bitmap, boxes };
    if (JSON.stringify(viewport()) !== key) throw Error("Page moved");
    return bitmap;
  }
  async crop(item: Candidate, group: Candidate[] = [], area?: DOMRect) {
    const el = item.el;
    let center = !fits(bounds(el));
    if (!center && !area) {
      try {
        guard(el, bounds(el));
      } catch {
        center = true;
      }
    }
    if (!area && center) {
      this.reset();
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      await settle(this.signal);
    }
    if (!area) checkSource(item);
    const rect = area || bounds(el);
    if (!fits(rect)) throw Error("Does not fit viewport");
    this.hide(true);
    try {
      if (!this.frame) await sleep(70);
      guard(el, rect, !!area);
      const shot = await this.take(el, group);
      if (!area) {
        checkSource(item);
        guard(el, rect);
        if (!sameBox(bounds(el), rect)) throw Error("Layout shifted");
      }
      const sx = shot.width / innerWidth,
        sy = shot.height / innerHeight;
      const x = Math.round(rect.x * sx),
        y = Math.round(rect.y * sy);
      const w = Math.round(rect.right * sx) - x,
        h = Math.round(rect.bottom * sy) - y;
      const canvas = bitmapCanvas(w, h);
      canvas.getContext("2d")!.drawImage(shot, x, y, w, h, 0, 0, w, h);
      return await png(canvas);
    } finally {
      this.hide(false);
    }
  }
  async stitch(item: Candidate) {
    const el = item.el;
    const initial = bounds(el);
    if (initial.width <= innerWidth && initial.height <= innerHeight)
      throw Error("Fits in viewport");
    if (
      [...ancestors(parent(el))].some(
        (n) =>
          n !== document.scrollingElement &&
          n.scrollHeight > n.clientHeight &&
          /auto|scroll/.test(getComputedStyle(n).overflow),
      )
    )
      throw Error("Nested stitching unavailable");
    const startX = initial.x + scrollX,
      startY = initial.y + scrollY;
    let canvas: HTMLCanvasElement | undefined,
      sx = 1,
      sy = 1;
    this.hide(true);
    try {
      for (let y = 0; y < initial.height; ) {
        let nextY = initial.height;
        for (let x = 0; x < initial.width; ) {
          this.reset();
          window.scrollTo({
            top: Math.max(0, startY + y - 64),
            left: Math.max(0, startX + x - 16),
            behavior: "instant",
          });
          await settle(this.signal);
          checkSource(item);
          const r = bounds(el);
          if (
            !sameBox(
              initial,
              new DOMRect(
                r.x + scrollX - startX + initial.x,
                r.y + scrollY - startY + initial.y,
                r.width,
                r.height,
              ),
            )
          )
            throw Error("Layout shifted");
          const w = Math.min(innerWidth - r.x - x, initial.width - x),
            h = Math.min(innerHeight - r.y - y, initial.height - y);
          const part = new DOMRect(r.x + x, r.y + y, w, h);
          if (!fits(part)) throw Error("Tile unreachable");
          guard(el, part);
          const shot = await this.take(el, []);
          if (!sameBox(bounds(el), r)) throw Error("Tile moved");
          if (!canvas) {
            sx = shot.width / innerWidth;
            sy = shot.height / innerHeight;
            canvas = bitmapCanvas(Math.round(initial.width * sx), Math.round(initial.height * sy));
          }
          const dx = Math.round(x * sx),
            dy = Math.round(y * sy),
            dw = Math.round((x + w) * sx) - dx,
            dh = Math.round((y + h) * sy) - dy;
          canvas
            .getContext("2d")!
            .drawImage(
              shot,
              Math.round(part.x * sx),
              Math.round(part.y * sy),
              dw,
              dh,
              dx,
              dy,
              dw,
              dh,
            );
          x += w;
          nextY = Math.min(nextY, y + h);
        }
        y = nextY;
      }
      if (!canvas) throw Error("No tiles");
      return await png(canvas);
    } finally {
      this.reset();
      this.hide(false);
    }
  }
}
