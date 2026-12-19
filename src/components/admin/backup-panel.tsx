"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { maxBackupBytes, type ImportMode, type ImportPreview } from "@/lib/backup";
import { apiDownload, apiSend } from "@/lib/client/api";
import { Modal } from "@/components/ui/modal";
import { usePortal } from "@/components/shell";

const labels = {
  settings: "覆盖的设置", bindings: "绑定变化", permissions: "权限收紧", widened: "权限放宽", warnings: "缺失或冲突",
};

export function BackupPanel() {
  const { data, refreshAfterWrite, notify, hasPendingRemovals } = usePortal();
  const [backup, setBackup] = useState<{ file: File; mode: ImportMode; preview: ImportPreview } | null>(null);
  const [allowWider, setAllowWider] = useState(false);
  const [importing, setImporting] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const totalApps = data.groups.reduce((sum, group) => sum + group.apps.length, 0);

  async function exportBackup() {
    try {
      await apiDownload("/api/backup/export", "ypage-backup.json");
      notify("备份已开始下载");
    } catch (error) {
      notify(error instanceof Error ? error.message : "导出失败", { tone: "error" });
    }
  }

  async function chooseFile(file?: File, mode: ImportMode = "merge") {
    if (!file || importing || hasPendingRemovals) return;
    if (file.size > maxBackupBytes) return notify("备份超过 5 MiB", { tone: "error" });
    setImporting(true);
    setAllowWider(false);
    try {
      const preview = await apiSend<ImportPreview>(`/api/backup/import?mode=${mode}&preview=true`, "POST", file);
      setBackup({ file, mode, preview });
    } catch (error) {
      setBackup(null);
      notify(error instanceof Error ? error.message : "无法预览", { tone: "error" });
    } finally {
      setImporting(false);
    }
  }

  async function restore() {
    if (!backup || importing || hasPendingRemovals) return;
    setImporting(true);
    try {
      await apiSend(`/api/backup/import?mode=${backup.mode}`, "POST", backup.file, {
        "X-Import-Preview": backup.preview.token, "X-Allow-Wider-Access": String(allowWider),
      });
      notify(backup.mode === "replace" ? "备份已覆盖恢复" : "备份已合并", { tone: "success" });
      refreshAfterWrite();
    } catch (error) {
      notify(error instanceof Error ? error.message : "导入失败", { tone: "error" });
    } finally {
      setBackup(null);
      setImporting(false);
    }
  }

  return (
    <div className="backup-grid">
      <div className="settings">
        <div className="settings-head">
          <div>
            <h2>导出导航数据</h2>
            <p className="kicker">
              当前共 {data.groups.length} 个分组、{totalApps} 个项目及站点配置。不包含登录账号和密钥。
            </p>
          </div>
        </div>
        <div className="backup-actions">
          <button type="button" className="inv-btn" onClick={() => void exportBackup()}>
            <Download size={14} strokeWidth={1.8} />
            <span>导出 JSON 快照</span>
          </button>
        </div>
      </div>

      <div className="settings">
        <div className="settings-head">
          <div>
            <h2>导入备份</h2>
            <p className="kicker">选择后先预览变更，单个文件不超过 5 MiB。</p>
          </div>
        </div>
        <div
          className={draggingFile ? "dropzone active" : "dropzone"}
          onDragOver={(event) => {
            event.preventDefault();
            setDraggingFile(true);
          }}
          onDragLeave={() => setDraggingFile(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDraggingFile(false);
            void chooseFile(event.dataTransfer.files?.[0]);
          }}
        >
          {hasPendingRemovals && <p role="status">请先撤销或等待删除完成，再导入备份。</p>}
          <Upload size={18} strokeWidth={1.75} aria-hidden="true" />
          <p>将 YPAGE 备份 JSON 文件拖到这里，或点击选择文件</p>
          <button type="button" className="text-btn" disabled={importing || hasPendingRemovals} onClick={() => fileRef.current?.click()}>
            {importing && !backup ? "正在校验…" : "选择 JSON 文件"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              void chooseFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      {backup ? (
        <Modal
          onClose={() => {
            if (!importing) setBackup(null);
          }}
          className="editor-modal"
          labelledBy="import-title"
        >
          <div className="modal-shell">
            <div className="modal-head"><h2 id="import-title">导入预览 · {backup.file.name}</h2></div>
            <div className="modal-body">
              <select aria-label="导入方式" value={backup.mode} disabled={importing}
                onChange={(event) => void chooseFile(backup.file, event.target.value as ImportMode)}>
                <option value="merge">合并</option>
                <option value="replace">覆盖</option>
              </select>
              <p>{backup.mode === "merge" ? "按 ID 写入，保留现有站点设置、绑定和访问权限。权限冲突时跳过新绑定。" :
                "将清空分组、项目和设置，按快照重建。请先备份当前数据。"}</p>
              {(["groups", "apps"] as const).map((key) => {
                const counts = backup.preview[key];
                return <div key={key}>{key === "groups" ? "分组" : "项目"} · 新增 {counts.added}，匹配更新 {counts.updated}，删除 {counts.removed}</div>;
              })}
              {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => backup.preview[key].length > 0 && (
                <details key={key} open>
                  <summary>{labels[key]}（{backup.preview[key].length}）</summary>
                  <ul>{backup.preview[key].map((entry, i) => <li key={i}>{entry}</li>)}</ul>
                </details>
              ))}
              {backup.preview.widened.length > 0 && <label>
                <input type="checkbox" checked={allowWider} onChange={(event) => setAllowWider(event.target.checked)} />
                我确认放宽上述访问权限
              </label>}
            </div>
            <div className="modal-foot">
              <button type="button" className="text-btn" disabled={importing} onClick={() => setBackup(null)}>取消</button>
              <button type="button" className={backup.mode === "replace" ? "inv-btn inv-danger" : "inv-btn"}
                disabled={importing || hasPendingRemovals || (backup.preview.widened.length > 0 && !allowWider)}
                onClick={() => void restore()}>
                {importing ? "处理中…" : backup.mode === "replace" ? "确认覆盖" : "确认合并"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
