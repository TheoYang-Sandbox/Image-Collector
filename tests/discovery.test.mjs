import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("finite page, panels, lazy images, repeated occurrences and scroll restoration", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
  const image =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='25' height='25'%3E%3C/svg%3E";
  await page.setContent(`<!doctype html><style>body{margin:0}</style><div id="ui"></div><img src="${image}"><img src="${image}"><div style="height:1250px"></div><div id="panel" style="height:180px;overflow:auto"><div style="height:380px"></div><img id="lazy" width="25" height="25"></div><canvas></canvas><div id="shadow"></div>
 <script>
 shadow.attachShadow({mode:"open"}).innerHTML='<svg width="10" height="10"></svg>'
 panel.onscroll=()=>{if(panel.scrollTop>80)lazy.src=document.images[0].src}
 scrollTo(0,150)
 </script>`);
  await page.evaluate(() => window.scrollTo(0, 150));
  const code = await build({
    entryPoints: ["src/discovery/scan.ts"],
    globalName: "scan",
    bundle: true,
    write: false,
  });
  await page.addScriptTag({ content: code.outputFiles[0].text });
  const data = await page.evaluate(async () => {
    const rows = await window.scan.discover(
      document.querySelector("#ui"),
      new AbortController().signal,
      () => {},
    );
    return {
      kinds: rows.map((v) => v.kind),
      loaded: rows[2].url === rows[0].url,
      top: scrollY,
      panel: document.querySelector("#panel").scrollTop,
    };
  });
  assert.deepEqual(data, {
    kinds: ["Image", "Image", "Image", "Canvas", "SVG"],
    loaded: true,
    top: 150,
    panel: 0,
  });
});
