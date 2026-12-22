/** `ui/saves.ts`'s `pickFile`: an `<input type=file>` nobody sees, opened by a
 *  synthetic click and read through `File.text()`. Resolves to null on a
 *  cancelled picker: a `change` with no file chosen, or the input's `cancel` event,
 *  which current browsers fire instead of `change` when the dialog is dismissed
 *  (GH-2491). The first of the two settles it; the other is ignored. Always settles: a read that
 *  fails rejects (GH-2062), and a file over `maxBytes` rejects with a `RangeError`
 *  BEFORE its text is read, so a huge file never reaches the tab's memory. A
 *  caller that cannot take a rejection wraps it, as the saves screen does. */
export function pickJsonFile(accept = '.json', maxBytes = Infinity): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    let settled = false;
    input.addEventListener('cancel', () => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, { once: true });
    input.addEventListener('change', () => {
      if (settled) return;
      settled = true;
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      if (file.size > maxBytes) {
        reject(new RangeError(`${file.size} bytes is over the ${maxBytes} byte limit`));
        return;
      }
      file.text().then(resolve, reject);
    });
    input.click();
  });
}
