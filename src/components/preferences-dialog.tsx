"use client";

import { useState } from "react";
import { usePortal } from "@/components/portal-context";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { readLegacyPinnedIds } from "@/lib/client/usage";
import type { PreferenceInput } from "@/lib/preferences";

export function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const { data, savePreferences, notify } = usePortal();
  const [legacyPins] = useState(readLegacyPinnedIds);
  const [groupId, setGroupId] = useState(data.preferences.defaultGroupId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pinned = new Set(data.preferences.pinnedIds);
  const visibleApps = new Set(data.groups.flatMap((group) => group.apps.map(({ id }) => id)));
  const importablePins = legacyPins.filter((id) => visibleApps.has(id) && !pinned.has(id));

  function requestClose() {
    if (!busy) onClose();
  }

  async function save(input: PreferenceInput, message: string, close = false) {
    setBusy(true);
    setError("");
    try {
      await savePreferences(input);
      notify(message, { tone: "success" });
      if (close) onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法保存个人偏好");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={requestClose} className="confirm" labelledBy="preferences-title">
      <form className="confirm-body" onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save({ defaultGroupId: groupId || null }, "已保存默认分组", true);
      }}>
        <h2 id="preferences-title">个人偏好</h2>
        <div className="modal-field">
          <Field label="首页默认分组" hint="默认分组和项目置顶会同步到此账号的其他设备。">
            <select value={groupId} disabled={busy} onChange={(event) => setGroupId(event.target.value)}>
              <option value="">全部</option>
              {data.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </Field>
        </div>
        {importablePins.length > 0 ? (
          <button type="button" className="text-btn" disabled={busy}
            onClick={() => void save({ importPinnedIds: importablePins }, "已导入旧版置顶")}>
            导入此浏览器的旧版置顶（{importablePins.length}）
          </button>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="actions">
          <button type="button" className="text-btn" disabled={busy} onClick={requestClose}>关闭</button>
          <button
            type="submit" className="inv-btn"
            disabled={busy || groupId === (data.preferences.defaultGroupId ?? "")}
          >
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}
