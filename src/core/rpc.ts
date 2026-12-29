import type { Collection, Details, Entry, Profile, Source } from "./model";

type Operations = {
  init: [object, { folders: Collection[]; profile?: Profile; archive: boolean; last?: string }];
  library: [{ collection?: string }, undefined];
  create: [{ name: string }, Collection];
  profile: [{ settings: Profile }, undefined];
  begin: [{ collection: string; items: Source[]; title: string }, string[]];
  recover: [{ collection: string }, Entry[]];
  save: [
    { id: string; data?: string; reuse?: string; details?: Details; attempts: string[] },
    undefined,
  ];
  original: [{ url: string }, string];
  screen: [{ view: { w: number; h: number; x: number; y: number; url: string } }, string];
  archive: [{ token: string; url: string }, string];
  release: [{ token: string }, undefined];
};
export type Request = { [K in keyof Operations]: { op: K } & Operations[K][0] }[keyof Operations];
export async function rpc<K extends keyof Operations>(
  op: K,
  args: Operations[K][0],
): Promise<Operations[K][1]> {
  const result = await chrome.runtime.sendMessage({ op, ...args });
  if (!result?.ok) throw Error(result?.error || "Extension unavailable. Reload the page.");
  return result.value;
}
