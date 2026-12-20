"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Pencil, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { apiSend } from "@/lib/client/api";
import type { Directory, DirectoryGroup, DirectoryUser } from "@/lib/portal-types";
import { monogram } from "@/lib/view";
import { AccountForm } from "@/components/account-form";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PasswordInput } from "@/components/ui/password-input";
import { usePortal } from "@/components/shell";
import type { ConfirmState } from "./confirm-dialog";

type GroupEditor = { kind: "group"; group?: DirectoryGroup } | { kind: "membership"; user: DirectoryUser };
const groupsPath = "/api/directory/groups";

export function UsersPanel({
  onRequestConfirm,
}: {
  onRequestConfirm: (next: ConfirmState) => void;
}) {
  const { data, notify, refresh } = usePortal();
  const [{ users, groups }, setDirectory] = useState<Directory>({ users: [], groups: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetting, setResetting] = useState(false);
  const [groupEditor, setGroupEditor] = useState<GroupEditor | null>(null);
  const [groupError, setGroupError] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);
  const [changingRole, setChangingRole] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setDirectory(await apiSend<Directory>("/api/directory/users", "GET"));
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

  async function changeCatalogRole(user: DirectoryUser, canEditCatalog: boolean) {
    setChangingRole(true);
    try {
      await apiSend(`/api/directory/users/${encodeURIComponent(user.username)}/catalog-role`, "PUT", { canEditCatalog });
      setDirectory((current) => ({
        ...current,
        users: current.users.map((item) => item.username === user.username ? { ...item, canEditCatalog } : item),
      }));
      notify(`已更新「${user.username}」的目录权限`, { tone: "success" });
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "无法更新目录权限", { tone: "error" });
    } finally {
      setChangingRole(false);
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

  function openGroupEditor(editor: GroupEditor) {
    setGroupError("");
    setGroupEditor(editor);
  }

  async function saveGroupEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupEditor || savingGroup) return;
    const fields = new FormData(event.currentTarget);
    setSavingGroup(true);
    setGroupError("");
    try {
      if (groupEditor.kind === "membership") {
        await apiSend(`/api/directory/users/${encodeURIComponent(groupEditor.user.username)}/groups`, "PUT", {
          groupIds: fields.getAll("groupIds"),
        });
        notify(`已更新「${groupEditor.user.username}」的用户组`, { tone: "success" });
      } else {
        const { group } = groupEditor;
        await apiSend(group ? `${groupsPath}/${group.id}` : groupsPath, group ? "PATCH" : "POST", { name: fields.get("name") });
        notify(group ? "已更新用户组" : "已新建用户组", { tone: "success" });
      }
      setGroupEditor(null);
      await loadUsers();
      await refresh().catch(() => undefined);
    } catch (caught) {
      setGroupError(caught instanceof Error ? caught.message : "无法保存用户组");
    } finally {
      setSavingGroup(false);
    }
  }

  function askDeleteGroup(group: DirectoryGroup) {
    onRequestConfirm({
      title: "删除用户组",
      body: `删除「${group.name}」会移除该组的成员关系和应用授权。`,
      label: "删除用户组",
      danger: true,
      run: async () => {
        await apiSend(`${groupsPath}/${group.id}`, "DELETE");
        notify(`已删除用户组「${group.name}」`, { tone: "success" });
        await loadUsers();
        await refresh().catch(() => undefined);
      },
    });
  }

  return (
    <div className="users-layout">
      <div className="settings">
        <div className="settings-head">
          <div>
            <h2>已有账号</h2>
            <p className="kicker">为 {data.oidc.brandName} 账号分配用户组、重置密码或移除成员</p>
          </div>
          <button type="button" className="text-btn" disabled={loading} onClick={() => void loadUsers()}>
            <RefreshCw size={13} strokeWidth={1.8} className={loading ? "spin" : undefined} />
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
                <div className="user-row-lead">
                  <span className={user.isOwner ? "user-avatar is-owner" : "user-avatar"} aria-hidden="true">
                    {monogram(user.username)}
                  </span>
                  <div className="user-row-meta">
                    <span className="user-row-name">
                      <strong>{user.username}</strong>
                      {user.isOwner ? <span className="badge-pass">管理员</span> : null}
                    </span>
                    {user.email ? <span className="domain">{user.email}</span> : null}
                    {user.groupIds.length > 0 ? (
                      <div className="user-group-tags" aria-label="所属用户组">
                        {groups.filter((group) => user.groupIds.includes(group.id)).map((group) => (
                          <span className="tag-mono" key={group.id}>{group.name}</span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="section-actions">
                  {!user.isOwner ? (
                    <select
                      className="select-sm"
                      aria-label={`${user.username} 的目录权限`}
                      value={user.canEditCatalog ? "editor" : "viewer"}
                      disabled={loading || changingRole}
                      onChange={(event) => void changeCatalogRole(user, event.target.value === "editor")}
                    >
                      <option value="viewer">只读成员</option>
                      <option value="editor">目录编辑者</option>
                    </select>
                  ) : null}
                  <button type="button" className="text-btn" disabled={loading || groups.length === 0}
                    onClick={() => openGroupEditor({ kind: "membership", user })}>
                    <Users size={13} strokeWidth={1.8} />
                    <span>分配用户组</span>
                  </button>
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

      <section className="settings" aria-labelledby="directory-groups-title">
        <div className="settings-head">
          <div>
            <h2 id="directory-groups-title">用户组</h2>
            <p className="kicker">接入 {data.oidc.brandName} 的应用可通过 OIDC 读取账号所属的用户组。</p>
          </div>
          <button type="button" className="inv-btn" disabled={loading} onClick={() => openGroupEditor({ kind: "group" })}>
            <Plus size={14} strokeWidth={1.8} />
            新建用户组
          </button>
        </div>
        {groups.length > 0 ? (
          <div className="user-list">
            {groups.map((group) => (
              <div key={group.id} className="user-row">
                <strong className="user-row-name">{group.name}</strong>
                <div className="section-actions">
                  <button type="button" className="text-btn" disabled={loading}
                    onClick={() => openGroupEditor({ kind: "group", group })}>
                    <Pencil size={13} strokeWidth={1.8} />
                    重命名
                  </button>
                  <button type="button" className="text-btn danger-btn" disabled={loading} onClick={() => askDeleteGroup(group)}>
                    <Trash2 size={13} strokeWidth={1.8} />
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : !loading && !error ? <div className="group-empty">暂未创建用户组。</div> : null}
      </section>

      <AccountForm embedded onCreated={() => void loadUsers()} />

      {groupEditor ? (
        <Modal onClose={() => { if (!savingGroup) setGroupEditor(null); }} className="confirm" labelledBy="group-editor-title">
          <form className="confirm-body" onSubmit={saveGroupEditor}>
            <h2 id="group-editor-title">
              {groupEditor.kind === "membership" ? `分配用户组 · ${groupEditor.user.username}` :
                groupEditor.group ? "重命名用户组" : "新建用户组"}
            </h2>
            {groupEditor.kind === "membership" ? (
              <div className="group-choices modal-field">
                {groups.map((group) => (
                  <label className="group-choice" key={group.id}>
                    <input type="checkbox" name="groupIds" value={group.id} defaultChecked={groupEditor.user.groupIds.includes(group.id)} />
                    <span>{group.name}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="modal-field">
                <Field label="组名称">
                  <input name="name" required maxLength={120} autoFocus defaultValue={groupEditor.group?.name} />
                </Field>
              </div>
            )}
            {groupError ? <p className="form-error" role="alert">{groupError}</p> : null}
            <div className="actions">
              <button type="button" className="text-btn" disabled={savingGroup} onClick={() => setGroupEditor(null)}>取消</button>
              <button type="submit" className="inv-btn" disabled={savingGroup}>{savingGroup ? "保存中…" : "保存"}</button>
            </div>
          </form>
        </Modal>
      ) : null}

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
                <PasswordInput
                  required
                  minLength={8}
                  maxLength={256}
                  autoFocus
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
