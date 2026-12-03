import { printHTML } from "@vivliostyle/core";

const status = document.getElementById("status")!;
const printButton = document.getElementById("print") as HTMLButtonElement;
let printWindow: Window | undefined;

printButton.addEventListener("click", () => {
  printWindow?.focus();
  printWindow?.print();
});

// Reuse the already typeset first page rather than running Core a second time.
// A separate, script-disabled frame keeps manuscript styles out of the controls.
function showFirstPage(iframeWin: Window) {
  const page = iframeWin.document.querySelector<HTMLElement>("[data-vivliostyle-page-container]");
  if (!page) return false;
  const rect = page.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const preview = document.getElementById("preview")!;
  const frame = document.createElement("iframe");
  frame.id = "page-preview-frame";
  frame.title = "原稿の1ページ目";
  frame.sandbox.add("allow-same-origin");
  frame.tabIndex = -1;
  const scale = 220 / rect.width;
  frame.style.width = `${rect.width}px`;
  frame.style.height = `${rect.height}px`;
  frame.style.transform = `scale(${scale})`;
  preview.style.minHeight = "0";
  preview.style.height = `${rect.height * scale}px`;
  preview.replaceChildren(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write('<!doctype html><html data-vivliostyle-paginated="true"><head><meta charset="UTF-8"></head><body></body></html>');
  doc.close();
  const base = doc.createElement("base");
  base.href = iframeWin.document.baseURI;
  doc.head.appendChild(base);
  for (const sheet of Array.from(iframeWin.document.styleSheets)) {
    try {
      const style = doc.createElement("style");
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
      doc.head.appendChild(style);
    } catch {
      // Cross-origin stylesheets cannot be inspected; Core's page styles remain inline.
    }
  }
  const style = doc.createElement("style");
  style.textContent = "html, body { margin: 0 !important; padding: 0 !important; overflow: hidden !important; background: white; }";
  doc.head.appendChild(style);
  const clone = doc.importNode(page, true);
  clone.style.position = "relative";
  clone.style.left = "0";
  clone.style.top = "0";
  clone.style.margin = "0";
  clone.style.transform = "none";
  const viewport = doc.createElement("div");
  viewport.setAttribute("data-vivliostyle-viewer-viewport", "true");
  viewport.appendChild(clone);
  doc.body.appendChild(viewport);
  return true;
}

async function preparePrint() {
  try {
    const response = await fetch("./source");
    if (!response.ok) throw new Error("原稿を読み込めませんでした。");
    const source: { html: string; title: string } = await response.json();
    document.title = `${source.title} · novel-writer`;
    document.getElementById("document-title")!.textContent = source.title;
    printHTML(source.html, {
      // Core embeds its initial title into HTML; set the user title via the DOM below.
      title: "PDF出力",
      hideIframe: true,
      removeIframe: false,
      printCallback: (iframeWin) => {
        iframeWin.document.title = source.title;
        printWindow = iframeWin;
        try {
          if (!showFirstPage(iframeWin)) {
            document.getElementById("preview")!.textContent = "プレビューはありません。";
          }
        } catch {
          document.getElementById("preview")!.textContent = "プレビューを表示できませんでした。PDF保存は続行できます。";
        }
        printButton.disabled = false;
        status.textContent = "印刷画面の送信先に「PDFに保存」を選んでください。閉じた場合は、下のボタンからもう一度開けます。";
        iframeWin.focus();
        iframeWin.print();
      },
      errorCallback: (message) => {
        status.textContent = `組版に失敗しました: ${message}`;
      },
    });
  } catch (error) {
    status.textContent = `印刷ページを準備できませんでした: ${error}`;
  }
}

window.addEventListener("pagehide", () => {
  navigator.sendBeacon("./close");
});
void preparePrint();
