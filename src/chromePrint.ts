import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as nodeProcess from "node:process";
import * as http from "http";
import { randomBytes } from "crypto";
import { spawn } from "child_process";
import { getConfig } from "./config";

const assetTypes: Record<string, string> = {
  ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".webp": "image/webp", ".avif": "image/avif", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
};

export interface ChromePrintSession {
  url: string;
  closed: Promise<void>;
  close(): void;
}

const sessionsByContext = new WeakMap<vscode.ExtensionContext, Set<ChromePrintSession>>();

// Serve only this print session and local image/font/CSS assets. Manuscripts and
// management metadata are never exposed as arbitrary downloadable files.
export async function createChromePrintServer(
  html: string,
  title: string,
  workspaceRoot: string,
  page: string,
  bundle: Uint8Array,
): Promise<ChromePrintSession> {
  const root = await fs.promises.realpath(workspaceRoot);
  const prefix = `/${randomBytes(24).toString("hex")}/`;
  let origin = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let notifyClosed!: () => void;
  const closedPromise = new Promise<void>((resolve) => { notifyClosed = resolve; });
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close();
  };
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(close, 15 * 60 * 1000);
    timer.unref();
  };
  const server = http.createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    if (request.headers.host !== new URL(origin).host) {
      response.writeHead(403).end();
      return;
    }
    const pathname = new URL(request.url || "/", origin).pathname;
    if (pathname === "/favicon.ico") {
      response.writeHead(204).end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    refresh();
    const route = pathname.slice(prefix.length);
    if (route === "close" && request.method === "POST") {
      response.writeHead(204).end();
      close();
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }
    if (route === "") {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      // Core uses generated JavaScript functions for CSS expressions and an inline iframe bootstrap.
      response.setHeader("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https:; connect-src 'self' blob: https:; img-src 'self' blob: data: https:; font-src 'self' data: https:; frame-ancestors 'none'");
      response.end(page);
    } else if (route === "print.js") {
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.end(bundle);
    } else if (route === "source") {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      const base = `<base href="${origin}${prefix}assets/">`;
      response.end(JSON.stringify({ title, html: html.replace(/<head\b[^>]*>/i, (head) => head + base) }));
    } else if (route.startsWith("assets/")) {
      try {
        const relative = decodeURIComponent(route.slice("assets/".length));
        const candidate = path.resolve(root, relative);
        const realPath = await fs.promises.realpath(candidate);
        const fromRoot = path.relative(root, realPath);
        const mime = assetTypes[path.extname(realPath).toLowerCase()];
        if (!fromRoot || fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot) || !mime) {
          response.writeHead(404).end();
          return;
        }
        const data = await fs.promises.readFile(realPath);
        response.setHeader("Content-Type", mime);
        response.setHeader("Content-Security-Policy", "sandbox");
        response.end(data);
      } catch {
        response.writeHead(404).end();
      }
    } else {
      response.writeHead(404).end();
    }
  });
  server.once("close", notifyClosed);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    close();
    throw new Error("印刷ページを準備できませんでした。");
  }
  origin = `http://127.0.0.1:${address.port}`;
  refresh();
  return { url: origin + prefix, closed: closedPromise, close };
}

export async function findChromeExecutable(
  configuredPath: string,
  // Webpackがグローバルprocessをブラウザー用shimに置換するため、
  // 拡張ホストの実際のOSと環境変数をNodeから明示的に取得する。
  platform = nodeProcess.platform,
  environment = nodeProcess.env,
): Promise<string | undefined> {
  if (configuredPath && !(platform === "win32" ? path.win32 : path).isAbsolute(configuredPath)) return undefined;
  const candidates = configuredPath ? [configuredPath] : platform === "darwin" ? [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
  ] : platform === "win32" ? [
    environment.PROGRAMFILES || environment.ProgramFiles,
    environment["PROGRAMFILES(X86)"] || environment["ProgramFiles(x86)"],
    environment.LOCALAPPDATA,
  ].filter((dir): dir is string => !!dir).map((dir) => path.win32.join(dir, "Google", "Chrome", "Application", "chrome.exe")) :
    (environment.PATH || "").split(path.delimiter).filter(Boolean).flatMap((dir) => [
      path.join(dir, "google-chrome"), path.join(dir, "google-chrome-stable"),
    ]);
  for (const candidate of candidates) {
    try {
      if (!(await fs.promises.stat(candidate)).isFile()) continue;
      await fs.promises.access(candidate, platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK);
      return candidate;
    } catch {
      // Try the next standard installation location.
    }
  }
  return undefined;
}

export async function printInChrome(
  context: vscode.ExtensionContext,
  html: string,
  title: string,
): Promise<void> {
  if (vscode.env.remoteName) {
    vscode.window.showErrorMessage("ChromeからのPDF保存は、ローカルで開いたVS Codeで実行してください。");
    return;
  }
  const chrome = await findChromeExecutable(getConfig().chromePath);
  if (!chrome) {
    vscode.window.showErrorMessage("Google Chromeが見つかりません。Chromeをインストールするか、設定「Novel.pdf.chromePath」に実行ファイルの場所を指定してください。");
    return;
  }
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) return;
  const [page, bundle] = await Promise.all([
    vscode.workspace.fs.readFile(vscode.Uri.joinPath(context.extensionUri, "dist", "chromePrint", "index.html")),
    vscode.workspace.fs.readFile(vscode.Uri.joinPath(context.extensionUri, "dist", "chromePrint", "print.js")),
  ]);
  const session = await createChromePrintServer(html, title, folder.uri.fsPath, Buffer.from(page).toString("utf8"), bundle);
  let sessions = sessionsByContext.get(context);
  if (!sessions) {
    sessions = new Set<ChromePrintSession>();
    sessionsByContext.set(context, sessions);
    const ownedSessions = sessions;
    context.subscriptions.push({ dispose: () => {
      for (const current of ownedSessions) current.close();
      ownedSessions.clear();
    } });
  }
  sessions.add(session);
  const ownedSessions = sessions;
  void session.closed.then(() => ownedSessions.delete(session));
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(chrome, ["--new-window", session.url], { detached: true, stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => { child.unref(); resolve(); });
    });
    vscode.window.showInformationMessage("Chromeで印刷ページを開きました。印刷画面で「PDFに保存」を選んでください。");
  } catch (error) {
    session.close();
    throw error;
  }
}
