import type { App } from "@/lib/db/schema";
import type { PortalGroup } from "@/lib/portal-types";
import { toPinyinForms } from "@/lib/pinyin";
import { appHost, appLaunchUrl } from "@/lib/view";

export type SearchHit = {
  appId: string;
  name: string;
  description: string;
  groupName: string;
  host: string;
  url: string;
  launchUrl: string;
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

function buildIndex(groups: PortalGroup[]) {
  const rows = [];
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
        launchUrl: appLaunchUrl(app),
        iconType: app.iconType,
        iconValue: app.iconValue,
        ssoEnabled: app.ssoEnabled,
        oidcClientId: app.oidcClientId,
        oidcVerifiedAt: app.oidcVerifiedAt,
        openInNewTab: app.openInNewTab,
      };
      rows.push({
        hit, groupIdx, nameIdx: indexText(app.name),
        aliases: app.aliases?.toLowerCase() ?? "",
        descIdx: indexText(app.description), host: host.toLowerCase(),
      });
    }
  }
  return rows;
}

// Portal updates always replace the groups array. Allow obsolete indexes to be collected.
const indexes = new WeakMap<PortalGroup[], ReturnType<typeof buildIndex>>();

export function searchApps(groups: PortalGroup[], query: string): SearchHit[] {
  let rows = indexes.get(groups);
  if (!rows) {
    rows = buildIndex(groups);
    indexes.set(groups, rows);
  }
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return rows.map(({ hit }) => hit);
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const { hit, nameIdx, aliases, descIdx, groupIdx, host } of rows) {
    let score = 0;
    for (const token of tokens) {
      const points = Math.max(tokenScore(token, nameIdx, descIdx, groupIdx, host), aliases.includes(token) ? 60 : 0);
      if (!points) {
        score = 0;
        break;
      }
      score += points;
    }
    if (score) scored.push({ hit, score });
  }
  return scored.sort((a, b) => b.score - a.score).map(({ hit }) => hit);
}

export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (current + delta + length) % length;
}
