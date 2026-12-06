import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Download, Eye, EyeOff, FolderOpen, RotateCcw, Save, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, maskSecret } from '../lib/api';
import {
  buildInGameSyncLua,
  buildStarterScript,
  INFINITE_RANGE_PATCH_LUA,
} from '../lib/luaSyncSnippets';
import type {
  SavedConfigMeta,
  ScriptApplyResponse,
  ScriptConfigResponse,
  ScriptStatusResponse,
} from '../types';
import { LuaCodeEditor } from './LuaCodeEditor';

interface ScriptConfigPanelProps {
  token: string;
  licenseKey?: string | null;
  onFeedback: (msg: string) => void;
}

export function ScriptConfigPanel({ token, licenseKey, onFeedback }: ScriptConfigPanelProps) {
  const [source, setSource] = useState('');
  const [savedSource, setSavedSource] = useState('');
  const [version, setVersion] = useState<number>(1);
  const [syncToken, setSyncToken] = useState<string>('');
  const [lastPoll, setLastPoll] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [configsOpen, setConfigsOpen] = useState(false);
  const [savedConfigs, setSavedConfigs] = useState<SavedConfigMeta[]>([]);
  const [configNameInput, setConfigNameInput] = useState('');
  const [configsBusy, setConfigsBusy] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorLine, setErrorLine] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [revealSyncUrl, setRevealSyncUrl] = useState(false);
  const [snippetTab, setSnippetTab] = useState<'loader' | 'sync' | 'range'>('loader');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cfg, cfgList] = await Promise.all([
        apiFetch<ScriptConfigResponse>('/api/config', { token }),
        apiFetch<{ configs: SavedConfigMeta[] }>('/api/configs', { token }),
      ]);
      setSource(cfg.source);
      setSavedSource(cfg.source);
      setVersion(cfg.version);
      setSyncToken(cfg.syncToken);
      setLastPoll(cfg.lastPoll);
      setSavedConfigs(cfgList.configs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load script configuration.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // Poll /api/status every 3s without altering game lastPoll timestamp
  useEffect(() => {
    let active = true;
    const pollStatus = async () => {
      try {
        const st = await apiFetch<ScriptStatusResponse>('/api/status', { token });
        if (!active) return;
        setVersion(st.version);
        setLastPoll(st.lastPoll);
        setNowMs(Date.now());
      } catch {
        // ignore transient poll failures
      }
    };

    const statusTimer = window.setInterval(pollStatus, 3000);
    const clockTimer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      active = false;
      window.clearInterval(statusTimer);
      window.clearInterval(clockTimer);
    };
  }, [token]);

  const isGameLive = Boolean(lastPoll && nowMs - lastPoll < 10_000);
  const isDirty = source !== savedSource;
  const lineCount = useMemo(() => source.split('\n').length, [source]);

  const fullPollUrl = useMemo(() => {
    if (!syncToken) return '';
    return `${appOrigin}/api/poll?since=${version}&token=${syncToken}`;
  }, [appOrigin, syncToken, version]);

  const maskedPollUrl = useMemo(() => {
    if (!syncToken) return '';
    return `${appOrigin}/api/poll?since=${version}&token=${maskSecret(syncToken, 4)}`;
  }, [appOrigin, syncToken, version]);

  const starterScript = useMemo(
    () => buildStarterScript(source || savedSource, licenseKey, appOrigin, syncToken),
    [appOrigin, licenseKey, savedSource, source, syncToken]
  );

  const inGameSyncLua = useMemo(
    () => buildInGameSyncLua(appOrigin, syncToken),
    [appOrigin, syncToken]
  );

  async function refreshConfigsList() {
    const res = await apiFetch<{ configs: SavedConfigMeta[] }>('/api/configs', { token });
    setSavedConfigs(res.configs);
  }

  async function handleApply() {
    setApplying(true);
    setErrorMsg(null);
    setErrorLine(null);
    setStatusNote(null);

    try {
      const res = await apiFetch<ScriptApplyResponse>('/api/apply', {
        method: 'POST',
        token,
        body: { source },
      });
      setSource(res.source);
      setSavedSource(res.source);
      setVersion(res.version);
      const msg = `applied v ${res.version}`;
      setStatusNote(msg);
      onFeedback(msg);
    } catch (err) {
      const apiErr = err as Error & { data?: { error?: string; line?: number | null } };
      const msg = apiErr?.data?.error || apiErr.message || 'Lua validation failed.';
      setErrorMsg(msg);
      if (typeof apiErr?.data?.line === 'number') {
        setErrorLine(apiErr.data.line);
      }
    } finally {
      setApplying(false);
    }
  }

  async function handleConfirmReset() {
    setResetting(true);
    setErrorMsg(null);
    setErrorLine(null);
    try {
      const res = await apiFetch<ScriptApplyResponse>('/api/reset', {
        method: 'POST',
        token,
      });
      setSource(res.source);
      setSavedSource(res.source);
      setVersion(res.version);
      setConfirmResetOpen(false);
      const msg = `reset to default v ${res.version}`;
      setStatusNote(msg);
      onFeedback(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset configuration.');
    } finally {
      setResetting(false);
    }
  }

  async function handleSaveNamedConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!configNameInput.trim()) return;
    setConfigsBusy(true);
    setErrorMsg(null);
    setErrorLine(null);
    try {
      await apiFetch('/api/configs', {
        method: 'POST',
        token,
        body: { name: configNameInput.trim(), source },
      });
      const savedName = configNameInput.trim();
      setConfigNameInput('');
      await refreshConfigsList();
      onFeedback(`Saved "${savedName}".`);
      setStatusNote(`saved "${savedName}"`);
    } catch (err) {
      const apiErr = err as Error & { data?: { error?: string; line?: number | null } };
      setErrorMsg(apiErr?.data?.error || apiErr.message || 'Failed to save config.');
      if (typeof apiErr?.data?.line === 'number') {
        setErrorLine(apiErr.data.line);
      }
    } finally {
      setConfigsBusy(false);
    }
  }

  async function handleLoadNamedConfig(name: string) {
    setConfigsBusy(true);
    setErrorMsg(null);
    setErrorLine(null);
    try {
      const res = await apiFetch<ScriptApplyResponse>('/api/configs/load', {
        method: 'POST',
        token,
        body: { name },
      });
      setSource(res.source);
      setSavedSource(res.source);
      setVersion(res.version);
      setConfigsOpen(false);
      const msg = `loaded "${name}" (v ${res.version})`;
      setStatusNote(msg);
      onFeedback(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load config.');
    } finally {
      setConfigsBusy(false);
    }
  }

  async function handleDeleteNamedConfig(name: string) {
    setConfigsBusy(true);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/configs/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        token,
      });
      await refreshConfigsList();
      onFeedback(`Deleted "${name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete config.');
    } finally {
      setConfigsBusy(false);
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onFeedback(`Copied ${label}.`);
    } catch {
      setErrorMsg('Clipboard copy unavailable.');
    }
  }

  function handleDownloadText(filename: string, content: string) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onFeedback(`Downloaded ${filename}.`);
  }

  const activeSnippetText =
    snippetTab === 'loader'
      ? starterScript
      : snippetTab === 'sync'
        ? inGameSyncLua
        : INFINITE_RANGE_PATCH_LUA;

  const activeSnippetFilename =
    snippetTab === 'loader'
      ? 'celine_loader.lua'
      : snippetTab === 'sync'
        ? 'celine_live_sync.lua'
        : 'celine_infinite_range_patch.lua';

  return (
    <div className="space-y-5">
      {/* Main Config Editor Card matching PRADA.WTF dark geometry */}
      <section
        aria-label="CELINE Script Config"
        className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-5 sm:p-6"
      >
        {/* Top Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#1A1E27]">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white">
                CELINE SCRIPT
              </h2>
              <span className="px-2 py-0.5 bg-[#171C25] border border-[#89B4E8]/35 rounded-[3px] text-[10px] font-mono font-bold tracking-[0.12em] uppercase text-[#89B4E8]">
                SCRIPT
              </span>
              {isDirty && (
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-amber-300">
                  UNAPPLIED EDITS
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono">
              <span
                className={`inline-flex items-center gap-1.5 tracking-[0.08em] uppercase ${
                  isGameLive ? 'text-emerald-300' : 'text-[#9AA2B1]'
                }`}
              >
                <span
                  aria-label={isGameLive ? 'In-game sync connected' : 'Waiting for game poll'}
                  className={`w-2 h-2 rounded-full ${
                    isGameLive ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]' : 'bg-[#5A6374]'
                  }`}
                />
                <span>CONFIG LOADED: LAST SESSION</span>
              </span>

              <span className="text-[#89B4E8] font-semibold tabular-nums">v{version}</span>

              {statusNote && (
                <span role="status" className="text-emerald-300">
                  {statusNote}
                </span>
              )}
            </div>
          </div>

          {/* Three Action Buttons Top-Right */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              disabled={loading || resetting}
              onClick={() => setConfirmResetOpen((prev) => !prev)}
              className="h-9 px-3.5 bg-[#07080A] border border-rose-500/45 hover:border-rose-400 text-[10px] font-bold tracking-[0.14em] uppercase text-rose-300 rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>RESET</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => setConfigsOpen((prev) => !prev)}
              className={`h-9 px-3.5 border text-[10px] font-bold tracking-[0.14em] uppercase rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 transition-colors ${
                configsOpen
                  ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                  : 'bg-[#07080A] border-[#1B1F28] hover:border-[#2E3646] text-[#DCE1EA]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>CONFIGS</span>
            </button>

            <button
              type="button"
              disabled={loading || applying}
              onClick={handleApply}
              className="h-9 px-4 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-extrabold tracking-[0.14em] uppercase rounded-[3px] disabled:opacity-50 transition-colors"
            >
              {applying ? 'APPLYING...' : 'APPLY'}
            </button>
          </div>
        </div>

        {/* Inline Reset Confirmation Bar */}
        {confirmResetOpen && (
          <div
            role="alertdialog"
            aria-label="Confirm configuration reset"
            className="mt-4 bg-rose-500/10 border border-rose-500/30 rounded-[3px] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <span className="text-xs text-rose-200">
              Restore <span className="font-mono font-semibold">shared.Celine</span> back to the default template and push to the game?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="h-8 px-3 bg-[#07080A] border border-[#1B1F28] text-[10px] font-bold tracking-[0.12em] uppercase text-[#9AA2B1] hover:text-white rounded-[3px]"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleConfirmReset}
                className="h-8 px-3.5 bg-rose-500/20 border border-rose-400/60 hover:bg-rose-500/30 text-[10px] font-bold tracking-[0.12em] uppercase text-rose-200 rounded-[3px]"
              >
                {resetting ? 'RESETTING...' : 'CONFIRM RESET'}
              </button>
            </div>
          </div>
        )}

        {/* Saved Configs Drawer */}
        {configsOpen && (
          <div
            role="region"
            aria-label="Saved Configurations"
            className="mt-4 bg-[#08090C] border border-[#1E222B] rounded-[3px] p-4 space-y-3"
          >
            <form onSubmit={handleSaveNamedConfig} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                required
                maxLength={48}
                aria-label="Config preset name"
                value={configNameInput}
                onChange={(e) => setConfigNameInput(e.target.value)}
                placeholder="Save current editor as preset name (e.g. legit-hv)..."
                className="flex-1 min-w-0 h-9 px-3 bg-[#0D0F13] border border-[#1A1E27] rounded-[3px] text-xs text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60"
              />
              <button
                type="submit"
                disabled={configsBusy || !configNameInput.trim()}
                className="h-9 px-4 bg-[#07080A] border border-[#89B4E8]/40 hover:border-[#89B4E8] text-[10px] font-bold tracking-[0.12em] uppercase text-[#89B4E8] rounded-[3px] inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Save className="w-3.5 h-3.5" />
                <span>SAVE PRESET</span>
              </button>
            </form>

            <div className="border-t border-[#151820] pt-3">
              {savedConfigs.length === 0 ? (
                <p className="text-xs text-[#6E7685] py-2">No saved presets yet.</p>
              ) : (
                <div className="divide-y divide-[#151820] max-h-48 overflow-y-auto">
                  {savedConfigs.map((cfg) => (
                    <div key={cfg.name} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-white truncate">{cfg.name}</div>
                        <div className="text-[10px] font-mono text-[#6E7685] tabular-nums">
                          {formatDateTime(cfg.updatedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={configsBusy}
                          onClick={() => handleLoadNamedConfig(cfg.name)}
                          className="h-7 px-3 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.1em] uppercase text-[#DCE1EA] rounded-[3px]"
                        >
                          LOAD
                        </button>
                        <button
                          type="button"
                          disabled={configsBusy}
                          aria-label={`Delete config ${cfg.name}`}
                          onClick={() => handleDeleteNamedConfig(cfg.name)}
                          className="h-7 px-2.5 bg-[#07080A] border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold uppercase text-rose-300 rounded-[3px] inline-flex items-center"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Inline Lua Syntax / Request Error */}
        {errorMsg && (
          <div
            role="alert"
            className="mt-4 bg-rose-500/10 border border-rose-500/30 rounded-[3px] px-4 py-2.5 text-xs text-rose-300 font-mono"
          >
            {errorMsg}
          </div>
        )}

        {/* Lua Code Editor */}
        <div className="mt-4">
          {loading ? (
            <div className="h-[480px] bg-[#08090C] border border-[#1A1E27] rounded-[3px] flex items-center justify-center text-xs text-[#6E7685] font-mono">
              Loading shared.Celine config...
            </div>
          ) : (
            <LuaCodeEditor
              value={source}
              onChange={(next) => {
                setSource(next);
                if (errorLine) setErrorLine(null);
              }}
              errorLine={errorLine}
            />
          )}
        </div>

        {/* Editor Footer Notes */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685]">
          <span>
            {lineCount} LINES · LUA 5.1 TABLE VALIDATED · IN-PLACE MERGE ({isGameLive ? 'SYNC ACTIVE' : 'IDLE'})
          </span>
          <span>
            CustomCursor rebuilds live on apply; restart script if executor restricts GUI calls.
          </span>
        </div>
      </section>

      {/* In-Game Luau Sync & Starter Loader Card */}
      <section
        aria-label="In-Game Luau Sync"
        className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-extrabold tracking-[0.04em] uppercase text-white">
              IN-GAME SYNC &amp; LOADER
            </h3>
            <p className="text-xs text-[#9AA2B1] mt-1">
              Append the sync loop to the end of <span className="font-mono text-[#DCE1EA]">src.txt</span> or run the starter loader with your current <span className="font-mono text-[#DCE1EA]">shared.Celine</span> table.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCopyText(activeSnippetText, snippetTab)}
              className="h-9 px-3.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>COPY CODE</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadText(activeSnippetFilename, activeSnippetText)}
              className="h-9 px-3.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>DOWNLOAD</span>
            </button>
          </div>
        </div>

        {/* Sync Endpoint Input with Copy + Visibility */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="sync-poll-endpoint"
              className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#6E7685]"
            >
              LIVE POLL ENDPOINT (GAME HTTPGET)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => fullPollUrl && handleCopyText(fullPollUrl, 'poll URL')}
                disabled={!fullPollUrl}
                aria-label="Copy poll endpoint URL"
                className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setRevealSyncUrl((p) => !p)}
                disabled={!fullPollUrl}
                aria-label={revealSyncUrl ? 'Hide sync token URL' : 'Reveal sync token URL'}
                className="w-7 h-7 bg-[#090B0E] border border-[#1D212B] hover:border-[#323B4D] rounded-[3px] flex items-center justify-center text-[#9AA2B1] hover:text-white disabled:opacity-40"
              >
                {revealSyncUrl ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <input
            id="sync-poll-endpoint"
            type="text"
            readOnly
            value={revealSyncUrl ? fullPollUrl : maskedPollUrl}
            className="w-full h-9 px-3 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-[11px] text-[#DCE1EA] focus:outline-none"
          />
        </div>

        {/* Snippet Switcher */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'loader', label: 'Starter Loader' },
            { id: 'sync', label: 'In-Game Sync (src.txt)' },
            { id: 'range', label: 'InfiniteRange Patch' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSnippetTab(tab.id as typeof snippetTab)}
              className={`h-8 text-[10px] font-bold tracking-[0.1em] uppercase rounded-[3px] border transition-colors ${
                snippetTab === tab.id
                  ? 'bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]'
                  : 'bg-[#07080A] border-[#1B1F28] text-[#9AA2B1] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <pre className="max-h-56 overflow-auto p-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-[11px] leading-relaxed text-[#B6C0D0] whitespace-pre">
          {activeSnippetText}
        </pre>
      </section>
    </div>
  );
}
