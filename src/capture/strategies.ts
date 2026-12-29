import { type Candidate, limits, type Method } from "../core/model";
import { rpc } from "../core/rpc";
import { bitmapCanvas, dataURL, png, readImage } from "./bytes";
import { checkSource, type Screens } from "./screen";

type Context = { shots: Screens; group: Candidate[]; token: string; signal: AbortSignal };
type Strategy = {
  applies: (c: Candidate) => boolean;
  get: (c: Candidate, ctx: Context) => Promise<Blob>;
};
const network = (c: Candidate) => /^https?:/.test(c.url);
const remote = async (url: string) => readImage(await rpc("original", { url }));
async function decode(img: HTMLImageElement) {
  let timer: number | undefined;
  try {
    await Promise.race([
      img.decode(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error("Decode timeout")), limits.request);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export const registry: Record<Method, Strategy> = {
  inline: { applies: (c) => /^(blob:|data:image\/)/i.test(c.url), get: (c) => readImage(c.url) },
  svg: {
    applies: (c) => c.kind === "SVG",
    get: async (c) =>
      new Blob([new XMLSerializer().serializeToString(c.el)], { type: "image/svg+xml" }),
  },
  canvas: { applies: (c) => c.kind === "Canvas", get: (c) => png(c.el as HTMLCanvasElement) },
  largest: {
    applies: (c) => c.alternates.some((url) => /^https?:/.test(url)),
    get: async (c, ctx) => {
      const img = c.el as HTMLImageElement;
      for (const url of c.alternates.filter((url) => /^https?:/.test(url))) {
        ctx.signal.throwIfAborted();
        try {
          const blob = await remote(url);
          const { width, height } = await verify(blob);
          if (
            width >= img.naturalWidth &&
            height >= img.naturalHeight &&
            (!img.naturalWidth ||
              Math.abs(width / height - img.naturalWidth / img.naturalHeight) < 0.025)
          )
            return blob;
        } catch {}
      }
      throw Error("No larger compatible variant");
    },
  },
  cache: {
    applies: (c) => network(c) && new URL(c.url).origin === location.origin,
    get: (c) => readImage(c.url, { mode: "same-origin", cache: "only-if-cached" }),
  },
  archive: {
    applies: network,
    get: async (c, ctx) => readImage(await rpc("archive", { token: ctx.token, url: c.url })),
  },
  original: { applies: network, get: (c) => remote(c.url) },
  page: {
    applies: network,
    get: (c) =>
      readImage(c.url, {
        credentials: "same-origin",
        referrerPolicy: ((c.el as HTMLImageElement).referrerPolicy as ReferrerPolicy) || undefined,
      }),
  },
  pixels: {
    applies: (c) => c.kind === "Image" && c.el.localName === "img",
    get: async (c) => {
      const img = c.el as HTMLImageElement;
      await decode(img);
      checkSource(c);
      const canvas = bitmapCanvas(img.naturalWidth, img.naturalHeight);
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      return png(canvas);
    },
  },
  screenshot: {
    applies: (c) => !!c.el.getClientRects().length,
    get: (c, ctx) => ctx.shots.crop(c, ctx.group),
  },
  tiles: {
    applies: (c) => {
      const r = c.el.getBoundingClientRect();
      return r.width > innerWidth || r.height > innerHeight;
    },
    get: (c, ctx) => ctx.shots.stitch(c),
  },
};
export async function verify(blob: Blob) {
  const data = await dataURL(blob);
  const image = new Image();
  image.src = data;
  await decode(image);
  const width = image.naturalWidth,
    height = image.naturalHeight;
  if (!width || !height) throw Error("Empty image dimensions");
  let warning: string | undefined;
  const canvas = bitmapCanvas(12, 12);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, 12, 12);
  const d = ctx.getImageData(0, 0, 12, 12).data;
  if (d.every((n, i) => n === d[i % 4])) warning = d[3] ? "Uniform colour" : "Transparent sample";
  return { data, width, height, warning };
}
