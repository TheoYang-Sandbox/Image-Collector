export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export function parent(el: Element): Element | null {
  return (
    el.assignedSlot ||
    el.parentElement ||
    (el.getRootNode() as ShadowRoot).host ||
    el.ownerDocument.defaultView?.frameElement ||
    null
  );
}
export function* ancestors(el: Element | null): Generator<Element> {
  for (let p = el; p; p = parent(p)) yield p;
}
export function* elements(root: Document | ShadowRoot, ignore: Element): Generator<Element> {
  for (const el of root.querySelectorAll("*")) {
    if (el === ignore) continue;
    yield el;
    if (el.shadowRoot) yield* elements(el.shadowRoot, ignore);
    if (el.localName === "iframe") {
      const doc = (el as HTMLIFrameElement).contentDocument;
      if (doc) yield* elements(doc, ignore);
    }
  }
}
export function bounds(el: Element) {
  const r = el.getBoundingClientRect();
  let x = r.x,
    y = r.y;
  for (
    let f = el.ownerDocument.defaultView?.frameElement;
    f;
    f = f.ownerDocument.defaultView?.frameElement
  ) {
    const box = f.getBoundingClientRect();
    x += box.x + f.clientLeft;
    y += box.y + f.clientTop;
  }
  return new DOMRect(x, y, r.width, r.height);
}
export function position(el: Element) {
  const r = bounds(el);
  let x = r.left,
    y = r.top;
  for (const p of ancestors(parent(el))) {
    x += p.scrollLeft;
    y += p.scrollTop;
  }
  return { x, y };
}
export function hit(x: number, y: number, root: Document | ShadowRoot = document): Element | null {
  let el = root.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const child = el.shadowRoot.elementFromPoint(x, y);
    if (!child || child === el) break;
    el = child;
  }
  return el;
}
export function scrollable(el: Element) {
  if (el === el.ownerDocument.scrollingElement) return el.scrollHeight > el.clientHeight + 1;
  return (
    el.clientHeight > 0 &&
    el.scrollHeight > el.clientHeight + 1 &&
    /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)
  );
}
export function rememberScroll(host: Element) {
  const positions = [...elements(document, host)]
    .filter(
      (el) =>
        el.scrollTop ||
        el.scrollLeft ||
        el.scrollWidth > el.clientWidth ||
        el.scrollHeight > el.clientHeight ||
        el === document.scrollingElement,
    )
    .map((el) => ({ el, top: el.scrollTop, left: el.scrollLeft }));
  return () => {
    for (const { el, top, left } of positions)
      if (el.isConnected) el.scrollTo({ top, left, behavior: "instant" });
  };
}
export function viewport() {
  return { w: innerWidth, h: innerHeight, x: scrollX, y: scrollY, url: location.href };
}
export function sameBox(a: DOMRect, b: DOMRect) {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}
export async function settle(signal: AbortSignal) {
  // Wait for a quiet period. A perpetually updating counter must not block the scan.
  let changed = performance.now();
  const start = changed;
  const resizing = new ResizeObserver(() => {
    changed = performance.now();
  });
  resizing.observe(document.body || document.documentElement);
  const observer = new MutationObserver(() => {
    changed = performance.now();
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["src", "srcset", "loading"],
  });
  try {
    do {
      await sleep(60);
      signal.throwIfAborted();
    } while (performance.now() - changed < 115 && performance.now() - start < 1000);
  } finally {
    observer.disconnect();
    resizing.disconnect();
  }
}
