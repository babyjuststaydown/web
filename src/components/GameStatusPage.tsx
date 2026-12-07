import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, X, Check } from 'lucide-react';
import { apiFetch, formatDateTime, safeExternalUrl } from '../lib/api';
import {
  formatGameStatusText,
  GAME_STATUS_META,
  GAME_STATUS_ORDER,
  type GameStatusKey,
} from '../lib/gameStatus';
import type { GameStatusItem, GamesStatusResponse, PublicStatusResponse } from '../types';

interface GameStatusPageProps {
  onNavigate: (route: '/' | '/status' | '/configs' | '/login' | '/register' | '/dashboard') => void;
  isAuthenticated: boolean;
  isOwner: boolean;
  token: string | null;
  publicStatus: PublicStatusResponse | null;
}

function statusBadgeStyle(status: GameStatusKey): string {
  switch (status) {
    case 'purple':
      return 'bg-purple-500/12 border-purple-500/40 text-purple-200';
    case 'green':
      return 'bg-emerald-500/12 border-emerald-500/40 text-emerald-200';
    case 'yellow':
      return 'bg-amber-500/12 border-amber-500/40 text-amber-200';
    case 'red':
      return 'bg-rose-500/12 border-rose-500/40 text-rose-200';
  }
}

export function GameStatusPage({
  onNavigate,
  isAuthenticated,
  isOwner,
  token,
  publicStatus,
}: GameStatusPageProps) {
  const [games, setGames] = useState<GameStatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newStatus, setNewStatus] = useState<GameStatusKey>('green');
  const [newNote, setNewNote] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editStatus, setEditStatus] = useState<GameStatusKey>('green');
  const [editNote, setEditNote] = useState('');

  const discordUrl = safeExternalUrl(publicStatus?.settings.discordUrl);

  const loadGames = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<GamesStatusResponse>('/api/games');
      setGames(res.games);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load game status board.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadGames();
  }, [loadGames]);

  function flash(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 2500);
  }

  async function handleAddGame(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || !newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ game: GameStatusItem; games: GameStatusItem[] }>('/api/games', {
        method: 'POST',
        token,
        body: {
          name: newName.trim(),
          status: newStatus,
          note: newNote.trim(),
        },
      });
      setGames(res.games);
      setNewName('');
      setNewStatus('green');
      setNewNote('');
      flash(`Added ${res.game.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add game.');
    } finally {
      setBusy(false);
    }
  }

  function startEditing(game: GameStatusItem) {
    setEditingId(game.id);
    setEditName(game.name);
    setEditStatus(game.status);
    setEditNote(game.note);
    setError(null);
  }

  async function handleSaveEdit(e: React.FormEvent, gameId: string) {
    e.preventDefault();
    if (!isOwner || !editName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ game: GameStatusItem; games: GameStatusItem[] }>(
        `/api/games/${encodeURIComponent(gameId)}`,
        {
          method: 'PATCH',
          token,
          body: {
            name: editName.trim(),
            status: editStatus,
            note: editNote.trim(),
          },
        }
      );
      setGames(res.games);
      setEditingId(null);
      flash(`Updated ${res.game.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update game.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGame(game: GameStatusItem) {
    if (!isOwner) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; games: GameStatusItem[] }>(
        `/api/games/${encodeURIComponent(game.id)}`,
        {
          method: 'DELETE',
          token,
        }
      );
      setGames(res.games);
      if (editingId === game.id) setEditingId(null);
      flash(`Removed ${game.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove game.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#ECEEF2] flex flex-col">
      <div className="w-full max-w-[960px] mx-auto px-4 pt-3 pb-12 flex-1 flex flex-col">
        {/* Compact Two-Row Navigation Header matching CELINE */}
        <header className="bg-[#13151B] border border-[#1E222B] rounded-[3px] shadow-[0_10px_30px_rgba(0,0,0,0.45)] overflow-hidden">
          <div className="px-6 h-16 flex items-center justify-between gap-4 border-b border-[#1E222B]">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="text-[22px] font-extrabold tracking-tight text-white uppercase leading-none whitespace-nowrap shrink-0"
            >
              CELINE
            </button>

            <div className="text-xs font-semibold text-emerald-300 text-center truncate">
              {feedback || ''}
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => onNavigate('/dashboard')}
                  className="px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase bg-[#0B0C0F] border border-[#242936] text-white hover:border-[#89B4E8] rounded-[2px] transition-colors whitespace-nowrap"
                >
                  DASHBOARD
                </button>
              ) : (
                <div className="inline-flex border border-[#242936] bg-[#0B0C0F] rounded-[2px] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onNavigate('/login')}
                    className="px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase text-[#D2D7E0] hover:text-white hover:bg-[#161922] transition-colors whitespace-nowrap"
                  >
                    LOGIN
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/register')}
                    className="px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase text-[#D2D7E0] hover:text-white hover:bg-[#161922] border-l border-[#242936] transition-colors whitespace-nowrap"
                  >
                    REGISTER
                  </button>
                </div>
              )}

              {discordUrl && (
                <>
                  <div className="h-5 w-px bg-[#242936]" />
                  <a
                    href={discordUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#D2D7E0] hover:text-white transition-colors whitespace-nowrap"
                  >
                    DISCORD
                  </a>
                </>
              )}
            </div>
          </div>

          <nav aria-label="Primary" className="px-6 h-11 bg-[#181B22] flex items-center gap-6">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/status')}
              className="h-full flex items-center text-xs font-medium text-[#89B4E8] border-b-2 border-[#89B4E8] whitespace-nowrap"
            >
              STATUS
            </button>
            {isAuthenticated && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('/configs')}
                  className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap"
                >
                  CONFIGS
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/dashboard')}
                  className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap"
                >
                  Dashboard
                </button>
              </>
            )}
          </nav>
        </header>

        <main className="mt-5 space-y-4 flex-1">
          {/* Status Legend Card */}
          <section
            aria-label="Game status legend"
            className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden"
          >
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between gap-4">
              <h1 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
                GAME STATUS BOARD
              </h1>
              <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                {games.length} {games.length === 1 ? 'GAME' : 'GAMES'}
              </span>
            </div>

            <div className="px-5 py-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-[#101218]">
              {GAME_STATUS_ORDER.map((key) => (
                <div
                  key={key}
                  className="flex items-center gap-2 text-xs text-[#B6C0D0] bg-[#0B0C0F] border border-[#1A1E27] rounded-[3px] px-3 py-2"
                >
                  <span>{formatGameStatusText(key)}</span>
                </div>
              ))}
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="bg-rose-500/10 border border-rose-500/30 rounded-[3px] px-4 py-2.5 text-xs text-rose-300"
            >
              {error}
            </div>
          )}

          {/* Owner-only Add Game Form */}
          {isOwner && (
            <section
              aria-label="Add game status"
              className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden"
            >
              <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B]">
                <h2 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#89B4E8]">
                  OWNER CONTROLS — ADD GAME
                </h2>
              </div>

              <form onSubmit={handleAddGame} className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="new-game-name"
                    className="block text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    GAME NAME
                  </label>
                  <input
                    id="new-game-name"
                    type="text"
                    required
                    maxLength={80}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Da Hood"
                    className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="new-game-status"
                    className="block text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    STATUS
                  </label>
                  <select
                    id="new-game-status"
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as GameStatusKey)}
                    className="w-full h-9 px-2.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white focus:outline-none focus:border-[#89B4E8]/60"
                  >
                    {GAME_STATUS_ORDER.map((key) => (
                      <option key={key} value={key}>
                        {formatGameStatusText(key)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="new-game-note"
                    className="block text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    NOTE (OPTIONAL)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="new-game-note"
                      type="text"
                      maxLength={160}
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      placeholder="Short note..."
                      className="flex-1 min-w-0 h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                    />
                    <button
                      type="submit"
                      disabled={busy || !newName.trim()}
                      className="h-9 px-3.5 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-extrabold tracking-[0.12em] uppercase rounded-[3px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>ADD GAME</span>
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Games List Card */}
          <section
            aria-label="Supported games list"
            className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden"
          >
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B]">
              <h2 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
                SUPPORTED GAMES
              </h2>
            </div>

            {loading ? (
              <div className="px-5 py-8 text-center text-xs text-[#6E7685] font-mono">
                Loading game status...
              </div>
            ) : games.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#6E7685]">
                No games listed yet.
              </div>
            ) : (
              <div className="divide-y divide-[#1E222B]">
                {games.map((game) => {
                  const isEditing = isOwner && editingId === game.id;
                  const meta = GAME_STATUS_META[game.status];
                  const updatedMs = game.updated < 10_000_000_000 ? game.updated * 1000 : game.updated;

                  if (isEditing) {
                    return (
                      <form
                        key={game.id}
                        onSubmit={(e) => handleSaveEdit(e, game.id)}
                        className="px-5 py-4 bg-[#0E1015] grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                      >
                        <div className="sm:col-span-3">
                          <input
                            type="text"
                            required
                            maxLength={80}
                            aria-label={`Edit name for ${game.name}`}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white focus:outline-none focus:border-[#89B4E8]/60"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <select
                            aria-label={`Edit status for ${game.name}`}
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as GameStatusKey)}
                            className="w-full h-9 px-2.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white focus:outline-none focus:border-[#89B4E8]/60"
                          >
                            {GAME_STATUS_ORDER.map((key) => (
                              <option key={key} value={key}>
                                {formatGameStatusText(key)}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="text"
                            maxLength={160}
                            aria-label={`Edit note for ${game.name}`}
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="Optional note..."
                            className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                          />
                        </div>
                        <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                          <button
                            type="submit"
                            disabled={busy || !editName.trim()}
                            aria-label={`Save ${game.name}`}
                            className="h-8 px-2.5 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-bold uppercase rounded-[3px] inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>SAVE</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label={`Cancel editing ${game.name}`}
                            className="h-8 px-2 bg-[#07080A] border border-[#1B1F28] text-[#9AA2B1] hover:text-white rounded-[3px] inline-flex items-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div
                      key={game.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[15px] font-semibold text-white truncate">{game.name}</div>
                        {game.note && (
                          <div className="text-xs text-[#9AA2B1] break-words">{game.note}</div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <span
                          className={`inline-flex items-center px-3 py-1 rounded-[3px] border text-xs font-medium ${statusBadgeStyle(
                            game.status
                          )}`}
                        >
                          {meta.emoji} {meta.label}
                        </span>

                        <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                          {formatDateTime(new Date(updatedMs).toISOString())}
                        </span>

                        {isOwner && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => startEditing(game)}
                              aria-label={`Edit ${game.name}`}
                              className="h-7 px-2.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.08em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>EDIT</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteGame(game)}
                              aria-label={`Delete ${game.name}`}
                              className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold uppercase text-rose-300 rounded-[3px] inline-flex items-center"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>

        <footer className="mt-12 text-center text-[11px] text-[#6E7685]">CELINE &copy; 2026</footer>
      </div>
    </div>
  );
}
