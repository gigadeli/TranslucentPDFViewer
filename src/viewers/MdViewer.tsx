import { useImperativeHandle, useLayoutEffect, useMemo, useRef, type MouseEvent, type Ref } from "react";
import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { dirName, isSupported } from "../lib/files";
import { READ_LINE, type DocPos, type ViewerHandle } from "./types";

const isExternal = (url: string) => /^(https?:|mailto:)/i.test(url);
const isAbsoluteUrl = (url: string) => /^([a-z]+:|\/\/|#)/i.test(url);

/** 壊れた % エンコード (例: %E3) でも例外を出さずにデコードする */
function safeDecode(s: string, decode: (s: string) => string = decodeURI) {
  try {
    return decode(s);
  } catch {
    return s;
  }
}

function resolvePath(baseDir: string, rel: string) {
  if (/^[a-z]:[\\/]/i.test(rel) || rel.startsWith("\\\\")) return rel;
  return `${baseDir}\\${safeDecode(rel).replace(/\//g, "\\")}`;
}

/**
 * Markdown 内の HTML から除くタグ。
 * style はアプリ全体の見た目を変えてしまい、form 類は画面の遷移を起こせるため。
 */
const FORBID_TAGS = ["style", "form", "input", "button", "select", "textarea", "option", "meta", "link", "base"];

function createRenderer(baseDir: string) {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    highlight(code, lang) {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      }
      return "";
    },
  });

  // 相対パスの画像は Markdown ファイルの場所を基準に読み込む
  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = String(token.attrGet("src") ?? "");
    if (src && !isAbsoluteUrl(src)) token.attrSet("src", convertFileSrc(resolvePath(baseDir, src)));
    return defaultImage(tokens, idx, options, env, self);
  };

  // 見出しに id を付けてページ内リンク (#見出し) を有効にする
  md.renderer.rules.heading_open = (tokens, idx, options, _env, self) => {
    const title = tokens[idx + 1]?.content ?? "";
    const slug = title.trim().toLowerCase().replace(/[\s]+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "");
    if (slug) tokens[idx].attrSet("id", slug);
    return self.renderToken(tokens, idx, options);
  };
  return md;
}

type Props = {
  text: string;
  path: string;
  zoom: number;
  initialPos?: DocPos;
  onOpenFile: (path: string) => void;
  ref?: Ref<ViewerHandle>;
};

export function MdViewer({ text, path, zoom, initialPos, onOpenFile, ref }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const baseDir = dirName(path);
  const html = useMemo(
    () => DOMPurify.sanitize(createRenderer(baseDir).render(text), { FORBID_TAGS }),
    [text, baseDir],
  );

  const scrollable = () => {
    const el = rootRef.current!;
    return Math.max(1, el.scrollHeight);
  };

  const handle: ViewerHandle = {
    getPos: () => {
      const el = rootRef.current!;
      return { offset: Math.min(1, (el.scrollTop + READ_LINE) / scrollable()) };
    },
    goTo: (pos) => {
      const el = rootRef.current!;
      el.scrollTo({ top: Math.max(0, pos.offset * scrollable() - READ_LINE) });
    },
    ratioOf: (pos) => pos.offset,
    describe: (pos) => {
      // 位置より上にある直近の見出しを名前にする
      const el = rootRef.current!;
      const y = pos.offset * scrollable();
      const rootTop = el.getBoundingClientRect().top - el.scrollTop;
      const headings = [...el.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")];
      // 位置より上の直近の見出し。文書の先頭で見出しより上なら最初の見出し
      let title = headings[0]?.textContent?.trim() ?? "";
      for (const h of headings) {
        if (h.getBoundingClientRect().top - rootTop <= y + 4) title = h.textContent?.trim() ?? "";
      }
      return title || `${Math.round(pos.offset * 100)}%`;
    },
  };
  useImperativeHandle(ref, () => handle);

  // 初期位置 (画像の読み込みで高さが変わるので少し待ってからも合わせる)
  useLayoutEffect(() => {
    if (!initialPos) return;
    handle.goTo(initialPos);
    const t = setTimeout(() => handle.goTo(initialPos), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  // ズームしても同じ場所を見続ける
  const lastPos = useRef<DocPos | undefined>(undefined);
  useLayoutEffect(() => {
    if (lastPos.current) handle.goTo(lastPos.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    if (href.startsWith("#")) {
      const id = safeDecode(href.slice(1), decodeURIComponent);
      rootRef.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth" });
    } else if (isExternal(href)) {
      void openUrl(href);
    } else {
      const target = resolvePath(baseDir, href.split("#")[0]);
      if (isSupported(target)) onOpenFile(target);
    }
  };

  return (
    <div
      ref={rootRef}
      className="md-root"
      style={{ fontSize: `${15 * zoom}px` }}
      onScroll={() => (lastPos.current = handle.getPos())}
    >
      <article className="md-page" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
