"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import type { Backup } from "@/lib/db/schema";
import { apiDownload, apiSend } from "@/lib/client/api";
import { Modal } from "@/components/ui/modal";
import { usePortal } from "@/components/shell";
import type { ConfirmState } from "./confirm-dialog";

function readBackup(value: unknown): Backup | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<Backup>;
  if (
    record.version !== 1 ||
    !Array.isArray(record.groups) ||
    !Array.isArray(record.apps) ||
    !record.settings ||
    typeof record.settings !== "object"
  ) {
    return null;
  }
  return value as Backup;
}

export function BackupPanel({
  onRequestConfirm,
}: {
  onRequestConfirm: (next: ConfirmState) => void;
}) {
  const { data, refresh, notify } = usePortal();
  const [backup, setBackup] = useState<Backup | null>(null);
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

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify("备份超过 5 MiB", { tone: "error" });
      return;
    }
    try {
      const parsed = readBackup(JSON.parse(await file.text()) as unknown);
      if (!parsed) {
        notify("这不是可识别的 YPAGE 备份", { tone: "error" });
        return;
      }
      setBackup(parsed);
    } catch {
      notify("备份文件不是有效的 JSON", { tone: "error" });
    }
  }

  async function importBackup(mode: "merge" | "replace") {
    if (!backup || importing) return;
    setImporting(true);
    try {
      await apiSend("/api/backup/import", "POST", { mode, backup });
      setBackup(null);
      await refresh();
      notify(mode === "replace" ? "备份已覆盖恢复" : "备份已合并", { tone: "success" });
    } catch (error) {
      notify(error instanceof Error ? error.message : "导入失败", { tone: "error" });
    } finally {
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
            <p className="kicker">支持合并（按 ID 更新或新增）或完全覆盖，单个文件不超过 5 MiB。</p>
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
          <Upload size={18} strokeWidth={1.75} aria-hidden="true" />
          <p>将 YPAGE 备份 JSON 文件拖到这里，或点击选择文件</p>
          <button type="button" className="text-btn" onClick={() => fileRef.current?.click()}>
            选择 JSON 文件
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
          className="confirm"
          labelledBy="import-title"
        >
          <div className="confirm-body">
            <h2 id="import-title">导入备份</h2>
            <p>
              文件包含 {backup.groups.length} 个分组、{backup.apps.length} 个项目。合并按 ID 更新或新增；覆盖会先清空当前分组、项目和设置。
            </p>
            <div className="actions">
              <button type="button" className="text-btn" disabled={importing} onClick={() => setBackup(null)}>
                取消
              </button>
              <button type="button" className="text-btn" disabled={importing} onClick={() => void importBackup("merge")}>
                {importing ? "导入中…" : "合并"}
              </button>
              <button
                type="button"
                className="inv-btn inv-danger"
                disabled={importing}
                onClick={() => {
                  const snapshot = backup;
                  setBackup(null);
                  onRequestConfirm({
                    title: "覆盖当前数据",
                    body: `覆盖会删除现在的全部分组、项目和设置，再写入这份包含 ${snapshot.groups.length} 个分组与 ${snapshot.apps.length} 个项目的备份。`,
                    label: "确认覆盖",
                    danger: true,
                    onCancel: () => setBackup(snapshot),
                    run: async () => {
                      await apiSend("/api/backup/import", "POST", { mode: "replace", backup: snapshot });
                      await refresh();
                      notify("备份已覆盖恢复", { tone: "success" });
                    },
                  });
                }}
              >
                覆盖
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
