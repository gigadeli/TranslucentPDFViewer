import { invoke } from "@tauri-apps/api/core";

export type LoadedFile =
  | { kind: "pdf"; path: string; name: string; data: Uint8Array }
  | { kind: "md"; path: string; name: string; text: string };

export const SUPPORTED_EXTENSIONS = ["pdf", "md", "markdown", "txt"];

export function fileName(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

export function dirName(path: string) {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return i >= 0 ? path.slice(0, i) : "";
}

function extension(path: string) {
  return fileName(path).split(".").pop()?.toLowerCase() ?? "";
}

export function isSupported(path: string) {
  return SUPPORTED_EXTENSIONS.includes(extension(path));
}

export async function loadFile(path: string): Promise<LoadedFile> {
  const name = fileName(path);
  if (extension(path) === "pdf") {
    const buf = await invoke<ArrayBuffer>("read_binary", { path });
    return { kind: "pdf", path, name, data: new Uint8Array(buf) };
  }
  if (isSupported(path)) {
    const text = await invoke<string>("read_text", { path });
    return { kind: "md", path, name, text };
  }
  throw new Error(`対応していないファイル形式です: ${name}`);
}

/** パスを正式な形 (絶対パス・実際の大文字小文字) に揃える。同じファイルを二重に開かないため */
export async function normalizePath(path: string): Promise<string> {
  try {
    return await invoke<string>("resolve_path", { path });
  } catch {
    return path;
  }
}
