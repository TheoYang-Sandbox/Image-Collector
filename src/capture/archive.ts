import { limits } from "../core/model";
// Chrome emits base64 MIME parts for binary resources. Skip ambiguous encodings.
export function imageParts(raw: string) {
  const boundary = /boundary="([^"]+)"/i.exec(raw.slice(0, 4096))?.[1];
  if (!boundary) throw Error("Unknown archive boundary");
  const images = new Map<string, string>();
  for (const part of raw.split(`--${boundary}`)) {
    const split = part.search(/\r?\n\r?\n/);
    if (split < 0) continue;
    const head = part.slice(0, split).replace(/\r?\n[ \t]+/g, "");
    const type = /Content-Type:\s*(image\/[a-z0-9.+-]+)/i.exec(head)?.[1];
    const location = /Content-Location:\s*(https?:\/\/[^\r\n]+)/i.exec(head)?.[1]?.trim();
    if (!location || !type || !/Content-Transfer-Encoding:\s*base64/i.test(head)) continue;
    const data = part.slice(split).replace(/\s/g, "");
    if (data.length < (limits.file * 4) / 3) images.set(location, `data:${type};base64,${data}`);
  }
  return images;
}
const sessions = new Map<string, Promise<Map<string, string>>>();
export function release(key: string) {
  sessions.delete(key);
}
export async function archived(tabId: number, key: string, url: string) {
  if (!sessions.has(key)) {
    const load = async () => {
      if (!(await chrome.permissions.contains({ permissions: ["pageCapture"] })))
        throw Error("Enable page archives in Library");
      const file = await chrome.pageCapture.saveAsMHTML({ tabId });
      if (!file || file.size > limits.archive)
        throw Error("Archive unavailable or larger than 128 MiB");
      return imageParts(await file.text());
    };
    sessions.set(key, load());
    setTimeout(() => release(key), 240000);
  }
  const value = (await sessions.get(key))?.get(url);
  if (!value) throw Error("No matching archive part");
  return value;
}
