import type { App, Group, Settings } from "@/lib/db/schema";

export type PortalUser = {
  sub: string;
  name: string;
  username?: string;
  email?: string;
};

export type DirectoryUser = {
  username: string;
  email: string;
  isOwner: boolean;
  canEditCatalog: boolean;
  groupIds: string[];
};

export type DirectoryGroup = { id: string; name: string };

export type Directory = { users: DirectoryUser[]; groups: DirectoryGroup[] };

export type PublicOidc = {
  brandName: string;
  issuer: string | null;
  discoveryUrl: string | null;
  scope: string;
};

export type PortalGroup = Group & { apps: App[] };

export type PortalAccess = {
  canEditCatalog: boolean;
  canManageSite: boolean;
  isOwner: boolean;
};

export type PortalPreferences = {
  pinnedIds: string[];
  defaultGroupId: string | null;
};

export type PortalData = {
  user: PortalUser;
  generation: number;
  settings: Settings;
  groups: PortalGroup[];
  oidc: PublicOidc;
  access: PortalAccess;
  preferences: PortalPreferences;
  connectionOptions: { clients: ClientOption[]; groups: DirectoryGroup[] } | null;
};

export type Probe = {
  stale?: boolean;
  appId: string;
  status: "online" | "degraded" | "offline";
  httpStatus: number | null;
  latencyMs: number;
  checkedAt: string;
};

export type StatusPayload = {
  enabled: boolean;
  intervalSec: number;
  statuses: Probe[];
};

export type StatusPhase = "off" | "loading" | "ready" | "error";

export type OidcClient = {
  clientId: string;
  clientSecret: string;
  name: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  tokenEndpointAuthMethod: "client_secret_post" | "client_secret_basic";
  skipConsent: boolean;
  createdAt: string;
  verifiedAt: string | null;
  allowedGroupIds: string[] | null;
};

export type ClientSummary = Omit<OidcClient, "clientSecret">;

export type ClientOption = Pick<OidcClient, "clientId" | "name" | "allowedGroupIds"> & { appId: string | null };

export type OidcInteraction = {
  clientName: string;
  scopes: string[];
  claims: string[];
} & (
  | { prompt: "login" }
  | { prompt: "consent"; clientOrigin: string; account: { username: string; email: string | null } }
);
