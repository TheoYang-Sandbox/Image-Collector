import { limits } from "../core/model";
export function dataURL(blob: Blob) {
  if (!blob.size || blob.size > limits.file) throw Error("Empty file or larger than 32 MiB");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("Cannot read local bytes"));
    reader.readAsDataURL(blob);
  });
}
export async function readImage(url: string, opts: RequestInit = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(limits.request) });
  if (!res.ok || !res.body) throw Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() || "";
  if (type && !type.startsWith("image/") && type !== "application/octet-stream")
    throw Error(`Unexpected ${type}`);
  const reader = res.body.getReader();
  let count = 0;
  const chunks: BlobPart[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > limits.file) {
      await reader.cancel();
      throw Error("File over 32 MiB");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  if (!count) throw Error("Empty image");
  return new Blob(chunks, { type: type || "application/octet-stream" });
}
export function bitmapCanvas(w: number, h: number) {
  if (!(w > 0 && h > 0) || w * h > limits.pixels || Math.max(w, h) > 16384)
    throw Error("Invalid dimensions or over 24 megapixels");
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}
export async function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("Canvas unavailable")))),
  );
}
