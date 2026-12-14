import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary
      fallback={(error) => (
        <div className="crash" data-tauri-drag-region>
          <p className="crash-title">表示中にエラーが発生しました</p>
          <p className="crash-message">{error.message}</p>
          <div className="crash-actions">
            <button onClick={() => location.reload()}>再読み込み</button>
            <button onClick={() => void getCurrentWindow().close()}>閉じる</button>
          </div>
        </div>
      )}
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
