// Real rendering, image decoding, IndexedDB and ZIP downloads. Only extension transport is bridged.

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { chromium } from "playwright-core";

const html = `<!doctype html><style>body{font:16px system-ui;background:#ece8de;margin:0;color:#27382e;padding:92px 7%}img,canvas,svg{width:120px;height:110px;display:block;object-fit:cover}main{display:flex;gap:18px;flex-wrap:wrap}h1{font:normal 40px Georgia;margin:20px 0}</style>
<title>Landscape study</title><h1>Landscape study</h1>
<main>${Array.from({ length: 10 }, (_, i) => `<img alt="Study ${i + 1}" src="/image.svg">`).join("")}
<canvas width="120" height="110"></canvas>
<svg width="120" height="110" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="110" fill="#365875"/></svg>
<img alt="Missing" src="/broken"></main>
<script>let ctx=document.querySelector('canvas').getContext('2d');ctx.fillStyle='#fd9c6c';ctx.fillRect(0,0,120,110)</script>`;
const art =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="110"><rect width="120" height="110" fill="#a0cedc"/><circle cx="38" cy="30" r="14" fill="#fff6d8"/><path d="M0 72L32 48L80 80L120 20V110H0" fill="#527977"/><path d="M0 63L75 90L120 72V110H0" fill="#2d514c"/></svg>';
async function setup(t) {
  await mkdir("artifacts", { recursive: true });
  let fixed = false,
    shots = 0;
  const server = createServer(async (req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/fixture") return res.writeHead(200, { "content-type": "text/html" }).end(html);
    if (url === "/bg")
      return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
    if (url === "/image.svg" || (url === "/broken" && fixed))
      return res
        .writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" })
        .end(art);
    const type = {
      "/library.html": "text/html",
      "/library.js": "text/javascript",
      "/library.css": "text/css",
      "/icon48.png": "image/png",
      "/icon128.png": "image/png",
      "/icon16.png": "image/png",
    }[url];
    if (!type) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": type }).end(await readFile(`dist${url}`));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1090, height: 760 } });
  const bg = await ctx.newPage(),
    page = await ctx.newPage();
  page.setDefaultTimeout(9500);
  await bg.goto(`${base}/bg`);
  await page.goto(`${base}/fixture`);
  for (const p of [page, bg]) p.on("pageerror", (e) => console.error(e.message));
  await bg.exposeFunction("readView", () =>
    page.evaluate(() => [innerWidth, innerHeight, scrollX, scrollY]),
  );
  await bg.exposeFunction("shot", async () => {
    shots++;
    assert.equal(await page.locator("header").isVisible(), false);
    return `data:image/png;base64,${(await page.screenshot()).toString("base64")}`;
  });
  await bg.evaluate((url) => {
    const values = {};
    window.chrome = {
      action: { onClicked: { addListener() {} } },
      runtime: {
        id: "test",
        onMessage: {
          addListener(fn) {
            window.handle = fn;
          },
        },
      },
      storage: { local: { get: async () => values, set: async (v) => Object.assign(values, v) } },
      permissions: { contains: async () => false },
      tabs: { query: async () => [{ id: 9, url }], captureVisibleTab: window.shot },
      scripting: { executeScript: async () => [{ result: await window.readView() }] },
    };
    window.send = (req) =>
      new Promise((resolve) =>
        window.handle(
          req,
          { tab: { id: 9, windowId: 1 }, documentId: "doc", frameId: 0, id: "test", url },
          resolve,
        ),
      );
  }, page.url());
  await bg.addScriptTag({ path: "dist/background.js" });
  await page.exposeFunction("bridge", (req) => bg.evaluate((r) => window.send(r), req));
  await page.evaluate(() => {
    window.chrome = { runtime: { sendMessage: window.bridge } };
    const real = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (opts) {
      return real.call(this, this.dataset.collector ? { mode: "open" } : opts);
    };
  });
  await page.addScriptTag({ path: "dist/content.js" });
  const library = async () => {
    const lib = await ctx.newPage();
    await lib.addInitScript(() => {
      window.chrome = { permissions: { contains: async () => false } };
    });
    await lib.goto(`${base}/library.html`);
    return lib;
  };
  const click = (id) => page.locator(`#${id}`).click();
  const idle = async () => {
    await page.locator("#stop[hidden]").waitFor({ state: "attached", timeout: 30000 });
    return page.locator("#status").innerText();
  };
  return {
    page,
    bg,
    click,
    idle,
    library,
    fix: () => {
      fixed = true;
    },
    shots: () => shots,
  };
}
test("assessment has no database writes, capture retries, deduplication and offline export", async (t) => {
  const { page, bg, click, idle, library, fix } = await setup(t);
  await click("scan");
  assert.match(await idle(), /13 candidates/);
  await page.screenshot({ path: "artifacts/overlay.png" });
  await click("settings");
  await page.locator("#drawer").waitFor({ state: "visible" });
  await page.locator("#size").selectOption("5");
  await page.getByText("Viewport crops").click();
  await click("hide");
  await click("assess");
  assert.match(await idle(), /Assessment complete/);
  assert.deepEqual(await bg.evaluate(() => indexedDB.databases()), []);
  await click("done");
  await click("capture");
  assert.match(await idle(), /12 of 13 saved/);
  fix();
  await click("retry");
  assert.match(await idle(), /1 of 1 saved/);
  const lib = await library();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 13);
  assert.equal(
    await lib.evaluate(async () => {
      const db = await new Promise((r) => {
        const req = indexedDB.open("pic-v2");
        req.onsuccess = () => r(req.result);
      });
      return new Promise((r) => {
        const req = db.transaction("assets").objectStore("assets").count();
        req.onsuccess = () => r(req.result);
      });
    }),
    3,
  );
  await lib.waitForFunction(() => document.querySelector("article img").naturalWidth > 0);
  await lib.screenshot({ path: "artifacts/library.png" });
  await lib.locator("#collapse").click();
  assert.equal(await lib.locator("article").count(), 3);
  await lib.context().setOffline(true);
  const event = lib.waitForEvent("download", { timeout: 6000 });
  await lib.locator("#download").click();
  const zip = unzipSync(await readFile(await (await event).path()));
  assert.equal(Object.keys(zip).length, 13);
  assert.deepEqual(Object.keys(zip).slice(-3), ["0011.png", "0012.svg", "0013.svg"]);
  assert.equal(new TextDecoder().decode(zip["0001.svg"]), art);
  await lib.locator("#collapse").click();
  await lib.locator(".meta button").first().click();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 12);
  assert.equal(await lib.locator("article").count(), 12);
  await lib.locator("#view").selectOption("removed");
  await lib.getByRole("button", { name: "Restore", exact: true }).last().click();
  await lib.locator("article").waitFor({ state: "detached", timeout: 5000 });
  await lib.context().setOffline(false);
  await lib.reload();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 13);
  await lib.locator("#view").selectOption("removed");
  assert.equal(await lib.locator("article").count(), 0);
});
test("range, batched crops, manual area and closing the overlay", async (t) => {
  const { page, click, idle, shots, library } = await setup(t);
  await click("range");
  await page.mouse.click(120, 164);
  await page.mouse.click(120, 294);
  await click("scan");
  assert.match(await idle(), /13 candidates/);
  assert.equal(await page.locator("#counts").innerText(), "6 of 13");
  await click("settings");
  await page.locator("#drawer").waitFor({ state: "visible" });
  for (const box of await page.locator("#methods input:enabled").all())
    if (!(await box.evaluate((n) => n.parentElement.textContent.includes("Viewport crops"))))
      await box.uncheck();
  await click("hide");
  await click("capture");
  assert.match(await idle(), /6 of 6 saved/);
  assert.equal(shots(), 1);
  await click("area");
  await page.mouse.move(80, 200);
  await page.mouse.down();
  await page.mouse.move(150, 250);
  await page.mouse.up();
  assert.match(await idle(), /Area saved/);
  assert.equal(shots(), 2);
  await click("close");
  assert.equal(await page.locator("[data-collector]").count(), 0);
  const lib = await library();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 7);
  assert.match(await lib.locator("article").last().innerText(), /70 × 50/);
});
async function onlyStitch(page, click) {
  await click("settings");
  await page.locator("#drawer").waitFor({ state: "visible" });
  for (const box of await page.locator("#methods input:enabled").all())
    if (!(await box.evaluate((n) => n.parentElement.textContent.includes("Stitched"))))
      await box.uncheck();
  assert.equal(await page.locator("#methods input:checked").count(), 1);
  await click("save");
  await page.locator("#drawer").waitFor({ state: "hidden" });
}
test("stitch a tall target, verify top and bottom pixels and restore scroll", async (t) => {
  const { page, click, idle, shots, library } = await setup(t);
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 1580;
    canvas.style.cssText = "width:100px;height:1580px";
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 100, 790);
    ctx.fillStyle = "blue";
    ctx.fillRect(0, 790, 100, 790);
    document.body.replaceChildren(canvas);
    scrollTo(0, 50);
  });
  await onlyStitch(page, click);
  await click("capture");
  assert.match(await idle(), /1 of 1 saved/);
  assert.equal(await page.evaluate(() => scrollY), 50);
  assert.equal(shots(), 3);
  const lib = await library();
  await lib.waitForFunction(
    () => document.querySelector("article img")?.naturalHeight === 1580,
    null,
    { timeout: 6000 },
  );
  const pixel = await lib.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 1580;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(document.querySelector("article img"), 0, 0);
    return [0, 759, 789, 790, 1500, 1579].map((y) =>
      Array.from(ctx.getImageData(50, y, 1, 1).data),
    );
  });
  assert.deepEqual(
    pixel,
    Array(3)
      .fill([255, 0, 0, 255])
      .concat(Array(3).fill([0, 0, 255, 255])),
  );
});
test("stop after first checkpoint, reopen, retry gaps without duplicating the saved occurrence", async (t) => {
  const { page, click, idle, library, fix } = await setup(t);
  fix();
  await page.evaluate(() => {
    const bridge = window.chrome.runtime.sendMessage;
    let stop = true;
    window.chrome.runtime.sendMessage = async (msg) => {
      const result = await bridge(msg);
      if (stop && msg.op === "save" && result.ok) {
        stop = false;
        document.querySelector("[data-collector]").shadowRoot.getElementById("stop").click();
      }
      return result;
    };
  });
  await click("capture");
  assert.match(await idle(), /Stopped/);
  await click("close");
  await page.addScriptTag({ path: "dist/content.js" });
  await click("retry");
  assert.match(await idle(), /12 of 12 saved/);
  const lib = await library();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 13, null, {
    timeout: 5000,
  });
  assert.match(await lib.locator("#stats").innerText(), /13 occurrences · 13 saved/);
  await lib.locator("#create").click();
  await lib.locator("input[name=name]").fill("Extra");
  await lib.getByRole("button", { name: "Save", exact: true }).click();
  await lib.waitForFunction(() => document.querySelector("h1").textContent === "Extra");
  assert.equal(await lib.locator("article").count(), 0);
  await lib.getByText("My collection", { exact: true }).click();
  await lib.waitForFunction(() => document.querySelectorAll("article").length === 13);
});

