import React, { useState } from 'react';
import { Bell, CheckCheck, LogOut, Settings } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { NotificationItem, PlatformSettings, UserProfile } from '../types';
import { SettingsModal } from './SettingsModal';

interface DashboardShellProps {
  user: UserProfile;
  notifications: NotificationItem[];
  settings: PlatformSettings;
  token: string;
  activeTab: string;
  tabs: Array<{ id: string; label: string }>;
  statusBannerTitle: string;
  statusBannerSubtitle: string;
  headerFeedback?: string | null;
  onTabChange: (tabId: string) => void;
  onNavigateHome: () => void;
  onNavigateStatus?: () => void;
  onNavigateConfigs?: () => void;
  onLogout: () => void;
  onRefreshMe: () => Promise<void>;
  children: React.ReactNode;
}

function SignalBarsIcon() {
  return (
    <svg width="42" height="28" viewBox="0 0 42 28" fill="none" aria-hidden="true">
      <rect x="2" y="24" width="3.5" height="4" rx="1" fill="#3B4F6B" />
      <rect x="8.5" y="18" width="3.5" height="10" rx="1" fill="#4C688E" />
      <rect x="15" y="10" width="3.5" height="18" rx="1" fill="#6387B7" />
      <rect x="21.5" y="2" width="3.5" height="26" rx="1" fill="#89B4E8" />
      <rect x="28" y="11" width="3.5" height="17" rx="1" fill="#5D7EA8" />
      <rect x="34.5" y="17" width="3.5" height="11" rx="1" fill="#476082" />
    </svg>
  );
}

export function DashboardShell({
  user,
  notifications,
  settings,
  token,
  activeTab,
  tabs,
  statusBannerTitle,
  statusBannerSubtitle,
  headerFeedback,
  onTabChange,
  onNavigateHome,
  onNavigateStatus,
  onNavigateConfigs,
  onLogout,
  onRefreshMe,
  children,
}: DashboardShellProps) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const userCode = `0x${user.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;

  async function handleMarkAllRead() {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST', token });
      await onRefreshMe();
    } catch {
      // ignore transient error
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#ECEEF2] pb-12">
      <div className="w-full max-w-[960px] mx-auto px-4 pt-4 space-y-4">
        {/* Compact Two-Row Navigation Box matching PRADA.WTF */}
        <header className="bg-[#13151B] border border-[#1E222B] rounded-[4px] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          {/* Row 1: CELINE | Center feedback | Hex user code */}
          <div className="px-6 h-14 flex items-center justify-between gap-4 border-b border-[#1E222B]">
            <button
              type="button"
              onClick={onNavigateHome}
              className="text-[21px] font-extrabold tracking-tight text-white uppercase leading-none whitespace-nowrap shrink-0"
            >
              CELINE
            </button>

            <div className="text-xs font-semibold text-[#ECEEF2] text-center truncate">
              {headerFeedback || ''}
            </div>

            <span className="font-mono text-[11px] text-[#9AA2B1] tabular-nums shrink-0">
              {userCode}
            </span>
          </div>

          {/* Row 2: Nav Links (left) + Notification / Settings / Logout icons (right) */}
          <div className="px-6 h-11 bg-[#181B22] flex items-center justify-between gap-4">
            <nav aria-label="Dashboard" className="flex items-center gap-6 h-full overflow-x-auto">
              <button
                type="button"
                onClick={onNavigateHome}
                className="h-full flex items-center text-[13px] font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </button>
              {onNavigateStatus && (
                <button
                  type="button"
                  onClick={onNavigateStatus}
                  className="h-full flex items-center text-[13px] font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap shrink-0"
                >
                  STATUS
                </button>
              )}
              {onNavigateConfigs && (
                <button
                  type="button"
                  onClick={onNavigateConfigs}
                  className="h-full flex items-center text-[13px] font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap shrink-0"
                >
                  CONFIGS
                </button>
              )}
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onTabChange(tab.id)}
                    className={`h-full flex items-center text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                      isActive
                        ? 'text-[#89B4E8] border-[#89B4E8]'
                        : 'text-[#9AA2B1] hover:text-white border-transparent'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2 shrink-0 relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative p-1.5 text-[#9AA2B1] hover:text-white transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#89B4E8]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Account settings"
                className="p-1.5 text-[#9AA2B1] hover:text-white transition-colors"
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                className="p-1.5 text-[#9AA2B1] hover:text-rose-300 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>

              {notifOpen && (
                <div
                  role="region"
                  aria-label="Notifications"
                  className="absolute right-0 top-10 w-80 bg-[#13151B] border border-[#242936] rounded-[3px] shadow-[0_20px_50px_rgba(0,0,0,0.75)] z-50 overflow-hidden"
                >
                  <div className="px-4 py-2.5 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between">
                    <span className="text-[11px] font-bold tracking-[0.08em] uppercase text-[#DCE1EA]">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="inline-flex items-center gap-1 text-[11px] text-[#89B4E8] hover:text-[#A5CEFF]"
                      >
                        <CheckCheck className="w-3 h-3" />
                        <span>Mark read</span>
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#1E222B]">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-[#6E7685]">No recent notifications.</p>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className={`p-3.5 text-xs ${n.isRead ? 'opacity-65' : 'bg-[#171B24]'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-white">{n.title}</span>
                            <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                              {new Date(n.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-[#9AA2B1] mt-1 leading-relaxed">{n.detail}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {settings.platformNotice && (
          <div className="bg-[#13151B] border border-[#1E222B] rounded-[3px] px-5 py-2.5 text-xs text-[#A5CEFF] flex items-center justify-between gap-4">
            <span>{settings.platformNotice}</span>
            <span className="text-[#6E7685] font-mono text-[10px] uppercase shrink-0">
              {settings.serviceLabel}
            </span>
          </div>
        )}

        {/* Main Dark Gray Content Container matching PRADA.WTF Dashboard */}
        <main className="bg-[#13151B] border border-[#1E222B] rounded-[4px] shadow-[0_14px_40px_rgba(0,0,0,0.45)] px-6 py-8 sm:px-9 sm:py-10">
          {/* Centered Verification Indicator near top */}
          <section aria-label="Verification Status" className="flex flex-col items-center text-center mb-8">
            <SignalBarsIcon />
            <h1 className="mt-3 text-xl font-extrabold tracking-[0.06em] uppercase text-white">
              {statusBannerTitle}
            </h1>
            <p className="mt-1.5 text-[10px] font-mono tracking-[0.2em] uppercase text-[#6E7685]">
              {statusBannerSubtitle}
            </p>
          </section>

          {children}
        </main>
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        user={user}
        token={token}
        onPasswordUpdated={onRefreshMe}
      />
    </div>
  );
}
