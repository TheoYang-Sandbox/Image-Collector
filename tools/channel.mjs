import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { unzipSync, zipSync } from "fflate";

const channel = process.argv[2];
if (!["development", "stable"].includes(channel)) throw Error("Choose development or stable.");
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const zip = await readFile("image-collector.zip");
const payload = JSON.stringify({
  channel,
  commit,
  sha256: createHash("sha256").update(zip).digest("hex"),
  zip: zip.toString("base64"),
});
// A single, atomic GitHub Contents response. The API serves base64 up to 1 MiB.
if (payload.length > 1024 * 1024) throw Error("Channel outgrew the updater protocol.");
const dir = "artifacts/channel";
await mkdir(dir, { recursive: true });
await writeFile(`${dir}/build.json`, payload);
await writeFile(
  `${dir}/Image-Collector.zip`,
  zipSync({ "Image-Collector": unzipSync(zip) }, { mtime: new Date(2020, 0, 1) }),
);

const files = {};
for (const name of await readdir("updater")) {
  if (!/\.(bat|ps1|txt)$/.test(name)) continue;
  const data = await readFile(`updater/${name}`, "utf8");
  files[`Image Collector Updater/${name}`] = Buffer.from(data.replace(/\r?\n/g, "\r\n"));
}
await writeFile(`${dir}/Updater.zip`, zipSync(files));
