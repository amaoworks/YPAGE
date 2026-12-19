import { callbackPaths, type CallbackPreset } from "@/lib/view";
import { Field } from "./field";

export function CallbackSelect({ value, onChange }: { value: CallbackPreset; onChange: (value: CallbackPreset) => void }) {
  return (
    <Field label="接入框架" hint={`建议路径 ${callbackPaths[value]}，已手填的回调请自行核对。`}>
      <select value={value} onChange={(event) => onChange(event.target.value as CallbackPreset)}>
        <option value="custom">通用 / 自定义</option>
        <option value="authjs">Auth.js（NextAuth v5）</option>
        <option value="proxy">oauth2-proxy（Basic）</option>
      </select>
    </Field>
  );
}
