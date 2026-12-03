import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { getConfig } from "./config";
import { deadLineFolderPath } from "./extension";
import TreeModel from "tree-model";
import neutralCompare from "natural-compare-lite";
import { pathsReferToSameFile } from "./pathComparison";
import { decodeManuscript, encodeManuscript } from "./manuscriptEncoding";
import {
  isWithProject,
  loadWithProjectConfig,
  loadWithProjectStructure,
  resolveWithProjectDraftRoots,
  WithProjectNode,
  withNodesForDirectory,
} from "./withProject";

//fsモジュールの使い方 https://qiita.com/oblivion/items/2725a4b3ca3a99f8d1a3
export default async function compileDocs(): Promise<void> {
  const projectName =
    deadLineFolderPath() == ""
      ? vscode.workspace.workspaceFolders?.[0].name
      : vscode.workspace.workspaceFolders?.[0].name +
        "-" +
        path.basename(deadLineFolderPath());
  const projectPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath;
  const config = getConfig();
  const separatorString = config.enableSeparator
    ? "\n　　　" + config.separator.replace(/\r\n|\r/g, "\n") + "\n\n"
    : "";
  const draftRootPath =
    deadLineFolderPath() == "" ? draftRoot() : deadLineFolderPath();

  console.log("ProjectName: ", projectName);
  console.log("締め切りフォルダー", deadLineFolderPath());

  if (!projectPath) return;
  const fileExtension = manuscriptFileType();
  const compiledTextFilePath =
    projectPath + "/publish/" + projectName + fileExtension;
  let currentFile = compiledTextFilePath;
  try {
    const filelist = fileList(draftRootPath).files;
    let master: Awaited<ReturnType<typeof decodeManuscript>>["format"] | undefined;
    const parts: string[] = [];
    let separatorStart = "";
    for (const item of filelist) {
      if (!item.dir) continue;
      currentFile = item.dir;
      const manuscript = await decodeManuscript(fs.readFileSync(item.dir), vscode.Uri.file(item.dir));
      const prefix = master ? separatorStart + separatorString : "";
      master ??= manuscript.format;
      const part = prefix + manuscript.text;
      parts.push(part);
      separatorStart = part.endsWith("\n") ? "" : "\n";
    }
    currentFile = compiledTextFilePath;
    const output = master ? await encodeManuscript(parts.join(""), master) : Buffer.alloc(0);
    // 変換に失敗しても既存の出力を消さない。
    fs.mkdirSync(path.join(projectPath, "publish"), { recursive: true });
    fs.writeFileSync(compiledTextFilePath, output);
  } catch (error) {
    vscode.window.showErrorMessage(`原稿のコンパイルに失敗しました: ${currentFile}: ${String(error)}`);
  }
}

export function draftRoot(): string {
  if (
    vscode.workspace.name == undefined ||
    vscode.workspace.workspaceFolders == undefined
  ) {
    return "";
  } else {
    const projectPath = vscode.workspace.workspaceFolders[0].uri.fsPath;
    if (isWithProject(projectPath)) {
      const withDraftRoots = resolveWithProjectDraftRoots(projectPath);
      if (withDraftRoots.length === 1) return withDraftRoots[0];
      return projectPath;
    }
    let draftRootPath = projectPath;
    const projectFiles = fs.readdirSync(projectPath);
    //「原稿」あるいは「Draft」フォルダーを原稿フォルダのルートにする。
    if (
      projectFiles.includes("Draft") &&
      fs.statSync(projectPath + "/Draft").isDirectory()
    ) {
      draftRootPath = draftRootPath + "/Draft";
    } else if (
      projectFiles.includes("原稿") &&
      fs.statSync(projectPath + "/原稿").isDirectory()
    ) {
      draftRootPath = draftRootPath + "/原稿";
    }

    return draftRootPath;
  }
}

export function manuscriptFileType(): string {
  const projectPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (projectPath) {
    const withConfig = loadWithProjectConfig(projectPath);
    if (withConfig) return `.${withConfig.manuscriptFormat}`;
  }
  return getConfig().draftFileType;
}

type File = {
  dir?: string;
  name?: string;
  length?: number;
  directoryName?: string;
  directoryLength?: number;
  depthIndicator?: number;
};

