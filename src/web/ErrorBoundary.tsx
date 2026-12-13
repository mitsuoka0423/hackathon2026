import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

/** 画面の描画で想定外のエラーが起きても、真っ白にせず再読み込みを案内する */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error("render error", error, info.componentStack);
	}

	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<div className="boot" role="alert" style={{ flexDirection: "column", gap: 12 }}>
				<p>画面の表示中にエラーが発生しました。</p>
				<button className="btn" onClick={() => window.location.reload()} type="button">
					再読み込みする
				</button>
			</div>
		);
	}
}