test("stitch an image inside nested panels, reject missing strips and retry without seams", async (t) => {
  const { page, click, idle, library } = await setup(t);
  const expected = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 339;
    canvas.height = 289;
    const ctx = canvas.getContext("2d");
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let y = 0; y < canvas.height; y++)
      for (let x = 0; x < canvas.width; x++)
        pixels.data.set([x % 256, y % 256, (x + y) % 256, 255], (y * canvas.width + x) * 4);
    ctx.putImageData(pixels, 0, 0);
    const img = new Image();
    img.src = canvas.toDataURL();
    await img.decode();
    img.style.cssText = "display:block;width:339px;height:289px";
    const outer = document.createElement("div"),
      inner = document.createElement("div");
    outer.id = "outerPanel";
    inner.id = "innerPanel";
    outer.style.cssText = "width:235px;height:119px;overflow:auto;border:4px solid black";
    inner.style.cssText = "width:200px;height:210px;overflow:clip;border:3px solid white";
    inner.append(img);
    outer.append(inner);
    document.body.replaceChildren(outer);
    outer.scrollTop = 42;
    return img.src;
  });
  await onlyStitch(page, click);
  await click("capture");
  assert.match(await idle(), /0 of 1 saved/);
  assert.equal(await page.locator("#outerPanel").evaluate((e) => e.scrollTop), 42);
  await page.locator("#innerPanel").evaluate((e) => {
    e.style.overflow = "auto";
    e.scrollTop = 37;
  });
  await click("retry");
  assert.match(await idle(), /1 of 1 saved/);
  assert.deepEqual(
    await page.evaluate(() => {
      const inner = document.querySelector("#innerPanel");
      return [document.querySelector("#outerPanel").scrollTop, inner.scrollTop, inner.scrollLeft];
    }),
    [42, 37, 0],
  );
  const lib = await library();
  await lib.waitForFunction(() => document.querySelector("article img")?.naturalWidth === 339);
  const matched = await lib.evaluate(async (src) => {
    const original = new Image();
    original.src = src;
    await original.decode();
    const saved = document.querySelector("article img");
    if (saved.naturalHeight !== original.naturalHeight) return false;
    const canvas = document.createElement("canvas");
    canvas.width = original.naturalWidth;
    canvas.height = original.naturalHeight;
    const ctx = canvas.getContext("2d");
    const read = (img) => {
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const a = read(original),
      b = read(saved);
    return a.every((v, i) => v === b[i]);
  }, expected);
  assert.equal(matched, true);
});
