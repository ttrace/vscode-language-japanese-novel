import { TextDecoder } from "util";
import * as vscode from "vscode";

type Format = { encoding: string; bom: Buffer; eol: string };
type Manuscript = { text: string; format: Format };

const unicodeFormats = [
  { encoding: "utf8", label: "utf-8", bom: Buffer.from([0xef, 0xbb, 0xbf]) },
  { encoding: "utf16le", label: "utf-16le", bom: Buffer.from([0xff, 0xfe]) },
  { encoding: "utf16be", label: "utf-16be", bom: Buffer.from([0xfe, 0xff]) },
];

export async function decodeManuscript(bytes: Buffer, uri: vscode.Uri): Promise<Manuscript> {
  const marked = unicodeFormats.find(({ bom }) => bytes.subarray(0, bom.length).equals(bom));
  let encoding = marked?.encoding ?? "utf8";
  const bom = marked?.bom ?? Buffer.alloc(0);
  let text: string;
  try {
    text = new TextDecoder(marked?.label ?? "utf-8", { fatal: true, ignoreBOM: true })
      .decode(bytes.subarray(bom.length));
    if (text.includes("\0")) throw new Error("NUL文字を検出しました");
  } catch (error) {
    if (marked) throw error;
    // VS Codeのファイル単位の設定・自動推定から文字コードを取得する。
    // 保存前のエディター内容ではなく、ディスク上のバイト列を変換する。
    const document = await vscode.workspace.openTextDocument(uri);
    encoding = document.encoding;
    text = await vscode.workspace.decode(bytes, { encoding });
    const roundTrip = await vscode.workspace.encode(text, { encoding });
    if (text.includes("\uFFFD") || !Buffer.from(roundTrip).equals(bytes)) {
      throw new Error("文字コードを安全に判定できません");
    }
  }
  if (text.includes("\0")) throw new Error("NUL文字を検出しました");
  const eol = text.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  return { text: text.replace(/\r\n|\r/g, "\n"), format: { encoding, bom, eol } };
}

export async function encodeManuscript(text: string, format: Format): Promise<Buffer> {
  const converted = text.replace(/\n/g, format.eol);
  let bytes: Buffer;
  if (format.encoding === "utf8") {
    bytes = Buffer.from(converted, "utf8");
  } else if (format.encoding === "utf16le" || format.encoding === "utf16be") {
    bytes = Buffer.from(converted, "utf16le");
    if (format.encoding === "utf16be") bytes.swap16();
  } else {
    bytes = Buffer.from(await vscode.workspace.encode(converted, { encoding: format.encoding }));
    const decoded = await vscode.workspace.decode(bytes, { encoding: format.encoding });
    if (decoded !== converted) throw new Error(`出力文字コード（${format.encoding}）で表現できない文字があります`);
  }
  return Buffer.concat([format.bom, bytes]);
}
