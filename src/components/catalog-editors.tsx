"use client";

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type Dispatch, type ReactNode, type SetStateAction,
} from "react";
import type { App } from "@/lib/db/schema";
import { apiSend, RequestError } from "@/lib/client/api";
import type { PortalGroup } from "@/lib/portal-types";
import { ConfirmDialog, type ConfirmState } from "@/components/admin/confirm-dialog";
import { AppEditor, GroupEditor } from "@/components/editors";
import { usePortal } from "@/components/portal-context";

export type AppEditorRequest = {
  app: App | null;
  groupId: string;
  url?: string;
};

type EditorState =
  | { type: "group"; group: PortalGroup | null }
  | ({ type: "app" } & AppEditorRequest);

type CatalogEditorApi = {
  openGroupEditor: (group: PortalGroup | null) => void;
  openAppEditor: (request: AppEditorRequest) => void;
  deleteGroup: (group: PortalGroup) => void;
  deleteApp: (app: App) => void;
};

type PendingDelete = {
  endpoint: string;
  timer: number;
};

export type CatalogRemoval = (groups: PortalGroup[]) => PortalGroup[];

const CatalogEditorContext = createContext<CatalogEditorApi | null>(null);

export function useCatalogEditor(): CatalogEditorApi {
  const value = useContext(CatalogEditorContext);
  if (!value) throw new Error("Catalog editor context is missing");
  return value;
}

export function CatalogEditorProvider({ children, setPendingRemovals, commitRemoval }: {
  children: ReactNode;
  setPendingRemovals: Dispatch<SetStateAction<CatalogRemoval[]>>;
  commitRemoval: (remove: CatalogRemoval) => void;
}) {
  const { data, refresh, refreshAfterWrite, notify } = usePortal();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const pendingDeletes = useRef<Map<string, PendingDelete>>(new Map());

  useEffect(() => {
    const flushAll = () => {
      for (const entry of pendingDeletes.current.values()) {
        window.clearTimeout(entry.timer);
        void fetch(entry.endpoint, { method: "DELETE", keepalive: true }).catch(() => undefined);
      }
      pendingDeletes.current.clear();
    };
    window.addEventListener("beforeunload", flushAll);
    return () => {
      window.removeEventListener("beforeunload", flushAll);
      flushAll();
    };
  }, []);

  const scheduleUndoDelete = useCallback(
    (key: string, endpoint: string, label: string, removeFromGroups: CatalogRemoval) => {
      if (pendingDeletes.current.has(key)) return;
      endpoint += (endpoint.includes("?") ? "&" : "?") + "generation=" + data.generation;
      setPendingRemovals((current) => [...current, removeFromGroups]);
      const unhide = () => setPendingRemovals((current) => current.filter((remove) => remove !== removeFromGroups));
      const timer = window.setTimeout(async () => {
        pendingDeletes.current.delete(key);
        try {
          await apiSend(endpoint, "DELETE");
          commitRemoval(removeFromGroups);
        } catch (error) {
          notify(error instanceof Error ? error.message : "删除失败", { tone: "error" });
          await refresh().catch(() => undefined);
        } finally {
          unhide();
        }
      }, 5000);
      pendingDeletes.current.set(key, { endpoint, timer });
      notify(`已删除「${label}」`, {
        duration: 5000,
        action: {
          label: "撤销",
          onClick: () => {
            const entry = pendingDeletes.current.get(key);
            if (!entry) return;
            window.clearTimeout(entry.timer);
            pendingDeletes.current.delete(key);
            unhide();
            notify(`已恢复「${label}」`);
          },
        },
      });
    },
    [data.generation, commitRemoval, notify, refresh, setPendingRemovals],
  );

  const deleteGroup = useCallback(
    function confirmGroup(group: PortalGroup) {
      setEditor(null);
      if (group.apps.length === 0) {
        scheduleUndoDelete(`group:${group.id}`, `/api/groups/${group.id}?onlyIfEmpty=true`, group.name, (groups) =>
          groups.filter((item) => item.id !== group.id),
        );
        return;
      }
      setConfirm({
        title: "删除分组",
        body: `删除「${group.name}」会同时删除其中 ${group.apps.length} 个项目。${group.apps.map((app) => app.name).join("、")}`,
        label: "删除分组",
        danger: true,
        run: async () => {
          try {
            await apiSend(`/api/groups/${group.id}?generation=${data.generation}`, "DELETE", {
              appIds: group.apps.map((app) => app.id),
            });
          } catch (error) {
            if (error instanceof RequestError && error.status === 409) {
              setConfirm(null);
              const latest = await refresh();
              const updated = latest.groups.find((item) => item.id === group.id);
              if (error.code === "members_changed" && updated?.apps.length) confirmGroup(updated);
            }
            throw error;
          }
          commitRemoval((groups) => groups.filter((item) => item.id !== group.id));
          refreshAfterWrite();
          notify("分组已删除");
        },
      });
    },
    [data.generation, commitRemoval, notify, refresh, refreshAfterWrite, scheduleUndoDelete],
  );

  const deleteApp = useCallback(
    (app: App) => {
      setEditor(null);
      scheduleUndoDelete(`app:${app.id}`, `/api/apps/${app.id}`, app.name, (groups) =>
        groups.map((group) => ({
          ...group,
          apps: group.apps.filter((item) => item.id !== app.id),
        })),
      );
    },
    [scheduleUndoDelete],
  );

  const openGroupEditor = useCallback((group: PortalGroup | null) => {
    if (data.access.canEditCatalog) setEditor({ type: "group", group });
  }, [data.access.canEditCatalog]);

  const openAppEditor = useCallback(
    (request: AppEditorRequest) => {
      if (!data.access.canEditCatalog) return;
      if (data.groups.length === 0) {
        setEditor({ type: "group", group: null });
        notify("先新建一个分组，再添加项目");
        return;
      }
      const groupId = data.groups.some((group) => group.id === request.groupId) ? request.groupId : data.groups[0].id;
      setEditor({ type: "app", app: request.app, groupId, url: request.url });
    },
    [data.access.canEditCatalog, data.groups, notify],
  );

  const api = useMemo(
    () => ({ openGroupEditor, openAppEditor, deleteGroup, deleteApp }),
    [openGroupEditor, openAppEditor, deleteGroup, deleteApp],
  );

  return (
    <CatalogEditorContext.Provider value={api}>
      {children}
      {editor?.type === "group" ? (
        <GroupEditor
          key={editor.group?.id ?? "new-group"}
          group={editor.group}
          onClose={() => setEditor(null)}
          onDelete={deleteGroup}
        />
      ) : null}
      {editor?.type === "app" ? (
        <AppEditor
          key={editor.app?.id ?? `new-app-${editor.groupId}-${editor.url ?? ""}`}
          app={editor.app}
          groupId={editor.groupId}
          groups={data.groups}
          initialUrl={editor.url}
          onClose={() => setEditor(null)}
          onDelete={deleteApp}
        />
      ) : null}
      {confirm ? (
        <ConfirmDialog
          confirm={confirm}
          onClose={() => setConfirm(null)}
          onError={(message) => notify(message, { tone: "error" })}
        />
      ) : null}
    </CatalogEditorContext.Provider>
  );
}
