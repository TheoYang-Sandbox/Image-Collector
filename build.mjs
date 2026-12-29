import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { zipSync } from "fflate";

await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
const notices = ["LICENSE", "node_modules/fflate/LICENSE", "node_modules/idb/LICENSE"];
await writeFile(
  "dist/NOTICE.txt",
  (await Promise.all(notices.map(async (path) => `${path}\n${await readFile(path, "utf8")}`))).join(
    "\n\n",
  ),
);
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
  for (const name of [
    ...(await readdir("public")),
    "background.js",
    "library.js",
    "content.js",
    "NOTICE.txt",
  ]) {
    entries[name] = new Uint8Array(await readFile(`dist/${name}`));
  }
  await writeFile("image-collector.zip", zipSync(entries, { mtime: new Date(2020, 0, 1) }));
}
