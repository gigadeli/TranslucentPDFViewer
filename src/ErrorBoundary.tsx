import { Component, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  /** エラー時に表示する内容 */
  fallback: (error: Error, retry: () => void) => ReactNode;
};

/**
 * 描画中のエラーで画面全体が消えるのを防ぐ。
 * 透明ウィンドウでは何も描かれないと「見えないウィンドウ」が残ってしまうため必須。
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    if (this.state.error) return this.props.fallback(this.state.error, () => this.setState({ error: null }));
    return this.props.children;
  }
}
