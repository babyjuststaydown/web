import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eye, EyeOff, Search } from 'lucide-react';
import { apiFetch, formatDateTime, maskSecret } from '../lib/api';
import type {
  AdminMembersResponse,
  MemberEntry,
  NotificationItem,
  PlatformSettings,
  UserProfile,
} from '../types';
import { DashboardShell } from './DashboardShell';
import { ScriptConfigPanel } from './ScriptConfigPanel';

interface AdminDashboardProps {
  user: UserProfile;
  notifications: NotificationItem[];
  settings: PlatformSettings;
  token: string;
  onNavigateHome: () => void;
  onNavigateStatus?: () => void;
  onNavigateConfigs?: () => void;
  onLogout: () => void;
  onRefreshMe: () => Promise<void>;
}

export function AdminDashboard({
  user,
  notifications,
  settings,
  token,
  onNavigateHome,
  onNavigateStatus,
  onNavigateConfigs,
  onLogout,
  onRefreshMe,
}: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'config'>('dashboard');
  const [data, setData] = useState<AdminMembersResponse | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'banned' | 'revoked'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [headerFeedback, setHeaderFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function flashHeader(text: string) {
    setHeaderFeedback(text);
    setTimeout(() => setHeaderFeedback((cur) => (cur === text ? null : cur)), 2200);
  }

  const loadMembers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      const res = await apiFetch<AdminMembersResponse>(`/api/admin/members?${qs.toString()}`, { token });
      setData(res);
      setSelectedId((prev) => {
        if (prev && res.members.some((m) => m.user.id === prev)) return prev;
        return res.members[0]?.user.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load members.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, token]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const selectedMember: MemberEntry | null =
    data?.members.find((m) => m.user.id === selectedId) ?? data?.members[0] ?? null;

  async function runMemberAction(endpoint: string, body: unknown, successText: string) {
    if (!selectedMember) return;
    setActionLoading(true);
    setError(null);
    try {
      await apiFetch(endpoint, { method: 'POST', token, body });
      flashHeader(successText);
      setBanReason('');
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionLoading(false);
    }
  }

  async function handleDeleteMember() {
    if (!selectedMember) return;
    setActionLoading(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/members/${selectedMember.user.id}`, {
        method: 'DELETE',
        token,
      });
      setConfirmDeleteOpen(false);
      flashHeader('Account deleted.');
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
    } finally {
      setActionLoading(false);
    }
  }

  async function handleCopyKey(keyValue: string) {
    try {
      await navigator.clipboard.writeText(keyValue);
      flashHeader('Copied to clipboard.');
    } catch {
      // ignore
    }
  }

  const summary = data?.summary ?? { totalMembers: 0, activeLicenses: 0, bannedMembers: 0, revokedLicenses: 0 };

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
      ]}
      statusBannerTitle="ADMINISTRATOR"
      statusBannerSubtitle={`MEMBERS: ${summary.totalMembers} · ACTIVE: ${summary.activeLicenses} · BANNED: ${summary.bannedMembers}`}
      headerFeedback={headerFeedback}
      onTabChange={(id) => setActiveTab(id as 'dashboard' | 'config')}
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

      {activeTab === 'config' ? (
        <ScriptConfigPanel token={token} onFeedback={flashHeader} />
      ) : (
      /* Two Equal-Sized Side-by-Side Cards matching PRADA.WTF */
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        {/* Left Card: MEMBER DIRECTORY */}
        <section
          aria-label="Member Directory"
          className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[380px]"
        >
          <div>
            <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
              MEMBER DIRECTORY
            </h2>

            <div className="mt-5 space-y-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7685] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  aria-label="Search members by username, key, or HWID"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search username, key, or HWID..."
                  className="w-full h-9 pl-9 pr-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                />
              </div>

              <div className="grid grid-cols-4 gap-2">
                {(['all', 'active', 'banned', 'revoked'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setStatusFilter(filter)}
                    className={`h-8 text-[10px] font-bold tracking-[0.1em] uppercase rounded-[3px] border transition-colors ${
                      statusFilter === filter
                        ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                        : 'bg-[#07080A] border-[#1B1F28] text-[#9AA2B1] hover:text-white'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 bg-[#08090C] border border-[#1A1E27] rounded-[3px] max-h-[210px] overflow-y-auto divide-y divide-[#151820]">
              {loading ? (
                <p className="py-8 text-center text-xs text-[#6E7685]">Loading...</p>
              ) : !data || data.members.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#6E7685]">No members found.</p>
              ) : (
                data.members.map((entry) => {
                  const isSelected = selectedMember?.user.id === entry.user.id;
                  const state = entry.user.isBanned
                    ? 'BANNED'
                    : entry.license?.status === 'REVOKED'
                      ? 'REVOKED'
                      : 'ACTIVE';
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
                          {entry.license ? maskSecret(entry.license.licenseKey, 4) : 'NO KEY'}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-mono font-semibold shrink-0 ${
                          state === 'ACTIVE' ? 'text-[#89B4E8]' : 'text-rose-300'
                        }`}
                      >
                        {state}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <p className="mt-4 text-[10px] font-mono tracking-[0.08em] uppercase text-[#6E7685]">
            ADMIN SCOPE: MEMBERS ONLY · OWNER PROTECTED
          </p>
        </section>

        {/* Right Card: MEMBER CONTROL */}
        <section
          aria-label="Member Control"
          className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[380px]"
        >
          {!selectedMember ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center">
              <h2 className="text-[19px] font-extrabold tracking-tight uppercase text-white">
                MEMBER CONTROL
              </h2>
              <p className="text-xs text-[#6E7685] mt-2">Select a member from the directory to manage.</p>
            </div>
          ) : (
            <>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white truncate">
                    {selectedMember.user.username}
                  </h2>
                  <span
                    className={`text-[10px] font-mono uppercase shrink-0 ${
                      selectedMember.user.isBanned ? 'text-rose-300' : 'text-[#89B4E8]'
                    }`}
                  >
                    {selectedMember.user.isBanned ? 'BANNED' : 'ACTIVE'}
                  </span>
                </div>

                {/* Black Rectangular Action Buttons */}
                <div className="grid grid-cols-2 gap-3 mt-5">
                  <button
                    type="button"
                    disabled={actionLoading || !selectedMember.license}
                    onClick={() =>
                      runMemberAction(
                        `/api/admin/members/${selectedMember.user.id}/reset-hwid`,
                        {},
                        'HWID reset.'
                      )
                    }
                    className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
                  >
                    RESET HWID
                  </button>
                  <button
                    type="button"
                    disabled={
                      actionLoading || !selectedMember.license || selectedMember.license.status === 'REVOKED'
                    }
                    onClick={() =>
                      runMemberAction(
                        `/api/admin/members/${selectedMember.user.id}/revoke-license`,
                        {},
                        'License revoked.'
                      )
                    }
                    className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-rose-400/50 text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
                  >
                    {selectedMember.license?.status === 'REVOKED' ? 'REVOKED' : 'REVOKE KEY'}
                  </button>
                </div>

                {/* Ban / Unban Row */}
                <div className="mt-3 flex items-center gap-2">
                  {!selectedMember.user.isBanned ? (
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
                        disabled={actionLoading}
                        onClick={() =>
                          runMemberAction(
                            `/api/admin/members/${selectedMember.user.id}/ban`,
                            { reason: banReason },
                            'Member banned.'
                          )
                        }
                        className="h-9 px-4 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold tracking-[0.12em] uppercase text-rose-300 rounded-[3px] whitespace-nowrap"
                      >
                        BAN MEMBER
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() =>
                        runMemberAction(
                          `/api/admin/members/${selectedMember.user.id}/unban`,
                          {},
                          'Member unbanned.'
                        )
                      }
                      className="w-full h-9 bg-[#07080A] border border-[#89B4E8]/40 hover:border-[#89B4E8] text-[10px] font-bold tracking-[0.14em] uppercase text-[#89B4E8] rounded-[3px]"
                    >
                      UNBAN MEMBER
                    </button>
                  )}
                </div>

                {/* Delete Account Row with Inline Confirmation */}
                <div className="mt-3">
                  {!confirmDeleteOpen ? (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="w-full h-9 bg-[#07080A] border border-rose-500/35 hover:border-rose-400 text-[10px] font-bold tracking-[0.14em] uppercase text-rose-300 rounded-[3px] disabled:opacity-40 transition-colors"
                    >
                      DELETE ACCOUNT
                    </button>
                  ) : (
                    <div className="flex items-center justify-between gap-2 px-3 h-9 bg-rose-500/10 border border-rose-500/35 rounded-[3px]">
                      <span className="text-[10px] font-mono text-rose-200 truncate">
                        Delete {selectedMember.user.username}?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => setConfirmDeleteOpen(false)}
                          className="h-6 px-2.5 bg-[#07080A] border border-[#1B1F28] text-[9px] font-bold tracking-[0.1em] uppercase text-[#9AA2B1] hover:text-white rounded-[2px]"
                        >
                          CANCEL
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={handleDeleteMember}
                          className="h-6 px-2.5 bg-rose-500/20 border border-rose-400/60 hover:bg-rose-500/30 text-[9px] font-bold tracking-[0.1em] uppercase text-rose-200 rounded-[2px]"
                        >
                          CONFIRM DELETE
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom LICENSED KEY field matching Screenshot 1 */}
              <div className="mt-6">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label
                    htmlFor="admin-licensed-key"
                    className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#6E7685]"
                  >
                    LICENSED KEY
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectedMember.license && handleCopyKey(selectedMember.license.licenseKey)}
                      disabled={!selectedMember.license}
                      aria-label="Copy member license key"
                      className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRevealKey((p) => !p)}
                      disabled={!selectedMember.license}
                      aria-label={revealKey ? 'Hide member key' : 'Reveal member key'}
                      className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
                    >
                      {revealKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <input
                  id="admin-licensed-key"
                  type="text"
                  readOnly
                  value={
                    selectedMember.license
                      ? revealKey
                        ? selectedMember.license.licenseKey
                        : maskSecret(selectedMember.license.licenseKey, 4)
                      : 'NONE'
                  }
                  className="w-full h-10 px-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-xs text-[#DCE1EA] focus:outline-none"
                />

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685] tabular-nums">
                  <span>HWID: {selectedMember.license?.hwid ?? selectedMember.license?.hwidStatus ?? 'UNBOUND'}</span>
                  <span>{formatDateTime(selectedMember.user.createdAt)}</span>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
      )}
    </DashboardShell>
  );
}
