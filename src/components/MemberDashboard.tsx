import React, { useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { apiFetch, formatDateTime, formatShortDate, maskSecret } from '../lib/api';
import type { JnkieIntegrationNote, LicenseRecord, NotificationItem, PlatformSettings, UserProfile } from '../types';
import { DashboardShell } from './DashboardShell';
import { ScriptConfigPanel } from './ScriptConfigPanel';
import { OwnerUsersPanel } from './OwnerUsersPanel';

interface MemberDashboardProps {
  user: UserProfile;
  license: LicenseRecord | null;
  notifications: NotificationItem[];
  settings: PlatformSettings;
  jnkie: JnkieIntegrationNote;
  token: string;
  initialNotice?: string | null;
  onDismissInitialNotice?: () => void;
  onNavigateHome: () => void;
  onNavigateStatus?: () => void;
  onNavigateConfigs?: () => void;
  onLogout: () => void;
  onRefreshMe: () => Promise<void>;
}

export function MemberDashboard({
  user,
  license,
  notifications,
  settings,
  token,
  initialNotice,
  onDismissInitialNotice,
  onNavigateHome,
  onNavigateStatus,
  onNavigateConfigs,
  onLogout,
  onRefreshMe,
}: MemberDashboardProps) {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'config' | 'users'>('dashboard');
  const [showKey, setShowKey] = useState(false);
  const [showHwid, setShowHwid] = useState(false);
  const [headerFeedback, setHeaderFeedback] = useState<string | null>(initialNotice ?? null);
  const [verifying, setVerifying] = useState(false);
  const [hwidPromptOpen, setHwidPromptOpen] = useState(false);
  const [hwidInput, setHwidInput] = useState('');
  const [hwidBusy, setHwidBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function flashHeader(text: string) {
    setHeaderFeedback(text);
    setTimeout(() => setHeaderFeedback((cur) => (cur === text ? null : cur)), 2000);
  }

  async function copyValue(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      flashHeader('Copied to clipboard.');
    } catch {
      setError('Clipboard copy unavailable.');
    }
  }

  async function handleVerifyLicense() {
    setVerifying(true);
    setError(null);
    try {
      const res = await apiFetch<{ verified: boolean; message: string }>('/api/member/verify-license', {
        method: 'POST',
        token,
      });
      flashHeader(res.verified ? 'License verified.' : res.message);
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  }

  async function handleBindHwid(e: React.FormEvent) {
    e.preventDefault();
    setHwidBusy(true);
    setError(null);
    try {
      await apiFetch('/api/member/bind-hwid', {
        method: 'POST',
        token,
        body: { hwid: hwidInput.trim() },
      });
      setHwidInput('');
      setHwidPromptOpen(false);
      flashHeader('HWID bound.');
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to bind HWID.');
    } finally {
      setHwidBusy(false);
    }
  }

  async function handleResetHwid() {
    setHwidBusy(true);
    setError(null);
    try {
      await apiFetch('/api/member/reset-hwid', {
        method: 'POST',
        token,
      });
      flashHeader('HWID reset.');
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset HWID.');
    } finally {
      setHwidBusy(false);
    }
  }

  const statusTitle =
    license?.status === 'ACTIVE'
      ? license.hwid
        ? 'VERIFIED'
        : 'VERIFYING...'
      : license?.status === 'REVOKED'
        ? 'REVOKED'
        : license?.status === 'EXPIRED'
          ? 'EXPIRED'
          : 'UNBOUND';

  const statusSubtitle =
    license?.status === 'ACTIVE'
      ? license.hwid
        ? `${user.username.toUpperCase()} · ${license.tierName?.toUpperCase() || 'STANDARD'} · ACTIVE`
        : `${user.username.toUpperCase()} · WAITING FOR HWID BINDING...`
      : `${user.username.toUpperCase()} · ${license?.status || 'NO LICENSE'}`;

  const keyDisplay = license
    ? showKey
      ? license.licenseKey
      : maskSecret(license.licenseKey, 4)
    : '';

  const hwidDisplay = license?.hwid
    ? showHwid
      ? license.hwid
      : maskSecret(license.hwid, 4)
    : license?.hwidStatus === 'RESET'
      ? 'RESET'
      : 'UNBOUND';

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
        ...(user.isOwner ? [{ id: 'users', label: 'Users' }] : []),
      ]}
      statusBannerTitle={statusTitle}
      statusBannerSubtitle={statusSubtitle}
      headerFeedback={headerFeedback}
      onTabChange={(id) => setActiveTab(id as 'dashboard' | 'config' | 'users')}
      onNavigateHome={onNavigateHome}
      onNavigateStatus={onNavigateStatus}
      onNavigateConfigs={onNavigateConfigs}
      onLogout={onLogout}
      onRefreshMe={onRefreshMe}
    >
      {initialNotice && (
        <div
          role="status"
          className="mb-5 bg-emerald-500/10 border border-emerald-500/25 rounded-[3px] px-4 py-2.5 text-xs text-emerald-300 flex items-center justify-between gap-3"
        >
          <span>{initialNotice}</span>
          {onDismissInitialNotice && (
            <button
              type="button"
              onClick={onDismissInitialNotice}
              aria-label="Dismiss notification"
              className="text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-200 hover:text-white"
            >
              DISMISS
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-5 bg-rose-500/10 border border-rose-500/25 rounded-[3px] px-4 py-2.5 text-xs text-rose-300 text-center"
        >
          {error}
        </div>
      )}

      {activeTab === 'config' ? (
        <ScriptConfigPanel
          token={token}
          licenseKey={license?.licenseKey}
          onFeedback={flashHeader}
        />
      ) : activeTab === 'users' && user.isOwner ? (
        <OwnerUsersPanel token={token} onFeedback={flashHeader} />
      ) : (
        /* Two Equal-Sized Side-by-Side Cards matching PRADA.WTF */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        {/* Left Card: CELINE LICENSE */}
        <section
          aria-label="CELINE License"
          className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[250px]"
        >
          <div>
            <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
              CELINE LICENSE
            </h2>

            <div className="grid grid-cols-2 gap-3 mt-6">
              <button
                type="button"
                onClick={handleVerifyLicense}
                disabled={verifying || !license}
                className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
              >
                {verifying ? 'CHECKING' : 'VERIFY'}
              </button>
              <button
                type="button"
                onClick={() => license && copyValue(license.licenseKey)}
                disabled={!license}
                className="h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
              >
                COPY KEY
              </button>
            </div>
          </div>

          <div className="mt-7">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label
                htmlFor="member-licensed-key"
                className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#6E7685]"
              >
                LICENSED KEY
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => license && copyValue(license.licenseKey)}
                  disabled={!license}
                  aria-label="Copy license key"
                  className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  disabled={!license}
                  aria-label={showKey ? 'Hide license key' : 'Reveal license key'}
                  className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40 transition-colors"
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <input
              id="member-licensed-key"
              type="text"
              readOnly
              value={keyDisplay}
              placeholder="No license bound"
              className="w-full h-10 px-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-xs text-[#DCE1EA] focus:outline-none"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685] tabular-nums">
              <span>{license ? `${license.status} · ${license.tierName || 'Standard'}` : 'NO KEY'}</span>
              <span>EXP: {formatShortDate(license?.expiresAt)}</span>
            </div>
          </div>
        </section>

        {/* Right Card: CELINE HARDWARE */}
        <section
          aria-label="CELINE Hardware"
          className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-6 sm:p-7 flex flex-col justify-between min-h-[250px]"
        >
          <div>
            <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
              CELINE HARDWARE
            </h2>

            <div className="mt-6">
              {!license?.hwid && license?.status === 'ACTIVE' ? (
                !hwidPromptOpen ? (
                  <button
                    type="button"
                    onClick={() => setHwidPromptOpen(true)}
                    className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] transition-colors"
                  >
                    BIND HWID
                  </button>
                ) : (
                  <form onSubmit={handleBindHwid} className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      minLength={6}
                      aria-label="Hardware ID input"
                      value={hwidInput}
                      onChange={(e) => setHwidInput(e.target.value)}
                      placeholder="Enter HWID..."
                      className="flex-1 min-w-0 h-10 px-3 bg-[#08090C] border border-[#1E222B] rounded-[3px] font-mono text-xs text-white focus:outline-none focus:border-[#89B4E8]/60"
                    />
                    <button
                      type="submit"
                      disabled={hwidBusy}
                      className="h-10 px-4 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px]"
                    >
                      SAVE
                    </button>
                  </form>
                )
              ) : user.permissions.canSelfResetHwid ? (
                <button
                  type="button"
                  onClick={handleResetHwid}
                  disabled={hwidBusy || !license?.hwid}
                  className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
                >
                  {hwidBusy ? 'RESETTING...' : 'RESET HWID'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleVerifyLicense}
                  disabled={verifying || !license}
                  className="w-full h-10 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.14em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 transition-colors"
                >
                  CHECK STATUS
                </button>
              )}
            </div>
          </div>

          <div className="mt-7">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label
                htmlFor="member-hwid-field"
                className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#6E7685]"
              >
                HARDWARE ID
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => license?.hwid && copyValue(license.hwid)}
                  disabled={!license?.hwid}
                  aria-label="Copy HWID"
                  className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowHwid((prev) => !prev)}
                  disabled={!license?.hwid}
                  aria-label={showHwid ? 'Hide HWID' : 'Reveal HWID'}
                  className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40 transition-colors"
                >
                  {showHwid ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <input
              id="member-hwid-field"
              type="text"
              readOnly
              value={hwidDisplay}
              className="w-full h-10 px-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-xs text-[#DCE1EA] focus:outline-none"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685] tabular-nums">
              <span>{user.isBanned ? 'SUSPENDED' : 'ACCOUNT ACTIVE'}</span>
              <span>BOUND: {formatDateTime(license?.hwidBoundAt)}</span>
            </div>
          </div>
        </section>
      </div>
      )}
    </DashboardShell>
  );
}
