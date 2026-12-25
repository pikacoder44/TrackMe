// Builds the extension packages. No argument: the two downloads in /public.
//   trackme-extension.zip          Chrome, Edge, Brave (MV3 service worker)
//   trackme-extension-firefox.zip  Firefox (MV3 event page)
// Argument "store": only release/trackme-chrome-web-store-<version>.zip, for
// uploading to the Chrome Web Store (manifest.json at the root, Chrome only).
// Argument "release": only release/github-v<version>/, the two downloads under
// versioned names, for a GitHub release. Never attach the store package there.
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
  if (target === "store") {
    // The store refuses "key" on a first upload and assigns its own id.
    delete manifest.key;
    delete manifest.browser_specific_settings;
    manifest.host_permissions = ["<all_urls>"]; // no localhost entry
    for (const script of manifest.content_scripts ?? []) {
      script.matches = script.matches.filter((m) => m.startsWith("https://"));
    }
    manifest.minimum_chrome_version = "120"; // first version with 30 second alarms
  }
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

export async function buildPackage(target, { release = false } = {}) {
  const source = JSON.parse(
    fs.readFileSync(path.join(extensionDir, "manifest.json"), "utf8"),
  );
  const zip = new JSZip();
  const date = new Date("2026-01-01T00:00:00Z"); // reproducible output
  const store = target === "store";
  for (const file of listFiles(extensionDir).sort()) {
    if (store && file === "icons/icon.svg") continue; // artwork source, never loaded
    const data =
      file === "manifest.json"
        ? JSON.stringify(buildManifest(source, target), null, 2) + "\n"
        : fs.readFileSync(path.join(extensionDir, file));
    zip.file(store ? file : `extension/${file}`, data, { date, createFolders: false }); // folder entries would get the current time
  }
  const name = store
    ? `trackme-chrome-web-store-${source.version}.zip`
    : release
      ? `trackme-${target}-${source.version}.zip`
      : target === "firefox"
        ? "trackme-extension-firefox.zip"
        : "trackme-extension.zip";
  const dir = store
    ? path.join(root, "release")
    : release
      ? path.join(root, "release", `github-v${source.version}`)
      : outDir;
  fs.mkdirSync(dir, { recursive: true });
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  fs.writeFileSync(path.join(dir, name), bytes);
  return path.join(dir, name);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const release = process.argv[2] === "release";
  for (const target of process.argv[2] === "store" ? ["store"] : ["chrome", "firefox"]) {
    console.log("built", await buildPackage(target, { release }));
  }
}
