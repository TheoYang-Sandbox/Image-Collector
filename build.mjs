import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { zipSync } from "fflate";

await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
await build({
  entryPoints: ["src/content.ts", "src/background.ts", "src/library.ts"],
  bundle: true,
  outdir: "dist",
  format: "iife",
  target: "chrome120",
  loader: { ".css": "text" },
  legalComments: "inline",
});
if (process.argv.includes("--zip")) {
  const entries = {};
  for (const name of [...(await readdir("public")), "background.js", "library.js", "content.js"]) {
    entries[name] = new Uint8Array(await readFile("dist/" + name));
  }
  await writeFile("image-collector.zip", zipSync(entries));
}
