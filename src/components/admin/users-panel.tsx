"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { apiSend } from "@/lib/client/api";
import { AccountForm } from "@/components/account-form";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { usePortal } from "@/components/shell";
import type { ConfirmState } from "./confirm-dialog";

type DirectoryUser = {
  username: string;
  email: string;
  isOwner: boolean;
};

export function UsersPanel({
  onRequestConfirm,
}: {
  onRequestConfirm: (next: ConfirmState) => void;
}) {
  const { data, notify } = usePortal();
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetting, setResetting] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await apiSend<{ users: DirectoryUser[] }>("/api/directory/users", "GET");
      setUsers(payload.users);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法获取用户列表");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function submitReset() {
    if (!resetTarget) return;
    if (newPassword.length < 8) {
      setResetError("密码至少需要 8 个字符");
      return;
    }
    setResetting(true);
    setResetError("");
    try {
      await apiSend(`/api/directory/users/${encodeURIComponent(resetTarget)}`, "PATCH", { password: newPassword });
      notify(`已重置「${resetTarget}」的密码`, { tone: "success" });
      setResetTarget(null);
      setNewPassword("");
    } catch (caught) {
      setResetError(caught instanceof Error ? caught.message : "重置密码失败");
    } finally {
      setResetting(false);
    }
  }

  function askDeleteUser(user: DirectoryUser) {
    onRequestConfirm({
      title: "删除用户",
      body: `确定删除账号「${user.username}」？删除后该账号将无法继续登录 YPAGE 及接入 ${data.oidc.brandName} 的应用。`,
      label: "删除账号",
      danger: true,
      run: async () => {
        await apiSend(`/api/directory/users/${encodeURIComponent(user.username)}`, "DELETE");
        notify(`已删除账号「${user.username}」`, { tone: "success" });
        await loadUsers();
      },
    });
  }

  return (
    <div className="users-layout">
      <div className="settings">
        <div className="settings-head">
          <div>
            <h2>已有账号</h2>
            <p className="kicker">管理 {data.oidc.brandName} 目录中的登录账号，可重置密码或移除成员</p>
          </div>
          <button type="button" className="text-btn" disabled={loading} onClick={() => void loadUsers()}>
            <RefreshCw size={13} strokeWidth={1.8} />
            <span>{loading ? "加载中…" : "刷新"}</span>
          </button>
        </div>

        {error ? <p className="form-error user-status">{error}</p> : null}

        {!loading && !error && users.length === 0 ? (
          <div className="group-empty">
            <span>目录中暂无其他账号。</span>
          </div>
        ) : null}

        {users.length > 0 ? (
          <div className="user-list">
            {users.map((user) => (
              <div key={user.username} className="user-row">
                <div className="user-row-meta">
                  <span className="user-row-name">
                    <strong>{user.username}</strong>
                    {user.isOwner ? <span className="badge-pass">管理员</span> : null}
                  </span>
                  {user.email ? <span className="domain">{user.email}</span> : null}
                </div>
                <div className="section-actions">
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => {
                      setResetTarget(user.username);
                      setNewPassword("");
                      setResetError("");
                    }}
                  >
                    <KeyRound size={13} strokeWidth={1.8} />
                    <span>重置密码</span>
                  </button>
                  {!user.isOwner ? (
                    <button type="button" className="text-btn danger-btn" onClick={() => askDeleteUser(user)}>
                      <Trash2 size={13} strokeWidth={1.8} />
                      <span>删除</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <AccountForm embedded onCreated={() => void loadUsers()} />

      {resetTarget ? (
        <Modal
          onClose={() => {
            if (!resetting) setResetTarget(null);
          }}
          className="confirm"
          labelledBy="reset-pwd-title"
        >
          <form
            className="confirm-body"
            onSubmit={(event) => {
              event.preventDefault();
              void submitReset();
            }}
          >
            <h2 id="reset-pwd-title">重置密码 · {resetTarget}</h2>
            <p>为用户「{resetTarget}」设置新的登录密码（至少 8 位）。</p>
            <div className="modal-field">
              <Field label="新密码">
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={256}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </Field>
            </div>
            {resetError ? <p className="form-error">{resetError}</p> : null}
            <div className="actions">
              <button type="button" className="text-btn" disabled={resetting} onClick={() => setResetTarget(null)}>
                取消
              </button>
              <button type="submit" className="inv-btn" disabled={resetting}>
                {resetting ? "保存中…" : "确认重置"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
