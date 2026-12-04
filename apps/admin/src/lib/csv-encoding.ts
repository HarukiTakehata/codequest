/**
 * 解码上传的 CSV 名单。
 *
 * 浏览器默认按 UTF-8 读取文件，但中文 Windows 上的 Excel/LibreOffice 默认导出的
 * “CSV（逗号分隔）”通常是 GBK/GB18030；直接按 UTF-8 解码会把班级、姓名变成
 * “�”或“?”，并且这些值随后会被原样写入账号。
 *
 * 因此先严格按 UTF-8 解码；只有遇到非法字节序列时才回退到 GB18030。
 * 带 BOM 的 UTF-16（Windows“Unicode 文本”）也一并支持。
 */
export function decodeCsvBytes(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // GB18030 是 GBK 的超集；TextDecoder 在 Chromium 与 Node 中均可用。
    return new TextDecoder("gb18030").decode(bytes);
  }
}
