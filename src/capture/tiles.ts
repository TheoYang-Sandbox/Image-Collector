import { ancestors, bounds, parent, position } from "../discovery/dom";

// Use the content visible inside borders and scrollbars. Coordinates are in the top viewport.
function* panels(el: Element) {
  for (const node of ancestors(parent(el))) {
    if (node === node.ownerDocument.scrollingElement) continue;
    const frame = node.localName === "iframe";
    const style = getComputedStyle(node);
    const clipX = frame || style.overflowX !== "visible";
    const clipY = frame || style.overflowY !== "visible";
    if (!clipX && !clipY) continue;
    const box = bounds(node);
    yield {
      node,
      frame,
      clipX,
      clipY,
      box: new DOMRect(
        box.left + node.clientLeft,
        box.top + node.clientTop,
        node.clientWidth,
        node.clientHeight,
      ),
    };
  }
}

function viewportSize() {
  const root = document.scrollingElement || document.documentElement;
  return { width: root.clientWidth, height: root.clientHeight };
}

export function needsTiles(el: Element) {
  const target = bounds(el);
  const view = viewportSize();
  if (target.width > view.width || target.height > view.height) return true;
  for (const { box, clipX, clipY } of panels(el)) {
    if ((clipX && target.width > box.width) || (clipY && target.height > box.height)) return true;
  }
  return false;
}

export function visibleBox(el: Element) {
  const view = viewportSize();
  let left = 0,
    top = 0,
    right = view.width,
    bottom = view.height;
  for (const { box, clipX, clipY } of panels(el)) {
    if (clipX) {
      left = Math.max(left, box.left);
      right = Math.min(right, box.right);
    }
    if (clipY) {
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
  }
  return { left, top, right, bottom };
}

export function layoutBox(el: Element) {
  const { x, y } = position(el);
  const { width, height } = bounds(el);
  return new DOMRect(x, y, width, height);
}

// Move the next uncaptured point into each scrollport, innermost first.
// Re-measure after every move because scrolling can clamp at either end.
export function revealTile(el: Element, x: number, y: number) {
  for (const { node, box, frame, clipX, clipY } of panels(el)) {
    const scroller = frame ? (node as HTMLIFrameElement).contentDocument?.scrollingElement : node;
    if (!scroller) continue;
    const r = bounds(el);
    scroller.scrollBy({
      left: clipX ? Math.floor(r.left + x - box.left) : 0,
      top: clipY ? Math.floor(r.top + y - box.top) : 0,
      behavior: "instant",
    });
  }
  const r = bounds(el);
  window.scrollBy({
    left: Math.floor(r.left + x - 16),
    top: Math.floor(r.top + y - 64),
    behavior: "instant",
  });
}
