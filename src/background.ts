import { archived, release } from "./capture/archive";
import { dataURL, readImage } from "./capture/bytes";
import { limits, message } from "./core/model";
import type { Request } from "./core/rpc";
import { begin, checkpoint, collections, createCollection, interrupted } from "./storage/db";

async function library(collection?: string) {
  await chrome.tabs.create({
    url:
      chrome.runtime.getURL("library.html") +
      (collection ? `#${encodeURIComponent(collection)}` : ""),
  });
}
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https?:/.test(tab.url || "")) return library();
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  } catch {
    await library();
  }
});
let lastShot = 0;
let screenshots = Promise.resolve();
async function frame(
  tabId: number,
  windowId: number,
  documentId: string,
  view: Extract<Request, { op: "screen" }>["view"],
) {
  const verify = async () => {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (active?.id !== tabId || active.url !== view.url) throw Error("Keep the source tab active.");
    const [call] = await chrome.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      func: () => [innerWidth, innerHeight, scrollX, scrollY],
    });
    if (
      !call?.result ||
      call.result.some((n, i) => Math.abs(n - [view.w, view.h, view.x, view.y][i]) > 0.5)
    )
      throw Error("Page moved during screenshot.");
  };
  await new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, limits.screenshotGap - Date.now() + lastShot)),
  );
  await verify();
  lastShot = Date.now();
  const data = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  await verify();
  return data;
}
async function handle(req: Request, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab,
    doc = sender.documentId;
  if (
    sender.id !== chrome.runtime.id ||
    !doc ||
    !tab?.id ||
    sender.frameId !== 0 ||
    !sender.url ||
    !/^https?:/.test(sender.url)
  )
    throw Error("Invalid source");
  const page = sender.url,
    key = `profile:${new URL(page).origin}`;
  switch (req.op) {
    case "library":
      return library(req.collection);
    case "create":
      return createCollection(req.name);
    case "init": {
      const local = await chrome.storage.local.get([key, "last"]);
      return {
        folders: await collections(),
        profile: local[key],
        last: local.last,
        archive: await chrome.permissions.contains({ permissions: ["pageCapture"] }),
      };
    }
    case "profile":
      return chrome.storage.local.set({ [key]: req.settings });
    case "begin": {
      const ids = await begin(page, req.title, req.collection, req.items);
      await chrome.storage.local.set({ last: req.collection });
      return ids;
    }
    case "recover":
      return interrupted(page, req.collection);
    case "save": {
      if (req.data && !/^data:(image\/|application\/octet-stream)/i.test(req.data))
        throw Error("Invalid local image");
      const result =
        req.data && req.details
          ? { blob: await readImage(req.data), details: req.details }
          : undefined;
      return checkpoint(page, req.id, req.attempts, result, req.reuse);
    }
    case "original": {
      const u = new URL(req.url);
      if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
        throw Error("Invalid image address");
      return dataURL(
        await readImage(u.href, { credentials: "omit", referrerPolicy: "no-referrer" }),
      );
    }
    case "screen": {
      const id = tab.id;
      const job = screenshots.then(() => frame(id, tab.windowId, doc, req.view));
      screenshots = job.then(
        () => {},
        () => {},
      );
      return job;
    }
    case "archive":
      return archived(tab.id, doc + req.token, req.url);
    case "release":
      return release(doc + req.token);
  }
}
chrome.runtime.onMessage.addListener((req: Request, sender, respond) => {
  handle(req, sender).then(
    (value) => respond({ ok: true, value }),
    (e) => respond({ ok: false, error: message(e) }),
  );
  return true;
});
