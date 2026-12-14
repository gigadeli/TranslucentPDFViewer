/**
 * 文書内の位置。
 * - PDF: page (1 始まり) + そのページ内の縦位置 offset (0〜1)
 * - Markdown: offset = 文書全体に対する縦位置 (0〜1)
 * ズームやウィンドウ幅が変わっても同じ場所を指せるよう、割合で持つ。
 */
export type DocPos = { page?: number; offset: number };

export interface ViewerHandle {
  /** 今見ている位置 (画面上端付近) */
  getPos(): DocPos;
  /** 指定位置へスクロール */
  goTo(pos: DocPos): void;
  /** 文書全体に対する縦位置 0〜1 (付箋マーカーの表示用) */
  ratioOf(pos: DocPos): number;
  /** 位置の見出し (付箋の初期名) */
  describe(pos: DocPos): string;
}

/** 画面上端からこの距離 (px) の位置を「今見ている位置」とする (バーの高さぶん下げる) */
export const READ_LINE = 48;
