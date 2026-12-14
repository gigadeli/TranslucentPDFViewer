import { useEffect, useState } from "react";
import type { DocPos } from "../viewers/types";

export type Bookmark = {
  id: string;
  label: string;
  color: string;
  pos: DocPos;
};

export type Settings = {
  /** ページの不透明度 0.1〜1 */
  opacity: number;
  /** 白い紙の部分を透明にする */
  eraseWhite: boolean;
  /** ダーク表示 (PDF は色反転) */
  dark: boolean;
  /** ページの色をネガポジ反転する (PDF / Markdown) */
  invert: boolean;
  /** 幅に合わせた倍率に対するズーム */
  zoom: number;
  /** 常に最前面 */
  pinned: boolean;
  recent: string[];
  /** 開いているタブ (次回起動時に復元) */
  openTabs: string[];
  activeTab: string | null;
  /** ファイルごとの付箋 */
  bookmarks: Record<string, Bookmark[]>;
  /** ファイルごとの最後に読んでいた位置 */
  lastPos: Record<string, DocPos>;
};

const KEY = "translucent-viewer.settings";

const DEFAULTS: Settings = {
  opacity: 0.6,
  eraseWhite: false,
  dark: false,
  invert: false,
  zoom: 1,
  pinned: true,
  recent: [],
  openTabs: [],
  activeTab: null,
  bookmarks: {},
  lastPos: {},
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(load);

  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(settings)), 300);
    return () => clearTimeout(t);
  }, [settings]);

  const update = (patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) =>
    setSettings((s) => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) }));

  return [settings, update] as const;
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** ウィンドウを閉じる直前などに即座に保存する */
export function saveNow(settings: Settings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

export const BOOKMARK_COLORS = ["#facc15", "#f472b6", "#4ade80", "#60a5fa", "#fb923c"];