type FileList = {
  label: string;
  files: File[];
  length: number;
};

//fileList()は、ファイルパスと（再帰処理用の）ディレクトリ深度を受け取って、ファイルリストの配列と総文字数を返す。
export function fileList(dirPath: string, useWithIndex: boolean = true): FileList {
  if (useWithIndex) {
    const projectPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (projectPath) {
      const withProject = loadWithProjectStructure(projectPath);
      if (withProject) {
        const nodes = withNodesForDirectory(withProject, projectPath, dirPath);
        if (nodes) return fileListFromWithNodes(nodes, dirPath);
      }
      if (isWithProject(projectPath)) {
        return { label: path.basename(dirPath), files: [], length: 0 };
      }
    }
  }
  let characterCount = 0;
  const filesInFolder = getFiles(dirPath).sort((a, b) =>
    neutralCompare(a.name, b.name),
  );

  const labelOfList = path.basename(dirPath);
  const files: File[] = [];

  for (const dirent of filesInFolder) {
    if (dirent.isDirectory() && dirent.name == "publish") {
    } else if (dirent.name.match(/^\..*/)) {
    } else if (dirent.isDirectory()) {
      const fp = path.join(dirPath, dirent.name);
      const containerFiles = fileList(fp, false);

      files.push({
        directoryName: dirent.name,
        directoryLength: containerFiles.length,
      });

      characterCount += containerFiles.length;
      files.push(containerFiles.files);
    } else if (
      dirent.isFile() &&
      [getConfig().draftFileType].includes(path.extname(dirent.name))
    ) {
      //文字数カウントテスト
      let readingFile = fs.readFileSync(
        path.join(dirPath, dirent.name),
        "utf-8",
      );
      //カウントしない文字を除外 from https://github.com/8amjp/vsce-charactercount by MIT license
      readingFile = readingFile
        .replace(/\s/g, "") // すべての空白文字
        .replace(/《(.+?)》/g, "") // ルビ範囲指定記号とその中の文字
        .replace(/[|｜]/g, "") // ルビ開始記号
        .replace(/<!--(.+?)-->\n*/, ""); // コメントアウト
      files.push({
        dir: path.join(dirPath, dirent.name).normalize("NFC"),
        name: dirent.name,
        length: readingFile.length,
      });
      characterCount += readingFile.length;
    }
  }
  //ファイルリストの配列と総文字数を返す
  return {
    label: labelOfList,
    files: files.flat(),
    length: characterCount,
  };
}

function fileListFromWithNodes(nodes: WithProjectNode[], labelPath: string): FileList {
  const files: File[] = [];
  let length = 0;

  for (const node of nodes) {
    if (node.isDirectory) {
      const children = fileListFromWithNodes(node.children, node.absolutePath);
      files.push({
        directoryName: node.name,
        directoryLength: children.length,
      });
      files.push(children.files);
      length += children.length;
    } else {
      let readingFile = fs.readFileSync(node.absolutePath, "utf8");
      readingFile = readingFile
        .replace(/\s/g, "")
        .replace(/《(.+?)》/g, "")
        .replace(/[|｜]/g, "")
        .replace(/<!--(.+?)-->\n*/, "");
      files.push({
        dir: node.absolutePath.normalize("NFC"),
        name: node.name,
        length: readingFile.length,
      });
      length += readingFile.length;
    }
  }

  return { label: path.basename(labelPath), files: files.flat(), length };
}

function getFiles(dirPath: string) {
  //console.log("getFiles",dirPath);
  const filesInFolder = fs.existsSync(dirPath)
    ? fs.readdirSync(dirPath, { withFileTypes: true })
    : [];
  if (!filesInFolder) console.log(`${dirPath}が見つかりませんでした`);
  return filesInFolder;
}

type FileNode = {
  id: string;
  sortKey?: number;
  isWithProject?: boolean;
  dir: string;
  name: string;
  length: {
    lengthInNumber: number;
    lengthInSheet: number;
  };
  children?: FileNode[];
  isClosed?: boolean;
};

let globalCounter = 0;

export function resetCounter() {
  globalCounter = 0;
}

