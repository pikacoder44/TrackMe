// Builds the browser-specific extension packages into /public.
//   trackme-extension.zip          Chrome, Edge, Brave (MV3 service worker)
//   trackme-extension-firefox.zip  Firefox (MV3 event page)
// Chrome rejects the MV2-style "background.scripts" key and Firefox does not
// support "background.service_worker", so each package gets only its own.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionDir = path.join(root, "extension");
const outDir = path.join(root, "public");

/** background.js pulls in sync-engine.js itself (importScripts) on Chrome. */
export function buildManifest(source, target) {
  const manifest = structuredClone(source);
  const worker = source.background?.service_worker ?? "background.js";
  manifest.background =
    target === "firefox"
      ? { scripts: ["sync-engine.js", worker] }
      : { service_worker: worker };
  // "key" pins the Chrome extension id; Firefox does not accept it.
  if (target === "firefox") delete manifest.key;
  return manifest;
}

function listFiles(dir, base = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.posix.join(base, entry.name);
    return entry.isDirectory()
      ? listFiles(path.join(dir, entry.name), rel)
      : [rel];
  });
}

export async function buildPackage(target) {
  const source = JSON.parse(
    fs.readFileSync(path.join(extensionDir, "manifest.json"), "utf8"),
  );
  const zip = new JSZip();
  const date = new Date("2026-01-01T00:00:00Z"); // reproducible output
  for (const file of listFiles(extensionDir).sort()) {
    const data =
      file === "manifest.json"
        ? JSON.stringify(buildManifest(source, target), null, 2) + "\n"
        : fs.readFileSync(path.join(extensionDir, file));
    zip.file(`extension/${file}`, data, { date });
  }
  const name =
    target === "firefox"
      ? "trackme-extension-firefox.zip"
      : "trackme-extension.zip";
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  fs.writeFileSync(path.join(outDir, name), bytes);
  return path.join(outDir, name);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const target of ["chrome", "firefox"]) {
    console.log("built", await buildPackage(target));
  }
}
