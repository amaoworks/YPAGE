import Link from "next/link";

export default function NotFound() {
  return (
    <main className="center-message">
      <div className="message-card">
        <div className="auth-mark" aria-hidden="true">
          <span className="brand-mark" />
          <span className="auth-mark-label">404 · NOT FOUND</span>
        </div>
        <h1>页面不存在</h1>
        <p className="hint">你访问的地址可能已移动或不存在，请返回导航主页查看可用服务。</p>
        <Link href="/" className="inv-btn">返回目录</Link>
      </div>
    </main>
  );
}
