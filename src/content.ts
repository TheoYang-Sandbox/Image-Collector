import { run } from "./capture/run";
import { Screens } from "./capture/screen";
import { verify } from "./capture/strategies";
import { type Collection, defaults, message, type Profile } from "./core/model";
import { rpc } from "./core/rpc";
import { discover } from "./discovery/scan";
import { Scope } from "./overlay/scope";
import { mount, report, showMethods } from "./overlay/view";

const world = globalThis as typeof globalThis & { picClose?: () => void };
if (world.picClose) world.picClose();
else openOverlay();
function openOverlay() {
  const view = mount();
  const { host, get } = view;
  const life = new AbortController();
  let job: AbortController | undefined;
  const folders = get<HTMLSelectElement>("folders");
  let profile: Profile = defaults(),
    archive = false;
  const status = (text: string) => {
    get("status").textContent = text;
  };
  const scope = new Scope(view, status, (r) => void task(() => area(r)), life.signal);
  const disabled = (value: boolean) => {
    for (const b of view.root.querySelectorAll<HTMLButtonElement>(
      "header button:not(#close),#actions button,#actions select,.flag button",
    ))
      b.disabled = value;
    get("stop").hidden = !value;
  };
  function close() {
    job?.abort();
    life.abort();
    host.remove();
    delete world.picClose;
  }
  world.picClose = close;
  get("close").onclick = close;
  get("stop").onclick = () => job?.abort();
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (job) job.abort();
      else if (scope.mode) scope.tool();
      else if (!get("drawer").hidden || !get("report").hidden || !get("newForm").hidden) hide();
      else close();
    },
    { capture: true, signal: life.signal },
  );
  function hide() {
    for (const key of ["drawer", "report", "newForm"]) get(key).hidden = true;
  }
  function load(list: Collection[], current?: string) {
    folders.replaceChildren(...list.map((row) => new Option(row.name, row.id)));
    if (!list.length) folders.add(new Option("New collection", ""));
    if (current && list.some((c) => c.id === current)) folders.value = current;
  }
  async function init() {
    const info = await rpc("init", {});
    load(info.folders, folders.value || info.last);
    archive = info.archive;
    profile = info.profile || defaults();
    if (!archive && !profile.disabled.includes("archive")) profile.disabled.push("archive");
  }
  async function task(fn: () => Promise<void>) {
    if (job) return;
    job = new AbortController();
    disabled(true);
    hide();
    scope.tool();
    try {
      await fn();
    } catch (e) {
      status(job.signal.aborted ? "Stopped. Completed saves are in Library." : message(e));
    } finally {
      job = undefined;
      disabled(false);
      scope.refresh();
    }
  }
  async function collection() {
    if (!folders.value) {
      const folder = await rpc("create", { name: "My collection" });
      load([folder], folder.id);
    }
    return folders.value;
  }
  async function area(rect: DOMRect) {
    status("Saving area…");
    const screen = new Screens(
      (on) => host.style.setProperty("visibility", on ? "hidden" : "visible", "important"),
      job!.signal,
    );
    try {
      const src = { kind: "Area", ordinal: 1, url: "", label: "Screen area" };
      const blob = await screen.crop(
        { ...src, id: "manual", el: document.body, x: 0, y: 0, alternates: [] },
        [],
        rect,
      );
      const { data, ...size } = await verify(blob);
      job!.signal.throwIfAborted();
      const [id] = await rpc("begin", {
        title: document.title,
        collection: await collection(),
        items: [src],
      });
      await rpc("save", { id, data, details: { method: "screenshot", ...size }, attempts: [] });
      status("Area saved. Open Library to review.");
    } finally {
      screen.reset();
    }
  }
  async function scan() {
    const items = await discover(host, job!.signal, status);
    scope.populate(items);
    status(
      items.length
        ? `${items.length} candidates found. Select to review or exclude images.`
        : "No image candidates found.",
    );
  }
  async function start(mode: "assess" | "capture" | "retry") {
    if (!scope.items.length) await scan();
    const items = scope.selected();
    if (!items.length) throw Error("No images in scope. Adjust the range or rescan.");
    const testing = mode === "assess";
    if (mode === "retry" && !folders.value) throw Error("No collection to retry.");
    scope.results.clear();
    const result = await run({
      items,
      profile,
      collection: testing ? "" : await collection(),
      signal: job!.signal,
      host,
      status,
      retry: mode === "retry",
      testSize: testing ? Number(get<HTMLSelectElement>("size").value) : undefined,
      focus: (c) => {
        scope.focus = c;
        scope.repaint();
      },
      outcome: (c, ok) => {
        scope.results.set(c.id, ok);
        scope.repaint();
      },
    });
    if (testing) {
      status("Assessment complete · No images saved.");
      report(view, result.scores, result.total, result.saved, (order) => {
        profile.order = [...order, ...profile.order.filter((m) => !order.includes(m))];
        hide();
        status("Priority updated for this session. Save it in Strategies to reuse it.");
      });
    } else
      status(
        `${result.saved} of ${result.total} saved · ${result.total - result.saved} unresolved. ${result.saved === result.total ? "Open Library to review." : "Use Retry gaps or inspect Library."}`,
      );
  }
  get("scan").onclick = () => void task(scan);
  // The Library can add, rename and delete collections in another tab.
  window.addEventListener(
    "focus",
    async () => {
      if (job || life.signal.aborted) return;
      try {
        const info = await rpc("init", {});
        if (!job) load(info.folders, folders.value || info.last);
      } catch (e) {
        status(message(e));
      }
    },
    { signal: life.signal },
  );
  for (const mode of ["assess", "capture", "retry"] as const)
    get(mode).onclick = () => void task(() => start(mode));
  get("library").onclick = () =>
    void rpc("library", { collection: folders.value }).catch((e) => status(message(e)));
  get("new").onclick = () => {
    hide();
    get("newForm").hidden = false;
    get("newForm").querySelector("input")!.focus();
  };
  get("newForm").onsubmit = async (e) => {
    e.preventDefault();
    const input = get("newForm").querySelector("input")!;
    try {
      const folder = await rpc("create", { name: input.value });
      if (!folders.value) folders.replaceChildren();
      folders.add(new Option(folder.name, folder.id));
      folders.value = folder.id;
      hide();
      input.value = "";
      status("Collection created.");
    } catch (err) {
      status(message(err));
    }
  };
  function settings() {
    hide();
    showMethods(view, profile, archive);
    get("drawer").hidden = false;
  }
  get("settings").onclick = async () => {
    if (!get("drawer").hidden) return hide();
    try {
      archive = (await rpc("init", {})).archive;
    } catch (e) {
      status(message(e));
      return;
    }
    if (!archive && !profile.disabled.includes("archive")) profile.disabled.push("archive");
    settings();
  };
  get("hide").onclick = hide;
  get("done").onclick = hide;
  get("reset").onclick = () => {
    profile = defaults();
    settings();
  };
  get("highlight").onchange = () => {
    profile.highlight = get<HTMLInputElement>("highlight").checked;
  };
  get("save").onclick = async () => {
    try {
      await rpc("profile", { settings: profile });
      hide();
      status(`Profile saved for ${location.host}`);
    } catch (e) {
      status(message(e));
    }
  };
  disabled(true);
  void init()
    .catch((e) => status(message(e)))
    .finally(() => disabled(false));
}
