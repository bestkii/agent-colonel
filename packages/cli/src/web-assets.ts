import { promises as fs } from "node:fs";

const directory = new URL("../../web/", import.meta.url);
const modeMarker = '<meta name="colonel-mode" content="static">';

export type WebAsset = { body: Buffer; contentType: string };

export async function readWebAssets() {
  const index = await fs.readFile(new URL("index.html", directory), "utf8");
  if (!index.includes(modeMarker)) throw new Error("Dashboard mode marker is missing.");
  const names = await fs.readdir(new URL("assets/", directory));
  const assets = new Map<string, WebAsset>();
  await Promise.all(names.map(async (name) => {
    if (!/^[a-zA-Z0-9_-]+\.(?:js|css)$/.test(name)) return;
    const path = "assets/" + name;
    assets.set("/" + path, {
      body: await fs.readFile(new URL(path, directory)),
      contentType: name.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
    });
  }));
  return { index, assets };
}

export function localWebIndex(index: string) {
  return index.replace(modeMarker, '<meta name="colonel-mode" content="local">');
}
