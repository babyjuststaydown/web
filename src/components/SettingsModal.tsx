import React, { useState } from 'react';
import { X, Check } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import type { UserProfile } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  token: string;
  onPasswordUpdated: () => void;
}

export function SettingsModal({ open, onClose, user, token, onPasswordUpdated }: SettingsModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/member/password', {
        method: 'POST',
        token,
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password updated.');
      onPasswordUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-md bg-[#13151B] border border-[#242936] rounded-[3px] shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-[#181B22] border-b border-[#1E222B]">
          <div>
            <h2 id="settings-modal-title" className="text-sm font-bold tracking-[0.06em] uppercase text-white">
              Account Settings
            </h2>
            <p className="text-[11px] text-[#6E7685] mt-0.5 font-mono">
              {user.username} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 text-[#9AA2B1] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-4 text-xs pb-4 border-b border-[#1E222B]">
            <div>
              <span className="text-[10px] tracking-[0.1em] uppercase text-[#6E7685] block">Role</span>
              <span className="text-white font-semibold mt-1 block">{user.role}</span>
            </div>
            <div>
              <span className="text-[10px] tracking-[0.1em] uppercase text-[#6E7685] block">Created</span>
              <span className="text-[#D2D7E0] font-mono tabular-nums mt-1 block">
                {formatDateTime(user.createdAt)}
              </span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="settings-current-pw"
                className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
              >
                Current Password
              </label>
              <input
                id="settings-current-pw"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white focus:outline-none focus:border-[#89B4E8]/60"
              />
            </div>

            <div>
              <label
                htmlFor="settings-new-pw"
                className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
              >
                New Password
              </label>
              <input
                id="settings-new-pw"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white focus:outline-none focus:border-[#89B4E8]/60"
              />
            </div>

            <div>
              <label
                htmlFor="settings-confirm-pw"
                className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
              >
                Confirm Password
              </label>
              <input
                id="settings-confirm-pw"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white focus:outline-none focus:border-[#89B4E8]/60"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2">
                {error}
              </p>
            )}
            {success && (
              <p className="text-xs text-[#A5CEFF] bg-[#111926] border border-[#89B4E8]/25 rounded-[2px] px-3 py-2 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                <span>{success}</span>
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 text-[10px] font-bold tracking-[0.1em] uppercase bg-[#0B0C0F] border border-[#1E222B] text-[#9AA2B1] hover:text-white rounded-[2px]"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-9 px-4 text-[10px] font-bold tracking-[0.1em] uppercase bg-[#A5CEFF] hover:bg-[#BAD9FF] text-[#090B0E] rounded-[2px] disabled:opacity-50"
              >
                {submitting ? 'Updating...' : 'Save Password'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
