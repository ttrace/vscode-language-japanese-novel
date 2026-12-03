import * as path from "path";

export function pathsReferToSameFile(left: string, right: string): boolean {
  const normalize = (filePath: string) => path.resolve(filePath).normalize("NFC");
  return normalize(left) === normalize(right);
}
