export type AccountRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type LicenseStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';
export type HwidStatus = 'UNBOUND' | 'BOUND' | 'RESET';

export interface MemberPermissions {
  canViewDownloads: boolean;
  canSelfResetHwid: boolean;
}

export interface UserProfile {
  id: string;
  username: string;
  role: AccountRole;
  isOwner?: boolean;
  isBanned: boolean;
  banReason: string | null;
  permissions: MemberPermissions;
  createdAt: string;
  updatedAt: string;
}

export interface LicenseRecord {
  id: string;
  licenseKey: string;
  jnkieKeyId: string | null;
  status: LicenseStatus;
  tierName: string | null;
  isPremium: boolean;
  hwid: string | null;
  hwidStatus: HwidStatus;
  hwidBoundAt: string | null;
  expiresAt: string | null;
  claimedAt: string;
  lastVerifiedAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  category: 'LICENSE' | 'SECURITY' | 'SYSTEM';
  isRead: boolean;
  createdAt: string;
}

export type PostCategory = 'NEWS' | 'UPDATES';

export interface PostItem {
  id: string;
  category: PostCategory;
  title: string;
  body: string;
  authorUsername: string;
  createdAt: string;
}

export interface PlatformSettings {
  registrationEnabled: boolean;
  requireHwidBinding: boolean;
  platformNotice: string;
  serviceLabel: string;
  discordUrl: string;
}

export interface JnkieIntegrationNote {
  configured: boolean;
  baseUrl: string;
  serviceIdConfigured: boolean;
  documentationNote: string;
}

export interface PublicStatusResponse {
  jnkie: JnkieIntegrationNote;
  settings: PlatformSettings;
  posts: PostItem[];
  bootstrapRequired: boolean;
  missingRoles: {
    owner: boolean;
    admin: boolean;
  };
  hasSession?: boolean;
}

export interface MeResponse {
  user: UserProfile;
  license: LicenseRecord | null;
  notifications: NotificationItem[];
  settings: PlatformSettings;
  jnkie: JnkieIntegrationNote;
}

export interface MemberEntry {
  user: UserProfile;
  license: LicenseRecord | null;
}

export interface AdminMembersResponse {
  members: MemberEntry[];
  summary: {
    totalMembers: number;
    activeLicenses: number;
    bannedMembers: number;
    revokedLicenses: number;
  };
}

export interface AuditLogItem {
  id: string;
  actorUsername: string;
  action: string;
  targetUsername: string | null;
  detail: string | null;
  createdAt: string;
}

export interface OwnerOverviewResponse {
  accounts: MemberEntry[];
  adminAccount: MemberEntry | null;
  summary: {
    totalAccounts: number;
    totalMembers: number;
    activeLicenses: number;
    bannedAccounts: number;
    revokedLicenses: number;
  };
  settings: PlatformSettings;
  jnkie: JnkieIntegrationNote;
  posts: PostItem[];
  auditLogs: AuditLogItem[];
}

export interface ScriptConfigResponse {
  version: number;
  source: string;
  lastPoll: number | null;
}

export interface SessionInfoResponse {
  key: string | null;
  username: string;
  role: AccountRole;
  isOwner: boolean;
}

export interface ScriptApplyResponse {
  version: number;
  source: string;
}

export interface ScriptStatusResponse {
  version: number;
  lastPoll: number | null;
}

export interface SavedConfigMeta {
  name: string;
  updatedAt: string;
}

export interface GameStatusItem {
  id: string;
  name: string;
  status: 'purple' | 'green' | 'yellow' | 'red';
  note: string;
  updated: number;
}

export interface GamesStatusResponse {
  games: GameStatusItem[];
}

export interface VersionSnapshotItem {
  version: number;
  time: string;
}

export interface GalleryEntryItem {
  id: string;
  name: string;
  author: string;
  description: string;
  updated: number;
  uses: number;
  mine: boolean;
}

export interface GalleryEntryDetail extends GalleryEntryItem {
  source: string;
}

export interface OwnerUserSummary {
  id: string;
  keyHint: string;
  created: string;
  lastPoll: number | null;
  version: number;
}


