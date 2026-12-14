import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { BOOKMARK_COLORS, clamp, saveNow, useSettings, type Bookmark, type Settings } from "./lib/settings";
import { fileName, isSupported, loadFile, normalizePath, SUPPORTED_EXTENSIONS, type LoadedFile } from "./lib/files";
import { PdfViewer } from "./viewers/PdfViewer";
import { MdViewer } from "./viewers/MdViewer";
import type { DocPos, ViewerHandle } from "./viewers/types";
import { BookmarkMarkers, BookmarkPanel } from "./Bookmarks";
import { Icon } from "./Icon";
import { ErrorBoundary } from "./ErrorBoundary";

const win = getCurrentWindow();

type Menu = { x: number; y: number } | null;
type ResizeDir = Parameters<typeof win.startResizeDragging>[0];

type Tab = {
  file: LoadedFile;
  /** 開いた直後に移動する位置 */
  initialPos?: DocPos;
  /** 再読み込みのたびに増やしてビューアを作り直す */
  version: number;
};

const comparePos = (a: DocPos, b: DocPos) => (a.page ?? 0) - (b.page ?? 0) || a.offset - b.offset;

export default function App() {
  const [settings, update] = useSettings();
  const { opacity, eraseWhite, dark, invert, zoom, pinned, recent } = settings;

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [pages, setPages] = useState<Record<string, { current: number; total: number }>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clickThrough, setClickThrough] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [restored, setRestored] = useState(false);

  const viewers = useRef(new Map<string, ViewerHandle>());
  const activeTab = tabs.find((t) => t.file.path === activePath) ?? null;
  const activeViewer = () => (activePath ? viewers.current.get(activePath) : undefined);
  const bookmarks = activePath ? (settings.bookmarks[activePath] ?? []) : [];
  const page = activePath ? pages[activePath] : undefined;

  // 閉じるときに最新の状態を保存できるよう参照を持っておく
  const latest = useRef({ settings, tabs });
  latest.current = { settings, tabs };

  /** 開いている全タブの現在位置を集める */
  const collectPositions = (base: Settings["lastPos"]) => {
    const lastPos = { ...base };
    for (const [path, v] of viewers.current) lastPos[path] = v.getPos();
    return lastPos;
  };

  const showNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice((n) => (n === text ? null : n)), 1500);
  };

  // ---------------- タブ ----------------

  /** ファイルを開く (開いていればそのタブへ切り替える) */
  const openPaths = async (rawPaths: string[], activate = true) => {
    const paths = await Promise.all(rawPaths.map(normalizePath));
    const openNow = new Set(latest.current.tabs.map((t) => t.file.path));
    const loaded: Tab[] = [];
    for (const path of paths) {
      if (openNow.has(path)) continue;
      try {
        const file = await loadFile(path);
        loaded.push({ file, initialPos: latest.current.settings.lastPos[path], version: 0 });
        openNow.add(path);
      } catch (e) {
        setError(String(e));
      }
    }
    if (loaded.length) {
      setTabs((ts) => [...ts, ...loaded.filter((l) => !ts.some((t) => t.file.path === l.file.path))]);
      setError(null);
    }
    const last = paths.filter((p) => openNow.has(p)).pop();
    if (activate && last) setActivePath(last);
    const opened = paths.filter((p) => openNow.has(p));
    if (opened.length) {
      update((s) => ({ recent: [...opened.reverse(), ...s.recent.filter((p) => !opened.includes(p))].slice(0, 8) }));
    }
  };

  const closeTab = (path: string) => {
    const v = viewers.current.get(path);
    if (v) update((s) => ({ lastPos: { ...s.lastPos, [path]: v.getPos() } }));
    viewers.current.delete(path);
    const idx = tabs.findIndex((t) => t.file.path === path);
    const rest = tabs.filter((t) => t.file.path !== path);
    setTabs(rest);
    if (path === activePath) setActivePath(rest[Math.min(idx, rest.length - 1)]?.file.path ?? null);
  };

  const cycleTab = (delta: number) => {
    if (tabs.length < 2) return;
    const idx = tabs.findIndex((t) => t.file.path === activePath);
    setActivePath(tabs[(idx + delta + tabs.length) % tabs.length].file.path);
  };

  const reload = async () => {
    if (!activeTab) return;
    const path = activeTab.file.path;
    try {
      const file = await loadFile(path);
      const pos = activeViewer()?.getPos();
      setTabs((ts) => ts.map((t) => (t.file.path === path ? { file, initialPos: pos, version: t.version + 1 } : t)));
      showNotice("再読み込みしました");
    } catch (e) {
      setError(String(e));
    }
  };

  const openDialog = async () => {
    const picked = await open({
      multiple: true,
      filters: [{ name: "PDF / Markdown", extensions: SUPPORTED_EXTENSIONS }],
    });
    if (picked?.length) void openPaths(picked);
  };

  // ---------------- 付箋 ----------------

  const setBookmarks = (path: string, fn: (list: Bookmark[]) => Bookmark[]) =>
    update((s) => ({ bookmarks: { ...s.bookmarks, [path]: fn(s.bookmarks[path] ?? []) } }));

  const addBookmark = () => {
    const v = activeViewer();
    if (!v || !activePath) return;
    const pos = v.getPos();
    const b: Bookmark = {
      id: crypto.randomUUID(),
      label: v.describe(pos),
      color: BOOKMARK_COLORS[bookmarks.length % BOOKMARK_COLORS.length],
      pos,
    };
    setBookmarks(activePath, (list) => [...list, b].sort((x, y) => comparePos(x.pos, y.pos)));
    showNotice(`付箋を貼りました: ${b.label}`);
  };

  const jumpTo = (b: Bookmark) => activeViewer()?.goTo(b.pos);

  // ---------------- 起動時・イベント ----------------

  useEffect(() => {
    void win.setAlwaysOnTop(pinned);

    (async () => {
      // 前回開いていたタブを復元してから、起動引数のファイルを開く
      const saved = latest.current.settings;
      await openPaths(saved.openTabs, false);
      const args = await invoke<string[]>("get_initial_files");
      if (args.length) await openPaths(args);
      else if (saved.activeTab && saved.openTabs.includes(saved.activeTab)) setActivePath(saved.activeTab);
      else if (saved.openTabs.length) setActivePath(saved.openTabs[saved.openTabs.length - 1]);
      setRestored(true);

      // 全体ショートカットが他のアプリと競合して登録できなかった場合に知らせる
      const failed = await invoke<string[]>("get_shortcut_failures");
      if (failed.length) {
        setError(`${failed.join(" / ")} が他のアプリと競合して使えません。クリック透過の解除や表示の切り替えは、タスクトレイのアイコンから行えます。`);
      }
    })();

    // 読んでいた位置の保存 (閉じる・再読み込みの直前)
    const savePositions = () => {
      const s = latest.current.settings;
      saveNow({ ...s, lastPos: collectPositions(s.lastPos) });
    };
    window.addEventListener("pagehide", savePositions);

    const unlisten = [
      // アプリの起動中に別のファイルを開こうとした (二重起動) → タブとして開く
      listen<string[]>("open-files", (e) => void openPaths(e.payload)),
      listen<boolean>("click-through-changed", (e) => {
        setClickThrough(e.payload);
        setMenu(null);
        setPanelOpen(false);
      }),
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") setDragOver(true);
        else if (p.type === "leave") setDragOver(false);
        else if (p.type === "drop") {
          setDragOver(false);
          const paths = p.paths.filter(isSupported);
          if (paths.length) void openPaths(paths);
          else if (p.paths.length) setError("PDF または Markdown ファイルをドロップしてください");
        }
      }),
      // 閉じる直前に読んでいた位置を保存
      win.onCloseRequested(savePositions),
    ];
    return () => {
      window.removeEventListener("pagehide", savePositions);
      unlisten.forEach((u) => u.then((f) => f()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void win.setAlwaysOnTop(pinned);
  }, [pinned]);

  // 開いているタブを保存 (次回起動時に復元)
  useEffect(() => {
    if (!restored) return;
    update({ openTabs: tabs.map((t) => t.file.path), activeTab: activePath });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, activePath, restored]);

  // 選んだタブがバーからはみ出していたら見える位置までスクロールする
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath, tabs.length]);

  useEffect(() => {
    void win.setTitle(activeTab ? `${activeTab.file.name} - Translucent Viewer` : "Translucent Viewer");
  }, [activeTab]);

  // ---------------- キーボード・ホイール ----------------

  const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcuts.current = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    // WebView 標準の再読み込み (Ctrl+R) と印刷 (入力欄内の Ctrl+P) を無効にする
    if (e.ctrlKey && (key === "r" || key === "p")) e.preventDefault();
    if ((e.target as HTMLElement).matches?.("input[type=text], input:not([type])")) return;
    const k = e.key.toLowerCase();
    const act = (fn: () => void) => (e.preventDefault(), fn());
    if (k === "escape") return (setMenu(null), setPanelOpen(false));
    if (k === "f5") return act(() => void reload());

    // Alt+1〜9: 付箋へ移動
    if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) {
      const b = bookmarks[Number(e.key) - 1];
      return act(() => b && jumpTo(b));
    }
    if (!e.ctrlKey || e.altKey) return;
    if (k === "tab") act(() => cycleTab(e.shiftKey ? -1 : 1));
    else if (k === "b") act(() => (e.shiftKey ? setPanelOpen((o) => !o) : addBookmark()));
    else if (k === "o") act(openDialog);
    else if (k === "w") act(() => activePath && closeTab(activePath));
    else if (k === "p") act(() => update({ pinned: !pinned }));
    else if (k === "e") act(() => update({ eraseWhite: !eraseWhite }));
    else if (k === "d") act(() => update({ dark: !dark }));
    else if (k === "i") act(() => update({ invert: !invert }));
    else if (k === "arrowup") act(() => update({ opacity: clamp(opacity + 0.05, 0.1, 1) }));
    else if (k === "arrowdown") act(() => update({ opacity: clamp(opacity - 0.05, 0.1, 1) }));
    else if (k === "=" || k === "+" || k === ";") act(() => update({ zoom: clamp(zoom * 1.1, 0.25, 5) }));
    else if (k === "-") act(() => update({ zoom: clamp(zoom / 1.1, 0.25, 5) }));
    else if (k === "0") act(() => update({ zoom: 1 }));
    else if (/^[1-9]$/.test(k)) act(() => update({ opacity: Number(k) / 10 }));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => shortcuts.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl+ホイール = ズーム, Alt+ホイール = 透明度
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        update((s) => ({ zoom: clamp(s.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), 0.25, 5) }));
      } else if (e.altKey) {
        e.preventDefault();
        update((s) => ({ opacity: clamp(s.opacity + (e.deltaY < 0 ? 0.05 : -0.05), 0.1, 1) }));
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------- 表示 ----------------

  const resizeHandles: [string, ResizeDir][] = [
    ["n", "North"], ["s", "South"], ["e", "East"], ["w", "West"],
    ["ne", "NorthEast"], ["nw", "NorthWest"], ["se", "SouthEast"], ["sw", "SouthWest"],
  ];

  const setClickThroughMode = (enabled: boolean) =>
    invoke("set_click_through", { enabled }).catch((e) => setError(String(e)));

  const style = { "--content-opacity": opacity } as CSSProperties;
  const classes = [
    "app",
    dark && "dark",
    invert && "invert",
    eraseWhite && "erase",
    clickThrough && "through",
    (menu || panelOpen) && "menu-open",
  ]
    .filter(Boolean)
    .join(" ");

  const registerViewer = (path: string) => (h: ViewerHandle | null) => {
    if (h) viewers.current.set(path, h);
    else viewers.current.delete(path);
  };

  return (
    <div
      className={classes}
      style={style}
      onContextMenu={(e) => {
        e.preventDefault();
        setPanelOpen(false);
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onMouseDown={(e) => {
        const t = e.target as HTMLElement;
        if (menu && !t.closest(".menu")) setMenu(null);
        if (panelOpen && !t.closest(".panel, .note-button")) setPanelOpen(false);
      }}
    >
      {resizeHandles.map(([cls, dir]) => (
        <div key={cls} className={`resize resize-${cls}`} onMouseDown={() => void win.startResizeDragging(dir)} />
      ))}

      <header className="bar" data-tauri-drag-region>
        <nav
          ref={tabsRef}
          className="tabs"
          data-tauri-drag-region
          onWheel={(e) => {
            // タブが多いときはホイールで左右にスクロール
            if (!e.ctrlKey && !e.altKey) e.currentTarget.scrollLeft += e.deltaY;
          }}
        >
          {tabs.length === 0 && <span className="title" data-tauri-drag-region>Translucent Viewer</span>}
          {tabs.map((t) => (
            <div
              key={t.file.path}
              className={`tab ${t.file.path === activePath ? "active" : ""}`}
              title={t.file.path}
              onMouseDown={(e) => {
                if (e.button === 1) (e.preventDefault(), closeTab(t.file.path)); // 中クリックで閉じる
              }}
              onClick={() => setActivePath(t.file.path)}
            >
              <span className="tab-name">{t.file.name}</span>
              <button
                className="tab-close"
                title="タブを閉じる (Ctrl+W)"
                onClick={(e) => (e.stopPropagation(), closeTab(t.file.path))}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
        </nav>

        {page && <span className="num page">{page.current} / {page.total}</span>}

        <label className="opacity" title="ページの不透明度 (Alt+ホイール)">
          <Icon name="opacity" />
          <input
            type="range"
            min={10}
            max={100}
            value={Math.round(opacity * 100)}
            onChange={(e) => update({ opacity: Number(e.target.value) / 100 })}
          />
          <span className="num">{Math.round(opacity * 100)}%</span>
        </label>

        <div className="group" title="ズーム (Ctrl+ホイール)">
          <button onClick={() => update({ zoom: clamp(zoom / 1.1, 0.25, 5) })}><Icon name="minus" /></button>
          <button className="num" onClick={() => update({ zoom: 1 })}>{Math.round(zoom * 100)}%</button>
          <button onClick={() => update({ zoom: clamp(zoom * 1.1, 0.25, 5) })}><Icon name="plus" /></button>
        </div>

        <div className="group">
          <button onClick={openDialog} title="開く (Ctrl+O)"><Icon name="folder" /></button>
          <button
            className={`note-button ${panelOpen ? "on" : ""}`}
            disabled={!activeTab}
            onClick={() => setPanelOpen((o) => !o)}
            title="付箋 (Ctrl+B で貼る / Ctrl+Shift+B で一覧)"
          >
            <Icon name="note" />
          </button>
          <button className={invert ? "on" : ""} onClick={() => update({ invert: !invert })} title="色をネガポジ反転 (Ctrl+I)">
            <Icon name="invert" />
          </button>
          <button className={eraseWhite ? "on" : ""} onClick={() => update({ eraseWhite: !eraseWhite })} title="白背景を消す (Ctrl+E)">
            <Icon name="erase" />
          </button>
          <button className={pinned ? "on" : ""} onClick={() => update({ pinned: !pinned })} title="常に最前面 (Ctrl+P)">
            <Icon name="pin" />
          </button>
          <button onClick={() => setClickThroughMode(true)} title="クリック透過 (Ctrl+Alt+T で切替)">
            <Icon name="through" />
          </button>
          <button onClick={() => void win.minimize()} title="最小化"><Icon name="min" /></button>
          <button className="close" onClick={() => void win.close()} title="閉じる"><Icon name="close" /></button>
        </div>
      </header>

      <main className="content">
        {tabs.map((t) => {
          const path = t.file.path;
          const active = path === activePath;
          return (
            <div key={`${path}#${t.version}`} className={`tab-view ${active ? "" : "hidden"}`}>
              <ErrorBoundary
                fallback={(err, retry) => (
                  <div className="empty">
                    <p>このファイルを表示できませんでした</p>
                    <p className="crash-message">{err.message}</p>
                    <button className="retry" onClick={retry}>もう一度試す</button>
                  </div>
                )}
              >
              {t.file.kind === "pdf" ? (
                <PdfViewer
                  ref={registerViewer(path)}
                  data={t.file.data}
                  zoom={zoom}
                  erase={eraseWhite}
                  active={active}
                  initialPos={t.initialPos}
                  onPageChange={(current, total) => setPages((p) => ({ ...p, [path]: { current, total } }))}
                  onError={setError}
                />
              ) : (
                <MdViewer
                  ref={registerViewer(path)}
                  text={t.file.text}
                  path={path}
                  zoom={zoom}
                  initialPos={t.initialPos}
                  onOpenFile={(p) => void openPaths([p])}
                />
              )}
              </ErrorBoundary>
            </div>
          );
        })}

        {activeTab && bookmarks.length > 0 && (
          <BookmarkMarkers
            bookmarks={bookmarks}
            ratioOf={(b) => activeViewer()?.ratioOf(b.pos) ?? 0}
            onJump={jumpTo}
          />
        )}

        {tabs.length === 0 && (
          <div className="empty" onDoubleClick={openDialog}>
            <Icon name="file" />
            <p>ファイルをドロップ、または <kbd>Ctrl</kbd>+<kbd>O</kbd></p>
          </div>
        )}
      </main>

      {panelOpen && activeTab && (
        <BookmarkPanel
          bookmarks={bookmarks}
          where={(b) => (b.pos.page ? `p.${b.pos.page}` : `${Math.round(b.pos.offset * 100)}%`)}
          onAdd={addBookmark}
          onJump={jumpTo}
          onRename={(b, label) => setBookmarks(activeTab.file.path, (list) => list.map((x) => (x.id === b.id ? { ...x, label } : x)))}
          onDelete={(b) => setBookmarks(activeTab.file.path, (list) => list.filter((x) => x.id !== b.id))}
        />
      )}

      {dragOver && <div className="drop-overlay">ここにドロップして開く</div>}
      {error && (
        <div className="toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      {notice && !error && <div className="toast info">{notice}</div>}
      {clickThrough && (
        <div className="through-badge">
          <Icon name="through" />
          <span>クリック透過中 — Ctrl+Alt+T またはトレイアイコンで解除</span>
        </div>
      )}

      {menu && (
        <ul
          className="menu"
          style={{ left: Math.max(0, Math.min(menu.x, window.innerWidth - 240)), top: Math.max(0, Math.min(menu.y, window.innerHeight - 420)) }}
          onClick={() => setMenu(null)}
        >
          <li onClick={openDialog}>開く…<kbd>Ctrl+O</kbd></li>
          {activeTab && <li onClick={() => void reload()}>再読み込み<kbd>F5</kbd></li>}
          {activeTab && <li onClick={() => closeTab(activeTab.file.path)}>タブを閉じる<kbd>Ctrl+W</kbd></li>}
          {activeTab && <li className="sep" />}
          {activeTab && <li onClick={addBookmark}>ここに付箋を貼る<kbd>Ctrl+B</kbd></li>}
          {activeTab && <li onClick={() => setPanelOpen(true)}>付箋の一覧<kbd>Ctrl+Shift+B</kbd></li>}
          {recent.length > 0 && <li className="sep" />}
          {recent.slice(0, 6).map((p) => (
            <li key={p} className="recent" title={p} onClick={() => void openPaths([p])}>
              {fileName(p)}
            </li>
          ))}
          <li className="sep" />
          <li className={eraseWhite ? "checked" : ""} onClick={() => update({ eraseWhite: !eraseWhite })}>白背景を消す<kbd>Ctrl+E</kbd></li>
          <li className={dark ? "checked" : ""} onClick={() => update({ dark: !dark })}>ダーク表示<kbd>Ctrl+D</kbd></li>
          <li className={invert ? "checked" : ""} onClick={() => update({ invert: !invert })}>色をネガポジ反転<kbd>Ctrl+I</kbd></li>
          <li className={pinned ? "checked" : ""} onClick={() => update({ pinned: !pinned })}>常に最前面<kbd>Ctrl+P</kbd></li>
          <li onClick={() => setClickThroughMode(true)}>クリック透過<kbd>Ctrl+Alt+T</kbd></li>
          <li className="sep" />
          <li onClick={() => void win.close()}>ウィンドウを閉じる</li>
        </ul>
      )}
    </div>
  );
}
