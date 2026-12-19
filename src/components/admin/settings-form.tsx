"use client";

import { useEffect, useRef, useState } from "react";
import type { Settings } from "@/lib/db/schema";
import { apiSend } from "@/lib/client/api";
import { Field } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { usePortal } from "@/components/shell";

function settingsDraft(settings: Settings) {
  return {
    siteTitle: settings.siteTitle,
    siteSubtitle: settings.siteSubtitle,
    passBrandName: settings.passBrandName,
    defaultTheme: settings.defaultTheme,
    showHealthStatus: settings.showHealthStatus,
    healthCheckIntervalSec: String(settings.healthCheckIntervalSec),
  };
}

export function SettingsForm() {
  const { data, setData, notify } = usePortal();
  const [draft, setDraft] = useState(() => settingsDraft(data.settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const baseline = useRef(data.settings);

  const serverDraft = settingsDraft(data.settings);
  const dirty = JSON.stringify(draft) !== JSON.stringify(serverDraft);

  useEffect(() => {
    const previous = settingsDraft(baseline.current);
    const server = settingsDraft(data.settings);
    setDraft((current) => (JSON.stringify(current) === JSON.stringify(previous) ? server : current));
    baseline.current = data.settings;
  }, [data.settings]);

  async function save() {
    if (!draft.siteTitle.trim() || !draft.passBrandName.trim()) {
      setError("站点标题和认证品牌不能为空");
      return;
    }
    const intervalSec = Number(draft.healthCheckIntervalSec.trim());
    if (!draft.healthCheckIntervalSec.trim() || !Number.isInteger(intervalSec) || intervalSec < 5 || intervalSec > 3600) {
      setError("探测间隔需要在 5 到 3600 秒之间的整数");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const saved = await apiSend<Settings>("/api/settings", "PATCH", {
        siteTitle: draft.siteTitle.trim(),
        siteSubtitle: draft.siteSubtitle.trim(),
        passBrandName: draft.passBrandName.trim(),
        defaultTheme: draft.defaultTheme,
        showHealthStatus: draft.showHealthStatus,
        healthCheckIntervalSec: intervalSec,
      });
      setData((current) => ({ ...current, settings: saved }));
      setDraft((current) => current === draft ? settingsDraft(saved) : current);
      notify("站点设置已保存", { tone: "success" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="settings-head">
        <div>
          <h2>站点设置</h2>
          <p className="kicker">自定义导航站点标题、品牌展示与健康探测行为</p>
        </div>
        {dirty ? <span className="tag-mono">未保存</span> : null}
      </div>
      <div className="settings-grid">
        <Field label="站点标题">
          <input
            value={draft.siteTitle}
            maxLength={120}
            onChange={(event) => setDraft({ ...draft, siteTitle: event.target.value })}
          />
        </Field>
        <Field label="认证品牌">
          <input
            value={draft.passBrandName}
            maxLength={120}
            onChange={(event) => setDraft({ ...draft, passBrandName: event.target.value })}
          />
        </Field>
        <Field label="副标题" wide>
          <input
            value={draft.siteSubtitle}
            maxLength={500}
            onChange={(event) => setDraft({ ...draft, siteSubtitle: event.target.value })}
          />
        </Field>
        <Field label="默认主题" hint="这台浏览器若已手动切换，以浏览器设置为准。">
          <select
            value={draft.defaultTheme}
            onChange={(event) => setDraft({ ...draft, defaultTheme: event.target.value as Settings["defaultTheme"] })}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </Field>
        <Field label="探测间隔（秒）" hint="范围 5–3600 秒。">
          <input
            type="number"
            min={5}
            max={3600}
            inputMode="numeric"
            value={draft.healthCheckIntervalSec}
            onChange={(event) => setDraft({ ...draft, healthCheckIntervalSec: event.target.value })}
          />
        </Field>
        <label className="switch-row wide">
          <span>显示健康检查</span>
          <Switch
            checked={draft.showHealthStatus}
            label="显示健康检查"
            onChange={(checked) => setDraft({ ...draft, showHealthStatus: checked })}
          />
        </label>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="actions">
        {dirty ? (
          <button
            type="button"
            className="text-btn"
            disabled={saving}
            onClick={() => {
              setDraft(serverDraft);
              setError("");
            }}
          >
            还原
          </button>
        ) : null}
        <button type="submit" className="inv-btn" disabled={!dirty || saving}>
          {saving ? "保存中…" : "保存设置"}
        </button>
      </div>
    </form>
  );
}
