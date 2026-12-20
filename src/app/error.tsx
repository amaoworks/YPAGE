"use client";

import Link from "next/link";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="center-message">
      <div className="message-card">
        <div className="auth-mark" aria-hidden="true">
          <span className="brand-mark" />
          <span className="auth-mark-label">ERROR{error.digest ? ` · ${error.digest}` : ""}</span>
        </div>
        <h1>页面暂时不可用</h1>
        <p className="hint">加载过程中遇到了意外错误，你可以尝试重新加载或返回导航目录。</p>
        <div className="actions">
          <Link href="/" className="text-btn">返回目录</Link>
          <button type="button" className="inv-btn" onClick={reset}>重试</button>
        </div>
      </div>
    </main>
  );
}
