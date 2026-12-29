import { recommend, type Score } from "../capture/run";
import { labels, type Method, type Profile } from "../core/model";
import css from "./view.css";
export function mount() {
  const host = document.createElement("div");
  host.dataset.collector = "2";
  host.style.cssText =
    "all:initial!important;display:block!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;color-scheme:dark!important";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  // Only constant markup enters the shadow root. All page and user data uses textContent.
  root.innerHTML = `
 <div id="shadeStart" class="shade"></div><div id="shadeEnd" class="shade"></div>
 <div id="marks"></div><div id="ghost" hidden></div><div id="guide" hidden></div>
 <div id="surface" hidden></div>
 <div class="flag" id="start" hidden><button>Start</button></div>
 <div class="flag" id="end" hidden><button>End</button></div>
 <header class="panel">
  <strong><svg width="26" height="26" viewBox="0 0 32 32"><title>Image Collector</title><rect width="32" height="32" rx="8" fill="#6656fa"/><path d="M6 12V6H12 M20 6H26V12 M26 20V26H20 M12 26H6V20" fill="none" stroke="#fff" stroke-width="2"/><path d="M8 22L14 13L18 19L21 16L24 22Z" fill="#fff"/><circle cx="20" cy="11" r="2" fill="#a4ffcf"/></svg> Collector</strong>
  <nav><button id="scan">Scan page</button><button id="range">Range</button><button id="select">Select</button><button id="container">Container</button><button id="area">Area</button></nav>
  <button id="settings">Strategies</button><button id="library">Library</button>
  <button id="close" aria-label="Close overlay">✕</button>
 </header>
 <aside class="panel" id="drawer" hidden>
 <div class="row"><h2>Capture methods</h2><button id="hide">Done</button></div>
 <p>Try enabled methods from the top. Assess tests each separately.</p>
 <div id="methods"></div>
 <p id="permission" hidden>Enable page archives in the Library to test that method.</p>
 <div class="row"><label><input id="highlight" type="checkbox">Highlight targets</label>
 <select id="size" aria-label="Assessment size"><option value="5">Quick · 5</option><option value="24" selected>Standard · 24</option><option value="99999999">All candidates</option></select></div>
 <div class="row"><button id="reset">Defaults</button><button class="primary" id="save">Save for this site</button></div>
 </aside>
 <aside class="panel" id="report" hidden><div class="row"><h2>Assessment</h2><button id="done">Done</button></div><div id="results"></div></aside>
 <footer class="panel">
 <div class="row"><span id="status" role="status" aria-live="polite">Scan the page or mark a range to begin.</span><button id="clear" hidden>Clear scope</button></div>
 <div id="actions" class="row">
 <select id="folders" aria-label="Destination collection"></select><button id="new" title="Create collection" aria-label="New collection">＋</button>
 <span id="counts"></span><button id="retry" title="Retry unresolved items from the latest capture of this page">Retry gaps</button><button id="assess">Assess</button><button id="capture" class="primary">Capture</button>
 </div>
 <button id="stop" hidden>Stop</button>
 <form id="newForm" hidden><input maxlength="96" required placeholder="Collection name" aria-label="Collection name"><button class="primary">Create</button></form>
 </footer>`;
  document.documentElement.append(host);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.getElementById(id) as T;
  return { root, get, host };
}
export type View = ReturnType<typeof mount>;
export function showMethods(view: View, profile: Profile, archive: boolean) {
  const { get } = view;
  get("permission").hidden = archive;
  get<HTMLInputElement>("highlight").checked = profile.highlight;
  get("methods").replaceChildren(
    ...profile.order.map((m, i) => {
      const row = document.createElement("div");
      row.className = "row method";
      const label = document.createElement("label"),
        check = document.createElement("input");
      check.type = "checkbox";
      check.disabled = m === "archive" && !archive;
      check.checked = !check.disabled && !profile.disabled.includes(m);
      check.onchange = () => {
        profile.disabled = check.checked
          ? profile.disabled.filter((v) => v !== m)
          : [...profile.disabled, m];
      };
      label.append(check, labels[m]);
      row.append(label);
      for (const d of [-1, 1]) {
        const b = document.createElement("button");
        b.textContent = d < 0 ? "Up" : "Down";
        b.ariaLabel = (d < 0 ? "Raise " : "Lower ") + labels[m];
        b.disabled = !profile.order[i + d];
        b.onclick = () => {
          profile.order.splice(i, 1);
          profile.order.splice(i + d, 0, m);
          showMethods(view, profile, archive);
        };
        row.append(b);
      }
      return row;
    }),
  );
}
export function report(
  view: View,
  scores: Score[],
  total: number,
  saved: number,
  apply: (order: Method[]) => void,
) {
  const { get } = view;
  const result = get("results");
  result.replaceChildren();
  const body = document.createElement("p");
  body.textContent = `${saved} of ${total} sampled items captured by at least one method. No files saved. Previews show each method’s first success.`;
  result.append(body);
  for (const s of scores) {
    const row = document.createElement("div");
    row.className = "score";
    const name = document.createElement("div");
    name.textContent = labels[s.method];
    const details = document.createElement("small");
    details.textContent = s.tried
      ? [
          `${s.success.size}/${s.tried} passed`,
          `${Math.round(s.ms / s.tried)} ms avg`,
          s.size,
          s.warning ? `${s.warning} uniform or transparent` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "Not applicable";
    name.append(details);
    row.append(name);
    if (s.error) {
      const err = document.createElement("small");
      err.textContent = s.error;
      name.append(err);
    }
    if (s.preview) {
      const img = document.createElement("img");
      img.src = s.preview;
      img.alt = labels[s.method];
      row.append(img);
    }
    result.append(row);
  }
  const order = recommend(scores);
  if (order.length) {
    const label = document.createElement("p");
    label.textContent = `Best sample coverage first · ${order.map((m) => labels[m]).join(" → ")}`;
    const b = document.createElement("button");
    b.className = "primary";
    b.textContent = "Apply priority";
    b.onclick = () => apply(order);
    result.append(label, b);
  }
  get("report").hidden = false;
}