//フォルダーの開閉情報など、キャッシュを扱う必要があるときはcontextを渡す
export function draftsObject(
  dirPath: string,
  context: vscode.ExtensionContext | null = null,
  isRootCall: boolean = true, // トップレベルかどうかのフラグ
): FileNode[] {
  if (isRootCall) {
    const projectPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (projectPath && isWithProject(projectPath)) {
      const withProject = loadWithProjectStructure(projectPath);
      if (withProject) {
        const nodes = withNodesForDirectory(withProject, projectPath, dirPath);
        if (nodes) return draftsObjectFromWithNodes(nodes, context);
      }
      return [];
    }
  }
  const results: FileNode[] = [];
  // トップレベルの呼び出し時のみカウンターをリセット
  if (isRootCall) {
    resetCounter();
  }

  const folderStates = context
    ? context.workspaceState.get<{ [key: string]: boolean }>("folderStates", {})
    : {};

  const filesInFolder = getFiles(dirPath).sort((a, b) =>
    neutralCompare(a.name, b.name),
  );

  for (const dirent of filesInFolder) {
    if (dirent.isDirectory() && dirent.name === "publish") {
      // console.log("publish folder");
    } else if (dirent.name.match(/^\..*/)) {
      // console.log('invisible docs');
    } else if (dirent.isDirectory() && dirent.name === "dict") {
      // console.log("dictionary folder");
    } else if (dirent.isDirectory()) {
      const directoryPath = path.join(dirPath, dirent.name);
      const containerFiles = draftsObject(directoryPath, context, false);

      let containerLength = 0;
      let containerLengthInSheet = 0;
      containerFiles.forEach((element) => {
        containerLength += element.length.lengthInNumber;
        containerLengthInSheet += element.length.lengthInSheet;
      });

      const nodeId = `node_${globalCounter++}`;
      const directory: FileNode = {
        id: nodeId,
        dir: directoryPath,
        name: dirent.name,
        length: {
          lengthInNumber: containerLength,
          lengthInSheet: containerLengthInSheet,
        },
        children: containerFiles,
        isClosed: folderStates[nodeId] ?? true, // キャッシュされた状態を使用
      };

      results.push(directory);
    } else if (
      dirent.isFile() &&
      [getConfig().draftFileType].includes(path.extname(dirent.name))
    ) {
      // 文字数カウントテスト
      let readingFile = fs.readFileSync(
        path.join(dirPath, dirent.name),
        "utf-8",
      );

      const fileNode: FileNode = {
        id: `node_${globalCounter++}`,
        dir: path.join(dirPath, dirent.name),
        name: dirent.name,
        length: getLength(readingFile),
      };

      results.push(fileNode);
    }
  }

  return results;
}

function draftsObjectFromWithNodes(
  nodes: WithProjectNode[],
  context: vscode.ExtensionContext | null,
): FileNode[] {
  const folderStates = context
    ? context.workspaceState.get<{ [key: string]: boolean }>("folderStates", {})
    : {};

  return nodes.map((node) => {
    if (!node.isDirectory) {
      return {
        id: node.id,
        sortKey: node.sortKey,
        isWithProject: true,
        dir: node.absolutePath,
        name: node.name,
        length: getLength(fs.readFileSync(node.absolutePath, "utf8")),
      };
    }

    const children = draftsObjectFromWithNodes(node.children, context);
    const length = children.reduce(
      (total, child) => ({
        lengthInNumber: total.lengthInNumber + child.length.lengthInNumber,
        lengthInSheet: total.lengthInSheet + child.length.lengthInSheet,
      }),
      { lengthInNumber: 0, lengthInSheet: 0 },
    );
    return {
      id: node.id,
      sortKey: node.sortKey,
      isWithProject: true,
      dir: node.absolutePath,
      name: node.name,
      length,
      children,
      isClosed: folderStates[node.id] ?? true,
    };
  }).sort((left, right) => {
    if (
      typeof left.sortKey === "number" &&
      typeof right.sortKey === "number" &&
      left.sortKey !== right.sortKey
    ) {
      return left.sortKey - right.sortKey;
    }
    return 0;
  });
}

