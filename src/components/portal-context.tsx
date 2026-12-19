"use client";

import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { PortalData, Probe, StatusPhase } from "@/lib/portal-types";
import type { UsageMap } from "@/lib/client/usage";
import type { PreferenceInput } from "@/lib/preferences";

export type NotifyOptions = {
  action?: { label: string; onClick: () => void };
  duration?: number;
  tone?: "default" | "success" | "error";
};

export type PortalContextValue = {
  data: PortalData;
  setData: Dispatch<SetStateAction<PortalData>>;
  refresh: () => Promise<PortalData>;
  refreshAfterWrite: () => void;
  hasPendingRemovals: boolean;
  savePreferences: (input: PreferenceInput) => Promise<void>;
  statuses: Map<string, Probe>;
  statusPhase: StatusPhase;
  refreshStatus: (force?: boolean) => Promise<void>;
  notify: (message: string, options?: NotifyOptions) => void;
  usage: UsageMap;
  trackVisit: (appId: string) => void;
  clearVisits: () => void;
  openSearch: () => void;
};

export const PortalContext = createContext<PortalContextValue | null>(null);

export function usePortal(): PortalContextValue {
  const value = useContext(PortalContext);
  if (!value) throw new Error("Portal context is missing");
  return value;
}
