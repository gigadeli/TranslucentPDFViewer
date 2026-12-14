import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { READ_LINE, type DocPos, type ViewerHandle } from "./types";

GlobalWorkerOptions.workerSrc = workerUrl;

const PAGE_GAP = 12;
const SIDE_PADDING = 16;
/** 1 ページの canvas の上限 (画素数と一辺)。拡大しすぎてもメモリを使い切らないように */
const MAX_CANVAS_PIXELS = 16_777_216;
const MAX_CANVAS_SIDE = 16_384;

/** 画面の解像度に合わせた描画倍率。上限を超える場合は下げる (少しぼやけるが表示は保つ) */
function outputScale(width: number, height: number) {
  const dpr = window.devicePixelRatio || 1;
  const byPixels = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  return Math.min(dpr, byPixels, MAX_CANVAS_SIDE / width, MAX_CANVAS_SIDE / height);
}

type Size = { width: number; height: number };

/**
 * 白を透明に変換する (GIMP の "Color to Alpha" と同じ考え方)。
 * 白い紙は完全に透明、文字のアンチエイリアスはなめらかなまま残る。
 */
function eraseWhite(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const m = 255 - Math.min(r, g, b); // 白からの距離 = 残すべき不透明度
    if (m === 0) {
      d[i + 3] = 0;
      continue;
    }
    const k = 255 / m;
    d[i] = 255 - (255 - r) * k;
    d[i + 1] = 255 - (255 - g) * k;
    d[i + 2] = 255 - (255 - b) * k;
    d[i + 3] = (d[i + 3] * m) / 255;
  }
  ctx.putImageData(img, 0, 0);
}

type PageProps = {
  doc: PDFDocumentProxy;
  pageNumber: number;
  base: Size;
  scale: number;
  erase: boolean;
  root: HTMLElement;
  active: boolean;
};

function PdfPage({ doc, pageNumber, base, scale, erase, root, active }: PageProps) {
  const divRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  // 画面の近くにあるページだけ描画する
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), {
      root,
      rootMargin: "150% 0px",
    });
    io.observe(divRef.current!);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const textDiv = textRef.current!;
    if (!near || !active) {
      canvas.width = canvas.height = 0; // メモリ解放
      textDiv.replaceChildren();
      return;
    }
    let task: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    let cancelled = false;

    (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const out = outputScale(viewport.width, viewport.height);
      const w = Math.floor(viewport.width * out);
      const h = Math.floor(viewport.height * out);

      // 描画は裏の canvas で行い、完成してから差し替える (ちらつき防止)
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const ctx = off.getContext("2d", { willReadFrequently: erase })!;
      task = page.render({
        canvas: off,
        canvasContext: ctx,
        viewport,
        transform: out !== 1 ? [out, 0, 0, out, 0, 0] : undefined,
        background: "#ffffff",
      });
      try {
        await task.promise;
      } catch {
        return; // キャンセル
      }
      if (cancelled) return;
      if (erase) eraseWhite(ctx, w, h);
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(off, 0, 0);
      off.width = off.height = 0; // 裏の canvas のメモリをすぐ解放

      // 文字選択用のテキストレイヤー
      textDiv.replaceChildren();
      textLayer = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: textDiv,
        viewport,
      });
      await textLayer.render().catch(() => {});
    })();

    return () => {
      cancelled = true;
      task?.cancel();
      textLayer?.cancel();
    };
  }, [near, active, doc, pageNumber, scale, erase]);

  const width = Math.floor(base.width * scale);
  const height = Math.floor(base.height * scale);
  return (
    <div
      ref={divRef}
      className="pdf-page"
      data-page={pageNumber}
      style={{
        width,
        height,
        ["--total-scale-factor" as string]: scale,
        ["--scale-round-x" as string]: "1px",
        ["--scale-round-y" as string]: "1px",
      }}
    >
      <canvas ref={canvasRef} style={{ width, height }} />
      <div ref={textRef} className="textLayer" />
    </div>
  );
}

const PAD_TOP = 40; // .pdf-root の padding-top と合わせる

type Props = {
  data: Uint8Array;
  zoom: number;
  erase: boolean;
  /** 表示中のタブか (非表示タブは描画しない) */
  active: boolean;
  /** 読み込み後に移動する位置 */
  initialPos?: DocPos;
  onPageChange: (current: number, total: number) => void;
  onError: (message: string) => void;
  ref?: Ref<ViewerHandle>;
};

