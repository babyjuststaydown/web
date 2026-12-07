import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Download, Eye, Pencil, Search, Trash2, Upload, X } from 'lucide-react';
import { apiFetch, formatDateTime, safeExternalUrl } from '../lib/api';
import type {
  GalleryEntryDetail,
  GalleryEntryItem,
  PublicStatusResponse,
  SavedConfigMeta,
} from '../types';

interface SharedGalleryPageProps {
  onNavigate: (route: '/' | '/status' | '/configs' | '/login' | '/register' | '/dashboard') => void;
  isAuthenticated: boolean;
  isOwner: boolean;
  token: string | null;
  publicStatus: PublicStatusResponse | null;
}

export function SharedGalleryPage({
  onNavigate,
  isAuthenticated,
  isOwner,
  token,
  publicStatus,
}: SharedGalleryPageProps) {
  const [entries, setEntries] = useState<GalleryEntryItem[]>([]);
  const [savedConfigs, setSavedConfigs] = useState<SavedConfigMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedConfigName, setSelectedConfigName] = useState('');
  const [publishDescription, setPublishDescription] = useState('');

  const [previewEntry, setPreviewEntry] = useState<GalleryEntryDetail | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDescription, setEditDescription] = useState('');

  const discordUrl = safeExternalUrl(publicStatus?.settings.discordUrl);

  function flash(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 3000);
  }

  const loadGallery = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [galleryRes, configsRes] = await Promise.all([
        apiFetch<{ entries: GalleryEntryItem[] }>('/api/gallery', { token }),
        apiFetch<{ configs: SavedConfigMeta[] }>('/api/configs', { token }),
      ]);
      setEntries(galleryRes.entries);
      setSavedConfigs(configsRes.configs);
      setSelectedConfigName((prev) => {
        if (prev && configsRes.configs.some((c) => c.name === prev)) return prev;
        return configsRes.configs[0]?.name ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shared configs gallery.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadGallery();
  }, [loadGallery]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.author.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q)
    );
  }, [entries, searchQuery]);

  const myPublishedCount = useMemo(
    () => entries.filter((entry) => entry.mine).length,
    [entries]
  );

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConfigName) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ entry: GalleryEntryItem }>('/api/gallery', {
        method: 'POST',
        token,
        body: {
          configName: selectedConfigName,
          description: publishDescription.trim(),
        },
      });
      setEntries((prev) => [res.entry, ...prev]);
      setPublishDescription('');
      flash(`Published "${res.entry.name}" to the shared gallery.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish config.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenPreview(entry: GalleryEntryItem) {
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ entry: GalleryEntryDetail }>(
        `/api/gallery/${encodeURIComponent(entry.id)}`,
        { token }
      );
      setPreviewEntry(res.entry);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load config preview.');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleImport(entryId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ version: number; source: string; uses: number; name: string }>(
        `/api/gallery/${encodeURIComponent(entryId)}/import`,
        {
          method: 'POST',
          token,
        }
      );
      setEntries((prev) =>
        prev.map((item) => (item.id === entryId ? { ...item, uses: res.uses } : item))
      );
      setPreviewEntry((prev) =>
        prev && prev.id === entryId ? { ...prev, uses: res.uses } : prev
      );
      flash(`Imported "${res.name}" as v${res.version}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import config.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent, entryId: string) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ entry: GalleryEntryItem }>(
        `/api/gallery/${encodeURIComponent(entryId)}`,
        {
          method: 'PATCH',
          token,
          body: { description: editDescription.trim() },
        }
      );
      setEntries((prev) => prev.map((item) => (item.id === entryId ? res.entry : item)));
      setPreviewEntry((prev) =>
        prev && prev.id === entryId ? { ...prev, description: res.entry.description } : prev
      );
      setEditingId(null);
      flash(`Updated description for "${res.entry.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update description.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(entry: GalleryEntryItem) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/gallery/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
        token,
      });
      setEntries((prev) => prev.filter((item) => item.id !== entry.id));
      if (previewEntry?.id === entry.id) {
        setPreviewEntry(null);
      }
      flash(`Removed "${entry.name}" from gallery.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove gallery entry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#ECEEF2] flex flex-col">
      <div className="w-full max-w-[960px] mx-auto px-4 pt-3 pb-12 flex-1 flex flex-col">
        {/* Header matching CELINE shell */}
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
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() => onNavigate('/dashboard')}
                  className="px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase bg-[#0B0C0F] border border-[#242936] text-white hover:border-[#89B4E8] rounded-[2px] transition-colors whitespace-nowrap"
                >
                  DASHBOARD
                </button>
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
              className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap"
            >
              STATUS
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/configs')}
              className="h-full flex items-center text-xs font-medium text-[#89B4E8] border-b-2 border-[#89B4E8] whitespace-nowrap"
            >
              CONFIGS
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => onNavigate('/dashboard')}
                className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white border-b-2 border-transparent transition-colors whitespace-nowrap"
              >
                Dashboard
              </button>
            )}
          </nav>
        </header>

        <main className="mt-5 space-y-4 flex-1">
          {error && (
            <div
              role="alert"
              className="bg-rose-500/10 border border-rose-500/30 rounded-[3px] px-4 py-2.5 text-xs text-rose-300"
            >
              {error}
            </div>
          )}

          {/* Publish From Own Saved Configs */}
          <section
            aria-label="Publish saved config"
            className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden"
          >
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between gap-4">
              <h1 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
                PUBLISH TO SHARED GALLERY
              </h1>
              <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                {myPublishedCount}/10 PUBLISHED
              </span>
            </div>

            {savedConfigs.length === 0 ? (
              <div className="p-5 text-xs text-[#9AA2B1]">
                Save a preset inside <span className="font-mono text-[#DCE1EA]">Dashboard → Script Config → CONFIGS</span> to publish it to the community gallery.
              </div>
            ) : (
              <form onSubmit={handlePublish} className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="gallery-saved-select"
                    className="block text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    YOUR SAVED CONFIG
                  </label>
                  <select
                    id="gallery-saved-select"
                    value={selectedConfigName}
                    onChange={(e) => setSelectedConfigName(e.target.value)}
                    className="w-full h-9 px-2.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs font-mono text-white focus:outline-none focus:border-[#89B4E8]/60"
                  >
                    {savedConfigs.map((cfg) => (
                      <option key={cfg.name} value={cfg.name}>
                        {cfg.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-6">
                  <label
                    htmlFor="gallery-publish-desc"
                    className="block text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    DESCRIPTION (MAX 120)
                  </label>
                  <input
                    id="gallery-publish-desc"
                    type="text"
                    maxLength={120}
                    value={publishDescription}
                    onChange={(e) => setPublishDescription(e.target.value)}
                    placeholder="Legit Da Hood settings, smooth prediction..."
                    className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busy || !selectedConfigName || myPublishedCount >= 10}
                    className="w-full h-9 px-3.5 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-extrabold tracking-[0.12em] uppercase rounded-[3px] inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>PUBLISH</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Browse & Search Gallery */}
          <section
            aria-label="Shared config gallery"
            className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden"
          >
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
                  COMMUNITY CONFIGS
                </h2>
                <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                  {filteredEntries.length} {filteredEntries.length === 1 ? 'CONFIG' : 'CONFIGS'}
                </span>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-[#6E7685] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  aria-label="Search shared configs"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name or author..."
                  className="w-full h-8 pl-8 pr-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                />
              </div>
            </div>

            {loading ? (
              <div className="px-5 py-10 text-center text-xs text-[#6E7685] font-mono">
                Loading shared configs...
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-[#6E7685]">
                No shared configs found.
              </div>
            ) : (
              <div className="divide-y divide-[#1E222B]">
                {filteredEntries.map((entry) => {
                  const isEditing = editingId === entry.id;
                  const updatedMs = entry.updated < 10_000_000_000 ? entry.updated * 1000 : entry.updated;
                  const canDelete = entry.mine || isOwner;

                  return (
                    <div key={entry.id} className="px-5 py-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleOpenPreview(entry)}
                              className="text-[15px] font-semibold text-white hover:text-[#89B4E8] transition-colors truncate"
                            >
                              {entry.name}
                            </button>
                            <span className="text-[10px] font-mono px-2 py-0.5 bg-[#08090C] border border-[#1E222B] rounded-[2px] text-[#89B4E8]">
                              @{entry.author}
                            </span>
                            {entry.mine && (
                              <span className="text-[9px] font-mono uppercase tracking-[0.08em] text-emerald-300">
                                YOURS
                              </span>
                            )}
                          </div>

                          {!isEditing && entry.description && (
                            <p className="text-xs text-[#9AA2B1] break-words">{entry.description}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                            {entry.uses} {entry.uses === 1 ? 'use' : 'uses'} · {formatDateTime(new Date(updatedMs).toISOString())}
                          </span>

                          <button
                            type="button"
                            disabled={busy || previewLoading}
                            onClick={() => handleOpenPreview(entry)}
                            className="h-7 px-2.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.08em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1"
                          >
                            <Eye className="w-3 h-3" />
                            <span>PREVIEW</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleImport(entry.id)}
                            className="h-7 px-2.5 bg-[#171C25] border border-[#89B4E8]/45 hover:border-[#89B4E8] text-[10px] font-bold tracking-[0.08em] uppercase text-[#A5CEFF] rounded-[3px] inline-flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            <span>IMPORT</span>
                          </button>

                          {entry.mine && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Edit description for ${entry.name}`}
                              onClick={() => {
                                setEditingId(entry.id);
                                setEditDescription(entry.description);
                              }}
                              className="h-7 px-2.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Delete ${entry.name}`}
                              onClick={() => handleDelete(entry)}
                              className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold uppercase text-rose-300 rounded-[3px] inline-flex items-center"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditing && (
                        <form onSubmit={(e) => handleSaveEdit(e, entry.id)} className="flex items-center gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={120}
                            aria-label={`Description for ${entry.name}`}
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            placeholder="Update short description..."
                            className="flex-1 min-w-0 h-8 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] text-xs text-white focus:outline-none focus:border-[#89B4E8]/60"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="h-8 px-3 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-bold uppercase rounded-[3px] inline-flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" />
                            <span>SAVE</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="h-8 px-2 bg-[#07080A] border border-[#1B1F28] text-[#9AA2B1] hover:text-white rounded-[3px] inline-flex items-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Preview Drawer / Modal Card */}
          {previewEntry && (
            <section
              aria-label={`Preview ${previewEntry.name}`}
              className="bg-[#13151B] border border-[#89B4E8]/40 rounded-[3px] overflow-hidden"
            >
              <div className="px-5 py-3 bg-[#181B22] border-b border-[#1E222B] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold uppercase tracking-[0.08em] text-white truncate">
                    PREVIEW: {previewEntry.name}
                  </div>
                  <div className="text-[10px] font-mono text-[#6E7685] mt-0.5">
                    @{previewEntry.author} · {previewEntry.uses} {previewEntry.uses === 1 ? 'use' : 'uses'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleImport(previewEntry.id)}
                    className="h-8 px-3.5 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-extrabold tracking-[0.12em] uppercase rounded-[3px] inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>IMPORT CONFIG</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Close preview"
                    onClick={() => setPreviewEntry(null)}
                    className="h-8 px-2.5 bg-[#07080A] border border-[#1B1F28] text-[#9AA2B1] hover:text-white rounded-[3px] inline-flex items-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <pre className="max-h-96 overflow-auto p-4 bg-[#08090C] font-mono text-[11px] leading-relaxed text-[#DCE1EA] whitespace-pre">
                {previewEntry.source}
              </pre>
            </section>
          )}
        </main>

        <footer className="mt-12 text-center text-[11px] text-[#6E7685]">CELINE &copy; 2026</footer>
      </div>
    </div>
  );
}
