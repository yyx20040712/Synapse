/** D9：只换算 Windows 原生剪贴板的期望值，粘回与落库仍对照笔记原串。 */
export function formulaClipboardText(source: string, platform = process.platform): string {
  return platform === 'win32' ? source.replace(/(?<!\r)\n/g, '\r\n') : source
}