export function PdfViewer({ data, zoom, erase, active, initialPos, onPageChange, onError, ref }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [sizes, setSizes] = useState<Size[]>([]);
  const [width, setWidth] = useState(0);
  const pendingPos = useRef<DocPos | undefined>(initialPos);

  // 読み込み
  useEffect(() => {
    let destroyed = false;
    const task = getDocument({
      data: data.slice(), // pdf.js はバッファを転送してしまうのでコピーを渡す
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
      iccUrl: "/pdfjs/iccs/",
    });
    task.promise.then(
      async (d) => {
        const list: Size[] = [];
        for (let i = 1; i <= d.numPages; i++) {
          const vp = (await d.getPage(i)).getViewport({ scale: 1 });
          list.push({ width: vp.width, height: vp.height });
        }
        if (destroyed) return;
        rootRef.current?.scrollTo(0, 0);
        setSizes(list);
        setDoc(d);
        onPageChange(1, d.numPages);
      },
      (e) => !destroyed && onError(`PDF を開けませんでした: ${e?.message ?? e}`),
    );
    return () => {
      destroyed = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // ウィンドウ幅の追従
  useEffect(() => {
    const el = rootRef.current!;
    let t: ReturnType<typeof setTimeout>;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (!el.clientWidth) return; // 非表示中
      clearTimeout(t);
      t = setTimeout(() => setWidth(el.clientWidth), first ? 0 : 120);
      first = false;
    });
    ro.observe(el);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, []);

  const maxWidth = Math.max(1, ...sizes.map((s) => s.width));
  const fitScale = width > 0 ? (width - SIDE_PADDING * 2) / maxWidth : 1;
  const scale = Math.max(0.1, fitScale * zoom);

  // ---- 位置計算 (ページの描画高さは PdfPage と同じく floor) ----
  const pageHeight = (i: number) => Math.floor(sizes[i].height * scale);
  const pageTop = (i: number) => {
    let y = PAD_TOP;
    for (let j = 0; j < i; j++) y += pageHeight(j) + PAGE_GAP;
    return y;
  };
  const totalHeight = () => (sizes.length ? pageTop(sizes.length - 1) + pageHeight(sizes.length - 1) : 1);

  const posAt = (y: number): DocPos => {
    for (let i = 0; i < sizes.length; i++) {
      const top = pageTop(i);
      const h = pageHeight(i);
      if (y < top + h) {
        return { page: i + 1, offset: Math.min(1, Math.max(0, (y - top) / h)) };
      }
    }
    return { page: sizes.length, offset: 1 };
  };
  const yOf = (pos: DocPos) => {
    const i = Math.min(sizes.length, Math.max(1, pos.page ?? 1)) - 1;
    return pageTop(i) + pos.offset * pageHeight(i);
  };

  const handle: ViewerHandle = {
    getPos: () => posAt((rootRef.current?.scrollTop ?? 0) + READ_LINE),
    goTo: (pos) => {
      if (!sizes.length) {
        pendingPos.current = pos;
        return;
      }
      rootRef.current?.scrollTo({ top: Math.max(0, yOf(pos) - READ_LINE) });
    },
    ratioOf: (pos) => (sizes.length ? yOf(pos) / totalHeight() : 0),
    describe: (pos) => `p.${pos.page ?? 1}`,
  };
  useImperativeHandle(ref, () => handle);

  // 読み込み完了・幅確定後に初期位置へ
  useLayoutEffect(() => {
    if (pendingPos.current && sizes.length && width > 0) {
      handle.goTo(pendingPos.current);
      pendingPos.current = undefined;
    }
  });

  // ズームしても同じ場所を見続ける
  const lastPos = useRef<DocPos | undefined>(undefined);
  useLayoutEffect(() => {
    if (lastPos.current && sizes.length) handle.goTo(lastPos.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  const currentPage = () => handle.getPos().page ?? 1;

  const onScroll = () => {
    if (!sizes.length) return;
    lastPos.current = handle.getPos();
    // ページ番号の表示は画面の上 1/3 の位置で判定する
    const root = rootRef.current!;
    onPageChange(posAt(root.scrollTop + root.clientHeight / 3).page ?? 1, sizes.length);
  };

  // ← → でページ送り
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || !sizes.length) return;
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!delta) return;
      e.preventDefault();
      const target = Math.min(sizes.length, Math.max(1, currentPage() + delta));
      handle.goTo({ page: target, offset: 0 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div ref={rootRef} className="pdf-root" onScroll={onScroll}>
      {doc &&
        rootRef.current &&
        sizes.map((s, i) => (
          <PdfPage
            key={i}
            doc={doc}
            pageNumber={i + 1}
            base={s}
            scale={scale}
            erase={erase}
            root={rootRef.current!}
            active={active}
          />
        ))}
    </div>
  );
}
