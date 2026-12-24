export type BrowserId = "chrome" | "firefox" | "brave";

export interface BrowserGuide {
  id: BrowserId;
  name: string;
  /** One line on the card, so the difference shows before choosing. */
  note: string;
  requirement: string;
  /** A file in /public, written by scripts/build-extension.mjs. Brave runs the Chrome package. */
  file: string;
  /** The page to open. Browsers refuse links to it, so it is copied. */
  address: string;
  steps: { title: string; body: React.ReactNode; showAddress?: boolean }[];
  warning: { title: string; body: React.ReactNode };
}

/** Chrome and Brave differ only in their name and address. */
function chromium(id: BrowserId, name: string, requirement: string): BrowserGuide {
  return {
    id,
    name,
    note: "Stays installed",
    requirement,
    file: "/trackme-extension.zip",
    address: `${id}://extensions`,
    steps: [
      { title: "Download", body: <>Click <strong>Download for {name}</strong>.</> },
      { title: "Extract the ZIP file", body: <>Open your <strong>Downloads</strong> folder and extract the ZIP file. Keep the new folder somewhere safe.</> },
      { title: "Open the extensions page", body: <>Open {name}. Paste this address into the address bar and press <strong>Enter</strong>.</>, showAddress: true },
      { title: "Turn on Developer mode", body: <>Switch on <strong>Developer mode</strong> in the top-right corner.</> },
      { title: "Load TrackMe", body: <>Click <strong>Load unpacked</strong>.</> },
      { title: "Choose the folder", body: <>Select the extracted folder named <strong>extension</strong>.</> },
      { title: "Pin TrackMe", body: <>Click the <strong>puzzle icon</strong> in the toolbar, then the <strong>pin</strong> next to TrackMe.</> },
    ],
    warning: {
      title: "Keep the folder",
      body: <>{name} runs TrackMe from that folder. If you <strong>move or delete</strong> it, TrackMe stops working.</>,
    },
  };
}

export const BROWSERS: BrowserGuide[] = [
  chromium("chrome", "Chrome", "Chrome 120 or newer, on a computer"),
  {
    id: "firefox",
    name: "Firefox",
    note: "Add again after a restart",
    requirement: "An up-to-date Firefox, on a computer",
    file: "/trackme-extension-firefox.zip",
    address: "about:debugging#/runtime/this-firefox",
    steps: [
      { title: "Download", body: <>Click <strong>Download for Firefox</strong>.</> },
      { title: "Extract the ZIP file", body: <>Open your <strong>Downloads</strong> folder and extract the ZIP file. Keep the new folder somewhere safe.</> },
      { title: "Open the add-ons page", body: <>Open Firefox. Paste this address into the address bar and press <strong>Enter</strong>.</>, showAddress: true },
      { title: "Start adding TrackMe", body: <>Click <strong>Load Temporary Add-on</strong>.</> },
      { title: "Open the folder", body: <>Open the extracted folder named <strong>extension</strong>.</> },
      { title: "Choose the file", body: <>Select <strong>manifest.json</strong>.</> },
      { title: "Done", body: <>TrackMe now appears in Firefox&apos;s extensions. Click the <strong>puzzle icon</strong> to find it.</> },
    ],
    warning: {
      title: "Firefox forgets TrackMe when it restarts",
      body: (
        <>
          This is normal for extensions added by hand. After a restart, <strong>repeat steps 3 to 6</strong> with the same
          folder. You stay connected to your account. Until then your <strong>activity isn&apos;t tracked</strong>, but
          clocking in and out on TrackMe still works.
        </>
      ),
    },
  },
  chromium("brave", "Brave", "An up-to-date Brave, on a computer"),
];
