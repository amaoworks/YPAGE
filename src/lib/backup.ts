export const maxBackupBytes = 5 * 1024 * 1024;

export type ImportMode = "merge" | "replace";
export type ImportPreview = {
  token: string;
  groups: { added: number; updated: number; removed: number };
  apps: { added: number; updated: number; removed: number };
  settings: string[];
  warnings: string[];
  bindings: string[];
  permissions: string[];
  widened: string[];
};
