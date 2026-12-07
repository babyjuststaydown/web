import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eye, EyeOff, Search, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, maskSecret } from '../lib/api';
import type {
  MemberEntry,
  NotificationItem,
  OwnerOverviewResponse,
  PlatformSettings,
  PostCategory,
  UserProfile,
} from '../types';
import { DashboardShell } from './DashboardShell';
import { ScriptConfigPanel } from './ScriptConfigPanel';
import { OwnerUsersPanel } from './OwnerUsersPanel';

interface OwnerDashboardProps {
  user: UserProfile;
  notifications: NotificationItem[];
  settings: PlatformSettings;
  token: string;
  onNavigateHome: () => void;
  onNavigateStatus?: () => void;
  onNavigateConfigs?: () => void;
  onLogout: () => void;
  onRefreshMe: () => Promise<void>;
  onRefreshPublicStatus: () => Promise<void>;
}

export function OwnerDashboard({
  user,
  notifications,
  settings,
  token,
  onNavigateHome,
  onNavigateStatus,
  onNavigateConfigs,
  onLogout,
  onRefreshMe,
  onRefreshPublicStatus,
}: OwnerDashboardProps) {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'config' | 'users' | 'posts' | 'admin' | 'settings' | 'audit'>('dashboard');
  const [overview, setOverview] = useState<OwnerOverviewResponse | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'MEMBER' | 'ADMIN' | 'BANNED'>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealKey, setRevealKey] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [headerFeedback, setHeaderFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newAdminUser, setNewAdminUser] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [formSettings, setFormSettings] = useState<PlatformSettings>(settings);

  const [postCategory, setPostCategory] = useState<PostCategory>('NEWS');
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postFilter, setPostFilter] = useState<'ALL' | 'NEWS' | 'UPDATES'>('ALL');

  function flashHeader(text: string) {
    setHeaderFeedback(text);
    setTimeout(() => setHeaderFeedback((cur) => (cur === text ? null : cur)), 2200);
  }

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<OwnerOverviewResponse>('/api/owner/overview', { token });
      setOverview(res);
      setFormSettings(res.settings);
      setSelectedId((prev) => {
        if (prev && res.accounts.some((a) => a.user.id === prev)) return prev;
        const firstNonOwner = res.accounts.find((a) => a.user.role !== 'OWNER');
        return firstNonOwner?.user.id ?? res.accounts[0]?.user.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load owner overview.');
    }
  }, [token]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const filteredAccounts = (overview?.accounts ?? []).filter((entry) => {
    if (roleFilter === 'MEMBER' && entry.user.role !== 'MEMBER') return false;
    if (roleFilter === 'ADMIN' && entry.user.role !== 'ADMIN') return false;
    if (roleFilter === 'BANNED' && !entry.user.isBanned) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        entry.user.username.toLowerCase().includes(q) ||
        (entry.license?.licenseKey ?? '').toLowerCase().includes(q) ||
        (entry.license?.hwid ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selectedAccount: MemberEntry | null =
    filteredAccounts.find((a) => a.user.id === selectedId) ?? filteredAccounts[0] ?? null;

  async function runAction(url: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body: unknown, okMsg: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(url, { method, token, body });
      flashHeader(okMsg);
      setBanReason('');
      setConfirmDeleteOpen(false);
      await Promise.all([loadOverview(), onRefreshMe(), onRefreshPublicStatus()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyKey(val: string) {
    try {
      await navigator.clipboard.writeText(val);
      flashHeader('Copied to clipboard.');
    } catch {
      // ignore
    }
  }

  async function handleRotateAdmin(e: React.FormEvent) {
    e.preventDefault();
    await runAction(
      '/api/owner/admin/rotate',
      'POST',
      { username: newAdminUser.trim(), password: newAdminPass },
      'Administrator updated.'
    );
    setNewAdminUser('');
    setNewAdminPass('');
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    await runAction('/api/owner/settings', 'PUT', formSettings, 'Settings saved.');
  }

  async function handleCreatePost(e: React.FormEvent) {
    e.preventDefault();
    await runAction(
      '/api/owner/posts',
      'POST',
      { category: postCategory, title: postTitle.trim(), body: postBody.trim() },
      'Post published.'
    );
    setPostTitle('');
    setPostBody('');
  }

  async function handleDeletePost(postId: string) {
    await runAction(`/api/owner/posts/${postId}`, 'DELETE', undefined, 'Post deleted.');
  }

  const filteredPosts = (overview?.posts ?? []).filter((post) => {
    if (postFilter === 'ALL') return true;
    return post.category === postFilter;
  });

  const summary = overview?.summary ?? {
    totalAccounts: 0,
    totalMembers: 0,
    activeLicenses: 0,
    bannedAccounts: 0,
    revokedLicenses: 0,
  };

  return (
    <DashboardShell
      user={user}
      notifications={notifications}
      settings={settings}
      token={token}
      activeTab={activeTab}
      tabs={[
        { id: 'dashboard', label: 'Dashboard' },
        { id: 'config', label: 'Script Config' },
        { id: 'users', label: 'Users' },
        { id: 'posts', label: 'Posts' },
        { id: 'admin', label: 'Administrator' },
        { id: 'settings', label: 'Settings' },
        { id: 'audit', label: 'Audit' },
      ]}
      statusBannerTitle="OWNER AUTHORITY"
      statusBannerSubtitle={`ACCOUNTS: ${summary.totalAccounts} · MEMBERS: ${summary.totalMembers} · ACTIVE KEYS: ${summary.activeLicenses} · BANNED: ${summary.bannedAccounts}`}
      headerFeedback={headerFeedback}
      onTabChange={(id) => setActiveTab(id as typeof activeTab)}
      onNavigateHome={onNavigateHome}
      onNavigateStatus={onNavigateStatus}
      onNavigateConfigs={onNavigateConfigs}
      onLogout={onLogout}
      onRefreshMe={onRefreshMe}
    >
      {error && (
        <div
          role="alert"
          className="mb-5 bg-rose-500/10 border border-rose-500/25 rounded-[3px] px-4 py-2.5 text-xs text-rose-300 text-center"
        >
          {error}
        </div>
      )}

      {activeTab === 'config' && (
        <ScriptConfigPanel token={token} onFeedback={flashHeader} />
      )}

      {activeTab === 'users' && (
        <OwnerUsersPanel token={token} onFeedback={flashHeader} />
      )}

      {activeTab === 'dashboard' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
          {/* Left Card: ACCOUNT DIRECTORY */}
          <section
            aria-label="Platform Accounts"
            className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[390px]"
          >
            <div>
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                ACCOUNT DIRECTORY
              </h2>

              <div className="mt-5 space-y-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6E7685] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search accounts"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search username, key, or HWID..."
                    className="w-full h-9 pl-9 pr-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                  />
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {(['ALL', 'MEMBER', 'ADMIN', 'BANNED'] as const).map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => setRoleFilter(filter)}
                      className={`h-8 text-[10px] font-bold tracking-[0.1em] uppercase rounded-[3px] border transition-colors ${
                        roleFilter === filter
                          ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                          : 'bg-[#07080A] border-[#1B1F28] text-[#9AA2B1] hover:text-white'
                      }`}
                    >
                      {filter === 'MEMBER' ? 'MEMBERS' : filter}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 bg-[#08090C] border border-[#1A1E27] rounded-[3px] max-h-[220px] overflow-y-auto divide-y divide-[#151820]">
                {filteredAccounts.map((entry) => {
                  const isSelected = selectedAccount?.user.id === entry.user.id;
                  return (
                    <button
                      key={entry.user.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(entry.user.id);
                        setRevealKey(false);
                        setConfirmDeleteOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors ${
                        isSelected ? 'bg-[#151923] text-white' : 'hover:bg-white/[0.02] text-[#D2D7E0]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{entry.user.username}</div>
                        <div className="text-[10px] font-mono text-[#6E7685] truncate">
                          {entry.user.role}
                          {entry.license ? ` · ${maskSecret(entry.license.licenseKey, 4)}` : ''}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-mono font-semibold shrink-0 ${
                          entry.user.isBanned || entry.license?.status === 'REVOKED'
                            ? 'text-rose-300'
                            : 'text-[#89B4E8]'
                        }`}
                      >
                        {entry.user.isBanned
                          ? 'BANNED'
                          : entry.license?.status === 'REVOKED'
                            ? 'REVOKED'
                            : 'ACTIVE'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="mt-4 text-[10px] font-mono tracking-[0.08em] uppercase text-[#6E7685]">
              SHOWING {filteredAccounts.length} ACCOUNT{filteredAccounts.length === 1 ? '' : 'S'}
            </p>
          </section>

          {/* Right Card: ACCOUNT GOVERNANCE */}
          <section
            aria-label="Account Governance"
            className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[390px]"
          >
            {!selectedAccount ? (
              <div className="flex-1 flex items-center justify-center text-xs text-[#6E7685]">
                Select an account to manage.
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white truncate">
                      {selectedAccount.user.username}
                    </h2>
                    <span className="text-[10px] font-mono uppercase text-[#89B4E8] shrink-0">
                      {selectedAccount.user.role} · {selectedAccount.user.isBanned ? 'BANNED' : 'ACTIVE'}
                    </span>
                  </div>

                  {selectedAccount.user.role === 'OWNER' ? (
                    <div className="bg-[#08090C] border border-[#1A1E27] rounded-[3px] p-4 text-xs text-[#9AA2B1]">
                      Root Owner account. Permanent unrestricted authority over members, single administrator, and
                      platform configuration.
                    </div>
                  ) : (
                    <>
                      {selectedAccount.user.role === 'MEMBER' && (
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="flex items-center justify-between gap-2 px-3 h-9 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-[10px] font-semibold uppercase tracking-[0.08em] text-[#D2D7E0] cursor-pointer">
                            <span>Downloads</span>
                            <input
                              type="checkbox"
                              checked={selectedAccount.user.permissions.canViewDownloads}
                              disabled={busy}
                              onChange={(e) =>
                                runAction(
                                  `/api/owner/users/${selectedAccount.user.id}/permissions`,
                                  'PATCH',
                                  { canViewDownloads: e.target.checked },
                                  'Permissions updated.'
                                )
                              }
                              className="accent-[#A5CEFF] w-3.5 h-3.5"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 px-3 h-9 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-[10px] font-semibold uppercase tracking-[0.08em] text-[#D2D7E0] cursor-pointer">
                            <span>Self HWID Reset</span>
                            <input
                              type="checkbox"
                              checked={selectedAccount.user.permissions.canSelfResetHwid}
                              disabled={busy}
                              onChange={(e) =>
                                runAction(
                                  `/api/owner/users/${selectedAccount.user.id}/permissions`,
                                  'PATCH',
                                  { canSelfResetHwid: e.target.checked },
                                  'Permissions updated.'
                                )
                              }
                              className="accent-[#A5CEFF] w-3.5 h-3.5"
                            />
                          </label>
                        </div>
                      )}

                      {selectedAccount.license && (
                        <div className="grid grid-cols-2 gap-3">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `/api/admin/members/${selectedAccount.user.id}/reset-hwid`,
                                'POST',
                                {},
                                'HWID reset.'
                              )
                            }
                            className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px]"
                          >
                            RESET HWID
                          </button>
                          <button
                            type="button"
                            disabled={busy || selectedAccount.license.status === 'REVOKED'}
                            onClick={() =>
                              runAction(
                                `/api/admin/members/${selectedAccount.user.id}/revoke-license`,
                                'POST',
                                {},
                                'License revoked.'
                              )
                            }
                            className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-rose-400/50 text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40"
                          >
                            {selectedAccount.license.status === 'REVOKED' ? 'REVOKED' : 'REVOKE KEY'}
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-2">
                        {!selectedAccount.user.isBanned ? (
                          <>
                            <input
                              type="text"
                              aria-label="Ban reason"
                              value={banReason}
                              onChange={(e) => setBanReason(e.target.value)}
                              placeholder="Ban reason (optional)"
                              className="flex-1 min-w-0 h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  `/api/admin/members/${selectedAccount.user.id}/ban`,
                                  'POST',
                                  { reason: banReason },
                                  'Account banned.'
                                )
                              }
                              className="h-9 px-4 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold tracking-[0.12em] uppercase text-rose-300 rounded-[3px] whitespace-nowrap"
                            >
                              BAN
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `/api/admin/members/${selectedAccount.user.id}/unban`,
                                'POST',
                                {},
                                'Account unbanned.'
                              )
                            }
                            className="w-full h-9 bg-[#07080A] border border-[#89B4E8]/40 hover:border-[#89B4E8] text-[10px] font-bold tracking-[0.14em] uppercase text-[#89B4E8] rounded-[3px]"
                          >
                            UNBAN ACCOUNT
                          </button>
                        )}
                      </div>

                      <div>
                        {!confirmDeleteOpen ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteOpen(true)}
                            className="w-full h-9 bg-[#07080A] border border-rose-500/35 hover:border-rose-400 text-[10px] font-bold tracking-[0.14em] uppercase text-rose-300 rounded-[3px] disabled:opacity-40 transition-colors"
                          >
                            DELETE ACCOUNT
                          </button>
                        ) : (
                          <div className="flex items-center justify-between gap-2 px-3 h-9 bg-rose-500/10 border border-rose-500/35 rounded-[3px]">
                            <span className="text-[10px] font-mono text-rose-200 truncate">
                              Delete {selectedAccount.user.username}?
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDeleteOpen(false)}
                                className="h-6 px-2.5 bg-[#07080A] border border-[#1B1F28] text-[9px] font-bold tracking-[0.1em] uppercase text-[#9AA2B1] hover:text-white rounded-[2px]"
                              >
                                CANCEL
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `/api/admin/members/${selectedAccount.user.id}`,
                                    'DELETE',
                                    undefined,
                                    'Account deleted.'
                                  )
                                }
                                className="h-6 px-2.5 bg-rose-500/20 border border-rose-400/60 hover:bg-rose-500/30 text-[9px] font-bold tracking-[0.1em] uppercase text-rose-200 rounded-[2px]"
                              >
                                CONFIRM DELETE
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Bottom LICENSED KEY section */}
                <div className="mt-6">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="owner-licensed-key"
                      className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#6E7685]"
                    >
                      LICENSED KEY
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => selectedAccount.license && handleCopyKey(selectedAccount.license.licenseKey)}
                        disabled={!selectedAccount.license}
                        aria-label="Copy license key"
                        className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRevealKey((p) => !p)}
                        disabled={!selectedAccount.license}
                        aria-label={revealKey ? 'Hide key' : 'Reveal key'}
                        className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
                      >
                        {revealKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <input
                    id="owner-licensed-key"
                    type="text"
                    readOnly
                    value={
                      selectedAccount.license
                        ? revealKey
                          ? selectedAccount.license.licenseKey
                          : maskSecret(selectedAccount.license.licenseKey, 4)
                        : 'PRIVILEGED ACCOUNT (NO LICENSE KEY)'
                    }
                    className="w-full h-10 px-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-xs text-[#DCE1EA] focus:outline-none"
                  />

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685] tabular-nums">
                    <span>
                      HWID: {selectedAccount.license?.hwid ?? selectedAccount.license?.hwidStatus ?? 'N/A'}
                    </span>
                    <span>{formatDateTime(selectedAccount.user.createdAt)}</span>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {activeTab === 'posts' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
          <section
            aria-label="Publish Post"
            className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[390px]"
          >
            <div>
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                PUBLISH POST
              </h2>

              <form onSubmit={handleCreatePost} className="mt-5 space-y-3.5">
                <div>
                  <span className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5">
                    CATEGORY
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['NEWS', 'UPDATES'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setPostCategory(cat)}
                        className={`h-9 text-[10px] font-bold tracking-[0.12em] uppercase rounded-[3px] border transition-colors ${
                          postCategory === cat
                            ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                            : 'bg-[#07080A] border-[#1B1F28] text-[#9AA2B1] hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="owner-post-title"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    TITLE
                  </label>
                  <input
                    id="owner-post-title"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={postTitle}
                    onChange={(e) => setPostTitle(e.target.value)}
                    placeholder="Enter post title"
                    className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="owner-post-body"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    CONTENT
                  </label>
                  <textarea
                    id="owner-post-body"
                    required
                    minLength={2}
                    maxLength={4000}
                    rows={4}
                    value={postBody}
                    onChange={(e) => setPostBody(e.target.value)}
                    placeholder="Write update or news details..."
                    className="w-full p-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 resize-y"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-50"
                >
                  {busy ? 'PUBLISHING...' : `POST TO ${postCategory}`}
                </button>
              </form>
            </div>
          </section>

          <section
            aria-label="Published Posts"
            className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[390px]"
          >
            <div>
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                PUBLISHED POSTS
              </h2>

              <div className="grid grid-cols-3 gap-2 mt-5">
                {(['ALL', 'NEWS', 'UPDATES'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setPostFilter(filter)}
                    className={`h-8 text-[10px] font-bold tracking-[0.1em] uppercase rounded-[3px] border transition-colors ${
                      postFilter === filter
                        ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                        : 'bg-[#07080A] border-[#1B1F28] text-[#9AA2B1] hover:text-white'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <div className="mt-4 bg-[#08090C] border border-[#1A1E27] rounded-[3px] max-h-[260px] overflow-y-auto divide-y divide-[#151820]">
                {filteredPosts.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#6E7685]">No posts published yet.</p>
                ) : (
                  filteredPosts.map((post) => (
                    <div key={post.id} className="p-3.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-mono font-bold tracking-[0.1em] uppercase text-[#89B4E8]">
                              {post.category}
                            </span>
                            <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                              {formatDateTime(post.createdAt)}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-white mt-0.5">{post.title}</div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeletePost(post.id)}
                          aria-label={`Delete post ${post.title}`}
                          className="shrink-0 h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[9px] font-bold tracking-[0.1em] uppercase text-rose-300 rounded-[3px] inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>DELETE</span>
                        </button>
                      </div>
                      <p className="text-xs text-[#9AA2B1] whitespace-pre-wrap break-words">{post.body}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <p className="mt-4 text-[10px] font-mono tracking-[0.08em] uppercase text-[#6E7685]">
              SHOWING {filteredPosts.length} POST{filteredPosts.length === 1 ? '' : 'S'}
            </p>
          </section>
        </div>
      )}

      {activeTab === 'admin' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
          <section className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                SINGLE ADMINISTRATOR
              </h2>
              {overview?.adminAccount ? (
                <dl className="mt-6 space-y-3 text-xs">
                  <div className="flex justify-between py-2 border-b border-[#1A1E27]">
                    <dt className="text-[#6E7685] uppercase text-[10px] tracking-[0.1em]">Username</dt>
                    <dd className="text-white font-semibold">{overview.adminAccount.user.username}</dd>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[#1A1E27]">
                    <dt className="text-[#6E7685] uppercase text-[10px] tracking-[0.1em]">Status</dt>
                    <dd className={overview.adminAccount.user.isBanned ? 'text-rose-300' : 'text-[#89B4E8]'}>
                      {overview.adminAccount.user.isBanned ? 'BANNED' : 'ACTIVE'}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[#6E7685] uppercase text-[10px] tracking-[0.1em]">Provisioned</dt>
                    <dd className="text-[#D2D7E0] font-mono tabular-nums">
                      {formatDateTime(overview.adminAccount.user.createdAt)}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-6 text-xs text-[#6E7685]">No administrator provisioned.</p>
              )}
            </div>
            <p className="mt-6 text-[10px] font-mono uppercase tracking-[0.08em] text-[#6E7685]">
              ENFORCED LIMIT: 1 ADMIN ACCOUNT
            </p>
          </section>

          <section className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7">
            <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
              ROTATE ADMIN
            </h2>
            <form onSubmit={handleRotateAdmin} className="mt-5 space-y-3.5">
              <div>
                <label
                  htmlFor="rotate-admin-user"
                  className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                >
                  ADMIN USERNAME
                </label>
                <input
                  id="rotate-admin-user"
                  type="text"
                  required
                  minLength={3}
                  value={newAdminUser}
                  onChange={(e) => setNewAdminUser(e.target.value)}
                  className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="rotate-admin-pass"
                  className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                >
                  NEW PASSWORD
                </label>
                <input
                  id="rotate-admin-pass"
                  type="password"
                  required
                  minLength={8}
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px]"
              >
                {busy ? 'UPDATING...' : 'UPDATE ADMINISTRATOR'}
              </button>
            </form>
          </section>
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
          <section className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7">
            <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
              PLATFORM SETTINGS
            </h2>
            <form onSubmit={handleSaveSettings} className="mt-5 space-y-3.5">
              <div>
                <label
                  htmlFor="setting-service-label"
                  className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                >
                  SERVICE LABEL
                </label>
                <input
                  id="setting-service-label"
                  type="text"
                  value={formSettings.serviceLabel}
                  onChange={(e) => setFormSettings((s) => ({ ...s, serviceLabel: e.target.value }))}
                  className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="setting-notice"
                  className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                >
                  BANNER NOTICE
                </label>
                <input
                  id="setting-notice"
                  type="text"
                  value={formSettings.platformNotice}
                  onChange={(e) => setFormSettings((s) => ({ ...s, platformNotice: e.target.value }))}
                  placeholder="Optional banner text"
                  className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="setting-discord-url"
                  className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                >
                  DISCORD LINK
                </label>
                <input
                  id="setting-discord-url"
                  type="url"
                  value={formSettings.discordUrl}
                  onChange={(e) => setFormSettings((s) => ({ ...s, discordUrl: e.target.value }))}
                  placeholder="https://discord.gg/..."
                  className="w-full h-10 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-sm text-white placeholder-[#5B6372]"
                />
              </div>
              <label className="flex items-center justify-between px-3 h-10 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs cursor-pointer">
                <span>Allow Registration</span>
                <input
                  type="checkbox"
                  checked={formSettings.registrationEnabled}
                  onChange={(e) => setFormSettings((s) => ({ ...s, registrationEnabled: e.target.checked }))}
                  className="accent-[#A5CEFF] w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between px-3 h-10 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs cursor-pointer">
                <span>Require HWID Binding</span>
                <input
                  type="checkbox"
                  checked={formSettings.requireHwidBinding}
                  onChange={(e) => setFormSettings((s) => ({ ...s, requireHwidBinding: e.target.checked }))}
                  className="accent-[#A5CEFF] w-4 h-4"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px]"
              >
                SAVE SETTINGS
              </button>
            </form>
          </section>

          <section className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                JNKIE API V2
              </h2>
              <dl className="mt-5 space-y-3 text-xs">
                <div className="flex justify-between py-2 border-b border-[#1A1E27]">
                  <dt className="text-[#6E7685] uppercase text-[10px] tracking-[0.1em]">JNKIE_API_KEY</dt>
                  <dd className={overview?.jnkie.configured ? 'text-[#89B4E8]' : 'text-amber-300'}>
                    {overview?.jnkie.configured ? 'CONFIGURED' : 'MISSING'}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-[#1A1E27]">
                  <dt className="text-[#6E7685] uppercase text-[10px] tracking-[0.1em]">ENDPOINT</dt>
                  <dd className="font-mono text-[#D2D7E0]">
                    {overview?.jnkie.baseUrl || 'https://api.jnkie.com/api/v2'}
                  </dd>
                </div>
              </dl>
              <p className="mt-4 text-[11px] text-[#9AA2B1] leading-relaxed bg-[#08090C] border border-[#1A1E27] rounded-[3px] p-3.5">
                {overview?.jnkie.documentationNote}
              </p>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'audit' && (
        <section className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] overflow-hidden">
          <div className="px-5 py-3 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between">
            <h2 className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">AUDIT TRAIL</h2>
            <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
              {overview?.auditLogs.length ?? 0} EVENTS
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0A0C10] text-[#6E7685] border-b border-[#1A1E27] text-[10px] uppercase tracking-[0.08em]">
                <tr>
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Target</th>
                  <th className="py-2.5 px-4">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151820]">
                {(overview?.auditLogs ?? []).map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#6E7685] whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-white font-medium">{log.actorUsername}</td>
                    <td className="py-2.5 px-4 font-mono text-[#89B4E8]">{log.action}</td>
                    <td className="py-2.5 px-4 text-[#D2D7E0]">{log.targetUsername || '—'}</td>
                    <td className="py-2.5 px-4 text-[#9AA2B1]">{log.detail || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </DashboardShell>
  );
}
