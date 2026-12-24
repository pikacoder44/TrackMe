/**
 * A tab title with any page address cut down to its host name. Chrome titles a page
 * that has no title with the address itself, so without this a path, query or token
 * would reach managers. The extension has the same rule (`scrubTitle` in
 * sync-engine.js); both are tested against the same cases.
 */
export function scrubTitle(title: string): string {
  const host = (address: string) => {
    try {
      return new URL(address).hostname || "Local file";
    } catch {
      return "Web page";
    }
  };
  const text = title.trim();
  if (/^(data|blob|javascript):/i.test(text)) return "Web page";
  const cut = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, host);
  // Chrome drops the scheme: the whole title is then "host/path", with no spaces.
  const bare = /^((?:[a-z0-9-]+\.)+[a-z]{2,}|localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d+)?[/?#]\S*$/i.exec(cut);
  return bare ? bare[1] : cut;
}
