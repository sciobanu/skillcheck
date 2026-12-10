/** Desktop Safari and every iOS browser (iOS Chrome says "CriOS/", so it counts too). */
const webkitOnly = () =>
  /AppleWebKit/.test(navigator.userAgent) && !/(Chrome|Chromium|Edg|OPR|Android)\//.test(navigator.userAgent);

/**
 * Copies text that may still have to be fetched. Call it synchronously from the click. WebKit allows a clipboard write only
 * inside the user's gesture, so there the write starts now with a promised `ClipboardItem`. Other browsers allow
 * `writeText` after the fetch, and Chromium drops a promised item's text, so they write the text when it arrives.
 */
export function writeClipboardText(fetchText: () => Promise<string>): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (!clipboard) return Promise.reject(new Error("This browser doesn't allow copying here."));
  if (webkitOnly() && typeof ClipboardItem !== "undefined") {
    return clipboard.write([new ClipboardItem({ "text/plain": fetchText().then((t) => new Blob([t], { type: "text/plain" })) })]);
  }
  return fetchText().then((t) => clipboard.writeText(t));
}
