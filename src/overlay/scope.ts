import { type Candidate, inRange } from "../core/model";
import { ancestors, bounds, hit } from "../discovery/dom";
import { type Anchor, anchor, coordinate } from "../discovery/scan";
import type { View } from "./view";

type Mode = "range" | "select" | "container" | "area";
const tools: Mode[] = ["range", "select", "container", "area"];
function box(node: HTMLElement, r: DOMRect) {
  Object.assign(node.style, {
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  });
}
export class Scope {
  items: Candidate[] = [];
  results = new Map<string, boolean>();
  focus?: Candidate;
  mode?: Mode;
  private start?: Anchor;
  private end?: Anchor;
  private region?: DOMRect;
  private container?: Element;
  private excluded = new Set<string>();
  private drawing?: { x: number; y: number };
  private handle?: "start" | "end";
  private frame = 0;
  constructor(
    private view: View,
    private status: (s: string) => void,
    private captureArea: (r: DOMRect) => void,
    signal: AbortSignal,
  ) {
    const { get } = view;
    const surface = get("surface");
    surface.addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey || this.mode === "area") return;
        for (const p of ancestors(this.under(e))) {
          if (p === document.scrollingElement) break;
          if (
            p.scrollHeight <= p.clientHeight ||
            !/auto|scroll/.test(getComputedStyle(p).overflowY)
          )
            continue;
          const y = p.scrollTop;
          p.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
          if (p.scrollTop !== y) {
            e.preventDefault();
            this.refresh();
            break;
          }
        }
      },
      { passive: false },
    );
    for (const name of tools)
      get(name).onclick = () => this.tool(name === this.mode ? undefined : name);
    get("clear").onclick = () => this.clear();
    for (const side of ["start", "end"] as const) {
      const b = get(side).querySelector("button")!;
      b.onpointerdown = (e) => {
        e.preventDefault();
        this.handle = side;
        b.setPointerCapture(e.pointerId);
      };
      b.onpointermove = (e) => {
        if (this.handle === side) this.setFlag(side, e);
      };
      b.onlostpointercapture = () => {
        this.handle = undefined;
      };
    }
    surface.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (this.mode === "area") {
        this.drawing = { x: e.clientX, y: e.clientY };
        surface.setPointerCapture(e.pointerId);
      }
    };
    surface.onpointermove = (e) => {
      const ghost = get("ghost");
      if (this.mode === "range") {
        get("guide").hidden = false;
        get("guide").style.top = `${e.clientY}px`;
      }
      if (this.mode === "area" && this.drawing) {
        const { x, y } = this.drawing;
        this.region = new DOMRect(
          Math.min(x, e.clientX),
          Math.min(y, e.clientY),
          Math.abs(e.clientX - x),
          Math.abs(e.clientY - y),
        );
        ghost.hidden = false;
        box(ghost, this.region);
      } else if (this.mode === "container") {
        const el = this.under(e);
        if (el) {
          ghost.hidden = false;
          box(ghost, bounds(el));
        }
      }
    };
    surface.onpointerup = (e) => {
      if (e.button !== 0) return;
      if (this.mode === "area") {
        const r = this.region;
        this.tool();
        if (r && r.width >= 3 && r.height >= 3) this.captureArea(r);
      } else if (this.mode === "range") {
        if (!this.start || this.end) {
          this.end = undefined;
          this.setFlag("start", e);
          this.status("Scroll to the end and click. Escape keeps just the start flag.");
        } else {
          this.setFlag("end", e);
          this.tool();
        }
      } else if (this.mode === "container") {
        this.container = this.under(e) ?? undefined;
        this.tool();
      } else if (this.mode === "select") {
        const matches = this.selectedAt(e);
        if (matches.length) {
          for (const item of matches)
            this.excluded.has(item.id) ? this.excluded.delete(item.id) : this.excluded.add(item.id);
          this.refresh();
        }
      }
    };
    window.addEventListener("scroll", this.repaint, { capture: true, signal });
    window.addEventListener("resize", this.repaint, { signal });
    signal.addEventListener("abort", () => cancelAnimationFrame(this.frame));
  }
  private selectedAt(e: PointerEvent) {
    const path = [...ancestors(this.under(e))];
    for (const el of path) {
      const group = this.items.filter((c) => c.el === el);
      if (group.length) return group;
    }
    return this.items
      .filter((item) => {
        const r = bounds(item.el);
        return (
          r.left <= e.clientX && e.clientX < r.right && r.top <= e.clientY && e.clientY < r.bottom
        );
      })
      .slice(-1);
  }
  private under(e: MouseEvent) {
    const { host } = this.view;
    host.style.setProperty("visibility", "hidden", "important");
    const el = hit(e.clientX, e.clientY);
    host.style.setProperty("visibility", "visible", "important");
    return el;
  }
  private setFlag(key: "start" | "end", e: PointerEvent) {
    let el = this.under(e);
    if (el && ["fixed", "sticky"].includes(getComputedStyle(el).position)) el = null;
    this[key] = anchor(el, e.clientY);
    if ((coordinate(this.start) ?? 0) > (coordinate(this.end) ?? Infinity))
      [this.start, this.end] = [this.end, this.start];
    this.refresh();
  }
  tool(mode?: Mode) {
    this.mode = mode;
    this.region = undefined;
    this.drawing = undefined;
    const { get } = this.view;
    get("surface").hidden = !mode;
    get("ghost").hidden = true;
    get("guide").hidden = true;
    for (const name of tools) get(name).setAttribute("aria-pressed", String(name === mode));
    this.status(
      mode
        ? {
            range: "Click the start position, scroll, then click the end.",
            select: "Click an image to exclude or restore it. Escape returns to navigation.",
            container: "Click a highlighted container to limit capture to its contents.",
            area: "Drag a rectangle to save one screenshot to the current collection.",
          }[mode]
        : "Ready. Scroll normally or choose a tool.",
    );
    this.refresh();
  }
  clear() {
    this.start = undefined;
    this.end = undefined;
    this.container = undefined;
    this.excluded.clear();
    this.tool();
  }
  populate(items: Candidate[]) {
    this.items = items;
    this.results.clear();
    this.excluded.clear();
    this.refresh();
  }
  selected() {
    const top = coordinate(this.start),
      bottom = coordinate(this.end);
    return this.items.filter((c) => {
      if (this.excluded.has(c.id)) return false;
      if (this.container && ![...ancestors(c.el)].includes(this.container)) return false;
      if (top === undefined && bottom === undefined) return true;
      const r = bounds(c.el);
      return inRange(r.top + scrollY + r.height / 2, top, bottom);
    });
  }
  refresh() {
    const { get } = this.view;
    const n = this.selected().length;
    get("counts").textContent = this.items.length ? `${n} of ${this.items.length}` : "";
    get("capture").textContent = this.items.length ? `Capture ${n}` : "Capture";
    get("clear").hidden = !(this.start || this.end || this.container || this.excluded.size);
    this.repaint();
  }
  repaint = () => {
    if (this.frame || !this.view.host.isConnected) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const { get } = this.view;
      const top = (coordinate(this.start) ?? 0) - scrollY,
        end = (coordinate(this.end) ?? Infinity) - scrollY;
      for (const [key, val] of [
        ["start", top],
        ["end", end],
      ] as const) {
        const flag = get(key);
        flag.hidden = !this[key] || val < 0 || val > innerHeight;
        flag.style.top = `${Math.max(0, val)}px`;
      }
      get("shadeStart").style.height = `${Math.max(0, top)}px`;
      get("shadeEnd").style.top = `${Math.max(0, end)}px`;
      get("shadeEnd").style.height = `${Math.max(0, innerHeight - end)}px`;
      const marks = document.createDocumentFragment();
      const selecting = this.mode === "select";
      if (selecting || this.focus || this.results.size) {
        const included = selecting ? new Set(this.selected()) : null;
        for (const c of this.items) {
          if (!selecting && this.focus !== c && !this.results.has(c.id)) continue;
          const r = bounds(c.el);
          if (r.bottom < 0 || r.top > innerHeight || r.width < 2 || r.height < 2) continue;
          const mark = document.createElement("div");
          const result = this.results.get(c.id);
          mark.className = `mark ${this.focus === c ? "active" : included && !included.has(c) ? "skip" : result === undefined ? "" : result ? "saved" : "error"}`;
          mark.dataset.order = String(c.ordinal);
          box(mark, r);
          marks.append(mark);
        }
      }
      get("marks").replaceChildren(marks);
    });
  };
}
