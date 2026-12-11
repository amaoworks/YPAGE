import type { App } from "@/lib/db/schema";
import type { PortalGroup } from "@/lib/portal-types";
import { toPinyinForms } from "@/lib/pinyin";
import { appHost } from "@/lib/view";

export type SearchHit = {
  appId: string;
  name: string;
  description: string;
  groupName: string;
  host: string;
  url: string;
  iconType: App["iconType"];
  iconValue: string;
  ssoEnabled: boolean;
  oidcClientId?: string | null;
  oidcVerifiedAt?: string | null;
  openInNewTab: boolean;
};

type IndexedField = {
  raw: string;
  full: string;
  initials: string;
};

function indexText(value: string): IndexedField {
  const raw = value.toLowerCase();
  const { full, initials } = toPinyinForms(value);
  return { raw, full, initials };
}

function tokenScore(token: string, name: IndexedField, desc: IndexedField, group: IndexedField, host: string): number {
  if (name.raw === token) return 100;
  if (name.raw.startsWith(token)) return 85;
  if (name.raw.includes(token)) return 70;
  if (name.full.startsWith(token) || name.initials.startsWith(token)) return 62;
  if (name.full.includes(token) || name.initials.includes(token)) return 52;
  if (host.includes(token)) return 40;
  if (group.raw.includes(token) || group.full.includes(token) || group.initials.includes(token)) return 30;
  if (desc.raw.includes(token) || desc.full.includes(token) || desc.initials.includes(token)) return 20;
  return 0;
}

export function searchApps(groups: PortalGroup[], query: string): SearchHit[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const scored: { hit: SearchHit; score: number; order: number }[] = [];
  let order = 0;

  for (const group of groups) {
    const groupIdx = indexText(group.name);
    for (const app of group.apps) {
      const host = appHost(app.url);
      const hit: SearchHit = {
        appId: app.id,
        name: app.name,
        description: app.description,
        groupName: group.name,
        host,
        url: app.url,
        iconType: app.iconType,
        iconValue: app.iconValue,
        ssoEnabled: app.ssoEnabled,
        oidcClientId: app.oidcClientId,
        oidcVerifiedAt: app.oidcVerifiedAt,
        openInNewTab: app.openInNewTab,
      };
      if (tokens.length === 0) {
        scored.push({ hit, score: 0, order: order++ });
        continue;
      }
      const nameIdx = indexText(app.name);
      const descIdx = indexText(app.description);
      const hostLower = host.toLowerCase();
      let totalScore = 0;
      let matchedAll = true;
      for (const token of tokens) {
        const s = tokenScore(token, nameIdx, descIdx, groupIdx, hostLower);
        if (s === 0) {
          matchedAll = false;
          break;
        }
        totalScore += s;
      }
      if (matchedAll) {
        scored.push({ hit, score: totalScore, order: order++ });
      }
    }
  }

  if (tokens.length > 0) {
    scored.sort((left, right) => right.score - left.score || left.order - right.order);
  }
  return scored.map((entry) => entry.hit);
}

export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (current + delta + length) % length;
}
