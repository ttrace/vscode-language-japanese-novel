import * as fs from "fs";
import * as path from "path";

function isInside(root: string, file: string): boolean {
  const fromRoot = path.relative(root, file);
  return (
    fromRoot !== "" &&
    fromRoot !== ".." &&
    !fromRoot.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(fromRoot)
  );
}

/**
 * Resolve a request URL to a file inside the document root.
 * Returns undefined for anything outside of it, including through symlinks.
 */
export async function resolveDocument(
  documentRoot: string,
  url: string,
): Promise<string | undefined> {
  try {
    const root = await fs.promises.realpath(documentRoot);
    const relative =
      decodeURIComponent(url.split("?")[0].replace(/^\//, "")) || "index.html";
    const requested = path.resolve(root, relative);
    // Check before touching the path: on Windows it could name a network share.
    if (!isInside(root, requested)) return undefined;
    const file = await fs.promises.realpath(requested);
    if (!isInside(root, file)) return undefined;
    return (await fs.promises.stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}
