import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { resolveDocument } from "../../previewServer";

suite("preview server", () => {
  let temporary: string;
  let root: string;

  setup(() => {
    temporary = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "novel-writer-preview-")),
    );
    root = path.join(temporary, "htdocs");
    fs.mkdirSync(path.join(root, "css"), { recursive: true });
    fs.mkdirSync(path.join(temporary, "htdocs-private"));
    fs.writeFileSync(path.join(root, "index.html"), "page");
    fs.writeFileSync(path.join(root, "css", "a.css"), "style");
    fs.writeFileSync(path.join(temporary, "secret.txt"), "secret");
    fs.writeFileSync(path.join(temporary, "htdocs-private", "s.txt"), "secret");
  });

  teardown(() => {
    fs.rmSync(temporary, { recursive: true, force: true });
  });

  test("公開フォルダーのファイルを返す", async () => {
    const index = path.join(root, "index.html");
    assert.strictEqual(await resolveDocument(root, "/"), index);
    assert.strictEqual(await resolveDocument(root, "/?a=1"), index);
    assert.strictEqual(
      await resolveDocument(root, "/css/a.css"),
      path.join(root, "css", "a.css"),
    );
  });

  test("公開フォルダーの外のファイルを返さない", async () => {
    fs.symlinkSync(
      path.join(temporary, "secret.txt"),
      path.join(root, "link.txt"),
    );
    for (const url of [
      "/../secret.txt",
      "/css/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/..%2fsecret.txt",
      "/../htdocs-private/s.txt",
      `/${path.join(temporary, "secret.txt")}`,
      "/link.txt",
      "/css",
      "/%",
      "/%00",
    ]) {
      assert.strictEqual(await resolveDocument(root, url), undefined, url);
    }
  });
});
