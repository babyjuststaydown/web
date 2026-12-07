import React, { useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, formatShortDate, safeExternalUrl } from '../lib/api';
import type { AccountRole, PostCategory, PublicStatusResponse } from '../types';

interface PublicHomeProps {
  onNavigate: (route: '/' | '/status' | '/configs' | '/login' | '/register' | '/dashboard') => void;
  isAuthenticated: boolean;
  userRole: AccountRole | null;
  token: string | null;
  publicStatus: PublicStatusResponse | null;
  onRefreshPublicStatus: () => Promise<void>;
}

export function PublicHome({
  onNavigate,
  isAuthenticated,
  userRole,
  token,
  publicStatus,
  onRefreshPublicStatus,
}: PublicHomeProps) {
  const [expandedRow, setExpandedRow] = useState<'news' | 'updates' | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  const isOwner = Boolean(isAuthenticated && userRole === 'OWNER' && token);
  const discordUrl = safeExternalUrl(publicStatus?.settings.discordUrl);
  const allPosts = publicStatus?.posts ?? [];
  const newsPosts = allPosts.filter((p) => p.category === 'NEWS');
  const updatePosts = allPosts.filter((p) => p.category === 'UPDATES');

  async function handlePublish(e: React.FormEvent, category: PostCategory) {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setPostError(null);
    try {
      await apiFetch('/api/owner/posts', {
        method: 'POST',
        token,
        body: { category, title: newTitle.trim(), body: newBody.trim() },
      });
      setNewTitle('');
      setNewBody('');
      await onRefreshPublicStatus();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Unable to publish post.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(postId: string) {
    if (!token) return;
    setBusy(true);
    setPostError(null);
    try {
      await apiFetch(`/api/owner/posts/${postId}`, {
        method: 'DELETE',
        token,
      });
      await onRefreshPublicStatus();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Unable to delete post.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#ECEEF2] flex flex-col">
      <div className="w-full max-w-[960px] mx-auto px-4 pt-3 pb-12 flex-1 flex flex-col">
        {/* Compact Two-Row Navigation Header matching PRADA.WTF */}
        <header className="bg-[#13151B] border border-[#1E222B] rounded-[3px] shadow-[0_10px_30px_rgba(0,0,0,0.45)] overflow-hidden">
          <div className="px-6 h-16 flex items-center justify-between gap-4 border-b border-[#1E222B]">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="text-[22px] font-extrabold tracking-tight text-white uppercase leading-none whitespace-nowrap shrink-0"
            >
              CELINE
            </button>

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
              className="h-full flex items-center text-xs font-medium text-[#89B4E8] border-b-2 border-[#89B4E8] whitespace-nowrap"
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

        {/* Category Panels matching PRADA.WTF index layout */}
        <main className="mt-5 space-y-4 flex-1">
          <section className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden">
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B]">
              <h2 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">
                UPDATES &amp; NEWS
              </h2>
            </div>

            <div className="divide-y divide-[#1E222B]">
              {/* News Row */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setPostError(null);
                    setExpandedRow((prev) => (prev === 'news' ? null : 'news'));
                  }}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
                >
                  <div>
                    <div className="text-[15px] font-semibold text-white">News</div>
                    <div className="text-xs text-[#6E7685] mt-0.5">Site news and announcements.</div>
                  </div>
                  <div className="flex items-center gap-5 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-bold text-white tabular-nums">{newsPosts.length}</div>
                      <div className="text-[9px] tracking-[0.1em] uppercase text-[#6E7685]">POSTS</div>
                    </div>
                    <div className="h-7 w-px bg-[#1E222B]" />
                    <div className="flex items-center gap-3 text-[10px] tracking-[0.1em] uppercase text-[#6E7685]">
                      <span>{newsPosts[0] ? formatShortDate(newsPosts[0].createdAt) : 'NO ACTIVITY'}</span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 transition-transform ${expandedRow === 'news' ? 'rotate-90 text-[#89B4E8]' : ''}`}
                      />
                    </div>
                  </div>
                </button>

                {expandedRow === 'news' && (
                  <div className="px-5 py-4 space-y-3 border-t border-[#1A1E27] bg-[#0E1015]">
                    {postError && (
                      <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2">
                        {postError}
                      </p>
                    )}

                    {isOwner && (
                      <form onSubmit={(e) => handlePublish(e, 'NEWS')} className="bg-[#13151B] border border-[#1E222B] rounded-[3px] p-3.5 space-y-2.5">
                        <div className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#89B4E8]">
                          POST TO NEWS
                        </div>
                        <input
                          type="text"
                          required
                          minLength={2}
                          maxLength={120}
                          aria-label="News title"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          placeholder="Post title"
                          className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[2px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                        />
                        <textarea
                          required
                          minLength={2}
                          maxLength={4000}
                          rows={2}
                          aria-label="News content"
                          value={newBody}
                          onChange={(e) => setNewBody(e.target.value)}
                          placeholder="Write announcement..."
                          className="w-full p-2.5 bg-[#08090C] border border-[#1A1E27] rounded-[2px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={busy}
                            className="h-8 px-4 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/60 text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[2px] disabled:opacity-40"
                          >
                            {busy ? 'POSTING...' : 'PUBLISH NEWS'}
                          </button>
                        </div>
                      </form>
                    )}

                    {newsPosts.length === 0 ? (
                      <p className="text-xs text-[#6E7685]">No posts yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {newsPosts.map((post) => (
                          <article key={post.id} className="bg-[#13151B] border border-[#1E222B] rounded-[3px] p-3.5">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <h3 className="text-xs font-bold text-white">{post.title}</h3>
                                <p className="text-[10px] font-mono text-[#6E7685] mt-0.5 tabular-nums">
                                  {post.authorUsername} · {formatDateTime(post.createdAt)}
                                </p>
                              </div>
                              {isOwner && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDelete(post.id)}
                                  aria-label={`Delete ${post.title}`}
                                  className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[9px] font-bold tracking-[0.1em] uppercase text-rose-300 rounded-[2px] inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>DELETE</span>
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-[#9AA2B1] mt-2 whitespace-pre-wrap break-words">{post.body}</p>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Updates Row */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setPostError(null);
                    setExpandedRow((prev) => (prev === 'updates' ? null : 'updates'));
                  }}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
                >
                  <div>
                    <div className="text-[15px] font-semibold text-white">Updates</div>
                    <div className="text-xs text-[#6E7685] mt-0.5">Changelogs and version notes.</div>
                  </div>
                  <div className="flex items-center gap-5 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-bold text-white tabular-nums">{updatePosts.length}</div>
                      <div className="text-[9px] tracking-[0.1em] uppercase text-[#6E7685]">POSTS</div>
                    </div>
                    <div className="h-7 w-px bg-[#1E222B]" />
                    <div className="flex items-center gap-3 text-[10px] tracking-[0.1em] uppercase text-[#6E7685]">
                      <span>{updatePosts[0] ? formatShortDate(updatePosts[0].createdAt) : 'NO ACTIVITY'}</span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 transition-transform ${expandedRow === 'updates' ? 'rotate-90 text-[#89B4E8]' : ''}`}
                      />
                    </div>
                  </div>
                </button>

                {expandedRow === 'updates' && (
                  <div className="px-5 py-4 space-y-3 border-t border-[#1A1E27] bg-[#0E1015]">
                    {postError && (
                      <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2">
                        {postError}
                      </p>
                    )}

                    {isOwner && (
                      <form onSubmit={(e) => handlePublish(e, 'UPDATES')} className="bg-[#13151B] border border-[#1E222B] rounded-[3px] p-3.5 space-y-2.5">
                        <div className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#89B4E8]">
                          POST TO UPDATES
                        </div>
                        <input
                          type="text"
                          required
                          minLength={2}
                          maxLength={120}
                          aria-label="Update title"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          placeholder="Changelog title"
                          className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[2px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                        />
                        <textarea
                          required
                          minLength={2}
                          maxLength={4000}
                          rows={2}
                          aria-label="Update content"
                          value={newBody}
                          onChange={(e) => setNewBody(e.target.value)}
                          placeholder="Write changelog notes..."
                          className="w-full p-2.5 bg-[#08090C] border border-[#1A1E27] rounded-[2px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={busy}
                            className="h-8 px-4 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/60 text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[2px] disabled:opacity-40"
                          >
                            {busy ? 'POSTING...' : 'PUBLISH UPDATE'}
                          </button>
                        </div>
                      </form>
                    )}

                    {updatePosts.length === 0 ? (
                      <p className="text-xs text-[#6E7685]">No updates posted yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {updatePosts.map((post) => (
                          <article key={post.id} className="bg-[#13151B] border border-[#1E222B] rounded-[3px] p-3.5">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <h3 className="text-xs font-bold text-white">{post.title}</h3>
                                <p className="text-[10px] font-mono text-[#6E7685] mt-0.5 tabular-nums">
                                  {post.authorUsername} · {formatDateTime(post.createdAt)}
                                </p>
                              </div>
                              {isOwner && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDelete(post.id)}
                                  aria-label={`Delete ${post.title}`}
                                  className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[9px] font-bold tracking-[0.1em] uppercase text-rose-300 rounded-[2px] inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>DELETE</span>
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-[#9AA2B1] mt-2 whitespace-pre-wrap break-words">{post.body}</p>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="bg-[#13151B] border border-[#1E222B] rounded-[3px] overflow-hidden">
            <div className="px-5 py-2.5 bg-[#181B22] border-b border-[#1E222B]">
              <h2 className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA]">ACCESS</h2>
            </div>

            <div className="divide-y divide-[#1E222B]">
              <button
                type="button"
                onClick={() => onNavigate(isAuthenticated ? '/dashboard' : '/register')}
                className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
              >
                <div>
                  <div className="text-[15px] font-semibold text-white">License Activation</div>
                  <div className="text-xs text-[#6E7685] mt-0.5">
                    Register a new account with an unused license key
                  </div>
                </div>
                <div className="flex items-center gap-5 shrink-0">
                  <div className="text-right">
                    <div className="text-sm font-bold text-white tabular-nums">
                      {publicStatus?.settings.registrationEnabled !== false ? 'OPEN' : 'PAUSED'}
                    </div>
                    <div className="text-[9px] tracking-[0.1em] uppercase text-[#6E7685]">STATUS</div>
                  </div>
                  <div className="h-7 w-px bg-[#1E222B]" />
                  <div className="flex items-center gap-3 text-[10px] tracking-[0.1em] uppercase text-[#89B4E8]">
                    <span>{isAuthenticated ? 'DASHBOARD' : 'REGISTER'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate(isAuthenticated ? '/dashboard' : '/login')}
                className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
              >
                <div>
                  <div className="text-[15px] font-semibold text-white">Member Portal</div>
                  <div className="text-xs text-[#6E7685] mt-0.5">
                    Sign in to access your license credentials and HWID status.
                  </div>
                </div>
                <div className="flex items-center gap-5 shrink-0">
                  <div className="flex items-center gap-3 text-[10px] tracking-[0.1em] uppercase text-[#89B4E8]">
                    <span>{isAuthenticated ? 'OPEN PORTAL' : 'SIGN IN'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </div>
                </div>
              </button>
            </div>
          </section>
        </main>

        <footer className="mt-12 text-center text-[11px] text-[#6E7685]">CELINE &copy; 2026</footer>
      </div>
    </div>
  );
}
