import * as assert from "assert";
import { pathsReferToSameFile } from "../../pathComparison";

suite("path comparison", () => {
  test("日本語ファイル名のNFCとNFDを同じパスとして扱う", () => {
    const nfc = "/project/原稿/カフェ/本文.txt";
    const nfd = nfc.normalize("NFD");
    assert.strictEqual(pathsReferToSameFile(nfc, nfd), true);
  });

  test("異なるファイルは一致させない", () => {
    assert.strictEqual(
      pathsReferToSameFile("/project/原稿/本文.txt", "/project/原稿/別.txt"),
      false,
    );
  });
});
