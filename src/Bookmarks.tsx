import { useState } from "react";
import type { Bookmark } from "./lib/settings";
import { Icon } from "./Icon";

/** 文書の右端に貼られた付箋 (縦位置 = 文書内の位置)。クリックでその場所へ移動 */
export function BookmarkMarkers({
  bookmarks,
  ratioOf,
  onJump,
}: {
  bookmarks: Bookmark[];
  ratioOf: (b: Bookmark) => number;
  onJump: (b: Bookmark) => void;
}) {
  return (
    <div className="markers">
      {bookmarks.map((b, i) => (
        <button
          key={b.id}
          className="marker"
          style={{ top: `calc(44px + (100% - 72px) * ${ratioOf(b)})`, background: b.color }}
          title={`${b.label}${i < 9 ? `  (Alt+${i + 1})` : ""}`}
          onClick={() => onJump(b)}
        >
          {i < 9 ? i + 1 : ""}
        </button>
      ))}
    </div>
  );
}

/** 付箋の一覧 (追加・移動・名前の変更・削除) */
export function BookmarkPanel({
  bookmarks,
  where,
  onAdd,
  onJump,
  onRename,
  onDelete,
}: {
  bookmarks: Bookmark[];
  where: (b: Bookmark) => string;
  onAdd: () => void;
  onJump: (b: Bookmark) => void;
  onRename: (b: Bookmark, label: string) => void;
  onDelete: (b: Bookmark) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div className="panel" onMouseDown={(e) => e.stopPropagation()}>
      <button className="panel-add" onClick={onAdd}>
        <Icon name="plus" /> 今の場所に付箋を貼る <kbd>Ctrl+B</kbd>
      </button>
      {bookmarks.length === 0 && <p className="panel-empty">付箋はまだありません</p>}
      <ul>
        {bookmarks.map((b, i) => (
          <li key={b.id} onClick={() => editing !== b.id && onJump(b)}>
            <span className="dot" style={{ background: b.color }}>{i < 9 ? i + 1 : ""}</span>
            {editing === b.id ? (
              <input
                autoFocus
                defaultValue={b.label}
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  onRename(b, e.currentTarget.value.trim() || b.label);
                  setEditing(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setEditing(null);
                  e.stopPropagation();
                }}
              />
            ) : (
              <span className="label" title="ダブルクリックで名前を変更" onDoubleClick={(e) => (e.stopPropagation(), setEditing(b.id))}>
                {b.label}
              </span>
            )}
            <span className="where">{where(b)}</span>
            <button
              title="名前を変更"
              onClick={(e) => (e.stopPropagation(), setEditing(b.id))}
            >
              <Icon name="edit" />
            </button>
            <button
              title="削除"
              onClick={(e) => (e.stopPropagation(), onDelete(b))}
            >
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