export function writeFolderStates(
  context: vscode.ExtensionContext,
  folders: FileNode[],
) {
  const folderStates: CachedFolderState = context.workspaceState.get(
    "folderStates",
    {},
  );

  folders.forEach((folder) => {
    folderStates[folder.id] = folder.isClosed ?? false;
    if (folder.children) {
      writeFolderStates(context, folder.children); // 再帰的に子フォルダーも処理
    }
  });

  context.workspaceState.update("folderStates", folderStates);
}
export function totalLength(dirPath: string): {
  lengthInNumber: number;
  lengthInSheet: number;
} {
  let result = { lengthInNumber: 0, lengthInSheet: 0 };
  const drafts = draftsObject(dirPath);
  drafts.forEach((element) => {
    result.lengthInNumber += element.length.lengthInNumber;
    result.lengthInSheet += element.length.lengthInSheet;
  });
  return result;
}

export function ifFileInDraft(DocumentPath: string | undefined): boolean {
  if (draftRoot() == "" || !DocumentPath) {
    return false;
  }
  //Treeモデル構築
  const tree = new TreeModel();
  const draftTree = tree.parse({ dir: draftRoot(), name: "root", length: 0 });
  //const activeDocumentPath = window.activeTextEditor?.document.uri.fsPath;
  draftsObject(draftRoot()).forEach((element) => {
    const draftNode = tree.parse(element);
    draftTree.addChild(draftNode);
  });
  const activeDocumentObject = draftTree.first(
    (node) => pathsReferToSameFile(node.model.dir, DocumentPath),
  );
  return activeDocumentObject ? true : false;
}

// MARK: 長さの計算
export function getLength(textDocument: string): {
  lengthInNumber: number;
  lengthInSheet: number;
} {
  let docContent = textDocument;
  // カウントに含めない文字を削除する
  docContent = docContent
    .replace(/[ \t\r\f\v]/g, "") // 改行以外の空白文字
    .replace(/《(.+?)》/g, "") // ルビ範囲指定記号とその中の文字
    .replace(/[|｜]/g, "") // ルビ開始記号
    // .replace(/<!--(.+?)-->/, ""); 
    .replace(/<!--[\s\S]*?-->\n*/g, ''); // コメントアウト
  let characterCount = 0;
  let sheetCount = 0;
  if (docContent !== "") {
    characterCount = docContent.replace(/\s/g, "").length;
    const paragraphs = docContent.split(/\r\n|\r|\n/);

    // 各段落の行数を計算して合算
    let lineCount = 0;
    const lineLength = 20;
    for (const [index, paragraph] of paragraphs.entries()) {
      const paragraphLength = paragraph.length;
      if (paragraphLength === 0 && index < paragraphs.length - 1) {
        lineCount += 1;
      } else {
        lineCount += Math.ceil(paragraphLength / lineLength);
      }
    }
    // 行数から原稿用紙の枚数を計算 (1枚あたり20行)
    sheetCount = lineCount / 20;
    // console.log("段落数", paragraphs.length, sheetCount);
  }
  return { lengthInNumber: characterCount, lengthInSheet: sheetCount };
}

type CachedFolderState = { [key: string]: boolean };

export function updateFolderCache(
  context: vscode.ExtensionContext,
  nodeId: string,
  isClosed: boolean,
) {
  const folderStates: CachedFolderState = context.workspaceState.get(
    "folderStates",
    {},
  );
  folderStates[nodeId] = isClosed;
  context.workspaceState.update("folderStates", folderStates);
  cleanUpFolderStates(nodeId, context);
  console.log("folderStates", folderStates);
}

export function getCachedFolderStates(
  context: vscode.ExtensionContext,
): CachedFolderState {
  return context.workspaceState.get("folderStates", {});
}

export function cleanUpFolderStates(
  currentFolderIds: string,
  context: vscode.ExtensionContext,
) {
  const folderStates: CachedFolderState = context.workspaceState.get(
    "folderStates",
    {},
  );

  // 現在のフォルダーIDに存在しないデータを削除
  for (const id in folderStates) {
    if (!currentFolderIds.includes(id)) {
      delete folderStates[id];
    }
  }

  // 更新された状態を再保存
  context.workspaceState.update("folderStates", folderStates);
}
