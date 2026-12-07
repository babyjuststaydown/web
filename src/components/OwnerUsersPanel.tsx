import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import type { OwnerUserSummary } from '../types';

interface OwnerUsersPanelProps {
  token: string;
  onFeedback: (msg: string) => void;
}

export function OwnerUsersPanel({ token, onFeedback }: OwnerUsersPanelProps) {
  const [users, setUsers] = useState<OwnerUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<OwnerUserSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ users: OwnerUserSummary[] }>('/api/users', { token });
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function handleDeleteUser(target: OwnerUserSummary) {
    setBusyId(target.id);
    setError(null);
    try {
      await apiFetch(`/api/users/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        token,
      });
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      setConfirmTarget(null);
      onFeedback(`Deleted user ${target.keyHint}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete user.');
    } finally {
      setBusyId(null);
    }
  }

  const nowMs = Date.now();

  return (
    <section
      aria-label="Owner Users Directory"
      className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] overflow-hidden"
    >
      <div className="px-5 py-3 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
            REGISTERED KEY USERS
          </h2>
          <p className="text-[10px] font-mono text-[#6E7685] mt-0.5">
            Keys masked to final 4 characters · Green dot indicates active poll within 10s
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={loadUsers}
          className="h-8 px-3 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>REFRESH</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="m-4 bg-rose-500/10 border border-rose-500/30 rounded-[3px] px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {confirmTarget && (
        <div
          role="alertdialog"
          aria-label="Confirm delete user data"
          className="m-4 bg-rose-500/10 border border-rose-500/35 rounded-[3px] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <span className="text-xs text-rose-200">
            Delete user <span className="font-mono font-bold">{confirmTarget.keyHint}</span> and remove their entire saved config and version folder?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => setConfirmTarget(null)}
              className="h-8 px-3 bg-[#07080A] border border-[#1B1F28] text-[10px] font-bold uppercase text-[#9AA2B1] hover:text-white rounded-[3px]"
            >
              CANCEL
            </button>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => handleDeleteUser(confirmTarget)}
              className="h-8 px-3.5 bg-rose-500/20 border border-rose-400/60 hover:bg-rose-500/30 text-[10px] font-bold uppercase text-rose-200 rounded-[3px]"
            >
              {busyId === confirmTarget.id ? 'DELETING...' : 'CONFIRM DELETE'}
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#0A0C10] text-[#6E7685] border-b border-[#1A1E27] text-[10px] uppercase tracking-[0.08em]">
            <tr>
              <th className="py-2.5 px-4">Key hint</th>
              <th className="py-2.5 px-4">Registered</th>
              <th className="py-2.5 px-4">Last poll</th>
              <th className="py-2.5 px-4">Version</th>
              <th className="py-2.5 px-4 text-right">Delete</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#151820]">
            {loading && users.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#6E7685] font-mono">
                  Loading registered users...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#6E7685]">
                  No registered key accounts found.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isLive = typeof u.lastPoll === 'number' && nowMs - u.lastPoll < 10_000;
                return (
                  <tr key={u.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono font-semibold text-white">{u.keyHint}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#9AA2B1]">
                      {formatDateTime(u.created)}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="inline-flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#D2D7E0]">
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isLive
                              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                              : 'bg-[#5B6372]'
                          }`}
                        />
                        <span>
                          {u.lastPoll ? formatDateTime(new Date(u.lastPoll).toISOString()) : 'Never'}
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#89B4E8]">v{u.version}</td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        disabled={busyId !== null}
                        aria-label={`Delete user ${u.keyHint}`}
                        onClick={() => setConfirmTarget(u)}
                        className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold uppercase text-rose-300 rounded-[3px] inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>DELETE</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
