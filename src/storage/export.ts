import { Zip, ZipPassThrough } from "fflate";
import { limits, type Saved } from "../core/model";
import { database } from "./db";
export function safeName(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N} _.-]+/gu, "_")
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 80) || "collection"
  );
}
export function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
};
export async function archive(rows: Saved[], progress: (n: number) => void) {
  if (!rows.length || rows.length > 65535) throw Error("Select 1 to 65,535 saved images.");
  const db = await database();
  const pieces: BlobPart[] = [];
  let total = 0;
  const zip = new Zip((err, data) => {
    if (err) throw err;
    pieces.push(data as Uint8Array<ArrayBuffer>);
  });
  for (const [index, row] of rows.entries()) {
    const record = await db.get("assets", row.asset);
    if (!record) throw Error("A local file is missing. Capture that page again.");
    total += record.blob.size;
    if (total > limits.export) throw Error("ZIP limit is 512 MiB. Select a smaller group.");
    const ext =
      extensions[record.blob.type] || /^image\/([a-z0-9]+)$/.exec(record.blob.type)?.[1] || "img";
    const file = new ZipPassThrough(
      `${String(index + 1).padStart(Math.max(4, String(rows.length).length), "0")}.${ext}`,
    );
    zip.add(file);
    file.push(new Uint8Array(await record.blob.arrayBuffer()), true);
    progress(index + 1);
  }
  zip.end();
  return new Blob(pieces, { type: "application/zip" });
}
