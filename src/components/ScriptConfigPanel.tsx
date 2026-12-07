import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, FolderOpen, RotateCcw, Save, Trash2, Undo2, Upload } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { evaluateConnectionGate } from '../lib/connectionGate';
import { buildStarterScript } from '../lib/luaSyncSnippets';
import type {
  SavedConfigMeta,
  ScriptApplyResponse,
  ScriptConfigResponse,
  ScriptStatusResponse,
  SessionInfoResponse,
  VersionSnapshotItem,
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
  const [sessionKey, setSessionKey] = useState<string | null>(licenseKey ?? null);
  const [lastPoll, setLastPoll] = useState<number | null>(null);
  const [wasConnected, setWasConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [configsOpen, setConfigsOpen] = useState(false);
  const [savedConfigs, setSavedConfigs] = useState<SavedConfigMeta[]>([]);
  const [versions, setVersions] = useState<VersionSnapshotItem[]>([]);
  const [configNameInput, setConfigNameInput] = useState('');
  const [configsBusy, setConfigsBusy] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorLine, setErrorLine] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const refreshVersions = useCallback(async () => {
    try {
      const res = await apiFetch<{ versions: VersionSnapshotItem[] }>('/api/versions', { token });
      setVersions(res.versions);
    } catch {
      // ignore transient version list error
    }
  }, [token]);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cfg, st, cfgList, sessionInfo, verList] = await Promise.all([
        apiFetch<ScriptConfigResponse>('/api/config', { token }),
        apiFetch<ScriptStatusResponse>('/api/status', { token }),
        apiFetch<{ configs: SavedConfigMeta[] }>('/api/configs', { token }),
        apiFetch<SessionInfoResponse>('/api/session', { token }),
        apiFetch<{ versions: VersionSnapshotItem[] }>('/api/versions', { token }),
      ]);
      const nextLastPoll = st.lastPoll ?? cfg.lastPoll ?? null;
      setSource(cfg.source);
      setSavedSource(cfg.source);
      setVersion(st.version ?? cfg.version);
      setLastPoll(nextLastPoll);
      if (typeof nextLastPoll === 'number' && nextLastPoll > 0) {
        setWasConnected(true);
      }
      setNowMs(Date.now());
      setSavedConfigs(cfgList.configs);
      setVersions(verList.versions);
      setSessionKey(sessionInfo.key ?? licenseKey ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load script configuration.');
    } finally {
      setLoading(false);
    }
  }, [licenseKey, token]);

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
        if (typeof st.lastPoll === 'number' && st.lastPoll > 0) {
          setWasConnected(true);
        }
        setNowMs(Date.now());
      } catch {
        // ignore transient poll failures
      }
    };

    const statusTimer = window.setInterval(pollStatus, 3000);
    const clockTimer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      active = false;
      window.clearInterval(statusTimer);
      window.clearInterval(clockTimer);
    };
  }, [token]);

  const connectionGate = useMemo(
    () => evaluateConnectionGate(lastPoll, nowMs, wasConnected),
    [lastPoll, nowMs, wasConnected]
  );
  const isLocked = connectionGate.isLocked;
  const isGameLive = connectionGate.state === 'CONNECTED';
  const isDirty = source !== savedSource;
  const lineCount = useMemo(() => source.split('\n').length, [source]);

  useEffect(() => {
    if (isLocked) {
      setConfirmResetOpen(false);
      setConfigsOpen(false);
    }
  }, [isLocked]);

  const effectiveKey = sessionKey ?? licenseKey ?? null;

  const starterScript = useMemo(() => buildStarterScript(effectiveKey), [effectiveKey]);

  async function refreshConfigsList() {
    const res = await apiFetch<{ configs: SavedConfigMeta[] }>('/api/configs', { token });
    setSavedConfigs(res.configs);
  }

  function applyLuaError(err: unknown, fallback: string) {
    const apiErr = err as Error & { data?: { error?: string; line?: number | null; column?: number | null } };
    const rawMsg = apiErr?.data?.error || apiErr.message || fallback;
    const line = typeof apiErr?.data?.line === 'number' ? apiErr.data.line : null;
    const column = typeof apiErr?.data?.column === 'number' ? apiErr.data.column : null;
    const formatted =
      line && !rawMsg.toLowerCase().includes(`line ${line}`)
        ? `Line ${line}${column ? `:${column}` : ''}: ${rawMsg}`
        : rawMsg;
    setErrorMsg(formatted);
    setErrorLine(line);
    onFeedback(`Error: ${formatted}`);
  }

  async function handleApply() {
    if (isLocked) return;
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
      await refreshVersions();
    } catch (err) {
      applyLuaError(err, 'Lua validation failed.');
    } finally {
      setApplying(false);
    }
  }

  async function handleRollback(targetVersion: number) {
    if (isLocked) return;
    setUndoing(true);
    setErrorMsg(null);
    setErrorLine(null);
    setStatusNote(null);
    try {
      const res = await apiFetch<ScriptApplyResponse>('/api/versions/rollback', {
        method: 'POST',
        token,
        body: { version: targetVersion },
      });
      setSource(res.source);
      setSavedSource(res.source);
      setVersion(res.version);
      const msg = `restored v${targetVersion} -> v${res.version}`;
      setStatusNote(msg);
      onFeedback(msg);
      await refreshVersions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setUndoing(false);
    }
  }

  async function handleConfirmReset() {
    if (isLocked) return;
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
      await refreshVersions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset configuration.');
    } finally {
      setResetting(false);
    }
  }

  async function handleSaveNamedConfig(e: React.FormEvent) {
    e.preventDefault();
    if (isLocked || !configNameInput.trim()) return;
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
      applyLuaError(err, 'Failed to save config.');
    } finally {
      setConfigsBusy(false);
    }
  }

  async function handleLoadNamedConfig(name: string) {
    if (isLocked) return;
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
      await refreshVersions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load config.');
    } finally {
      setConfigsBusy(false);
    }
  }

  async function handleDeleteNamedConfig(name: string) {
    if (isLocked) return;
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

  async function handleExportConfig() {
    setErrorMsg(null);
    try {
      const headers: Record<string, string> = {
        'X-Requested-With': 'CELINE-Dashboard',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch('/api/export', {
        method: 'GET',
        headers,
        credentials: 'same-origin',
      });
      if (!res.ok) {
        throw new Error(`Export failed with status ${res.status}`);
      }
      const text = await res.text();
      handleDownloadText('celine-config.lua', text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export configuration.');
    }
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;

    setImporting(true);
    setErrorMsg(null);
    setErrorLine(null);
    setStatusNote(null);

    try {
      const fileText = await file.text();
      const res = await apiFetch<ScriptApplyResponse>('/api/import', {
        method: 'POST',
        token,
        body: { source: fileText },
      });
      setSource(res.source);
      setSavedSource(res.source);
      setVersion(res.version);
      const msg = `imported "${file.name}" -> v ${res.version}`;
      setStatusNote(msg);
      onFeedback(msg);
      await refreshVersions();
    } catch (err) {
      applyLuaError(err, 'Failed to import Lua config.');
    } finally {
      setImporting(false);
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

  const loaderFilename = 'celine_loader.lua';
  const latestUndoTarget = versions[0]?.version ?? null;

  return (
    <div className="space-y-5">
      {/* Main Config Editor Card matching PRADA.WTF dark geometry */}
      <section
        aria-label="CELINE Script Config"
        className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-5 sm:p-6"
      >
        {/* Top Header Bar: Title + Connection Row, followed by Action Toolbar Row */}
        <div className="space-y-3.5 pb-4 border-b border-[#1A1E27]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center gap-2.5 flex-wrap min-w-0">
              <h2 className="text-[19px] font-extrabold tracking-[0.02em] uppercase text-white whitespace-nowrap">
                CELINE SCRIPT
              </h2>
              <span className="px-2 py-0.5 bg-[#171C25] border border-[#89B4E8]/35 rounded-[3px] text-[10px] font-mono font-bold tracking-[0.12em] uppercase text-[#89B4E8] whitespace-nowrap">
                SCRIPT
              </span>
              {isDirty && (
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-amber-300 whitespace-nowrap">
                  UNAPPLIED EDITS
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-mono">
              <span
                data-testid="connection-status-badge"
                data-connection-state={connectionGate.state}
                className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-[3px] border text-[10px] font-bold tracking-[0.08em] whitespace-nowrap ${
                  connectionGate.tone === 'green'
                    ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                    : connectionGate.tone === 'amber'
                      ? 'bg-amber-500/12 border-amber-500/45 text-amber-300'
                      : 'bg-rose-500/12 border-rose-500/40 text-rose-300'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    connectionGate.tone === 'green'
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                      : connectionGate.tone === 'amber'
                        ? 'bg-amber-400'
                        : 'bg-rose-400'
                  }`}
                />
                <span>{connectionGate.label}</span>
              </span>

              <span
                data-testid="config-version-label"
                className="text-[#89B4E8] font-semibold tabular-nums whitespace-nowrap"
              >
                v{version}
              </span>

              {statusNote && (
                <span role="status" className="text-emerald-300 whitespace-nowrap">
                  {statusNote}
                </span>
              )}
            </div>
          </div>

          {/* Action Toolbar: Utility controls (left) + Version History, Undo & Apply (right) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <input
              ref={importInputRef}
              type="file"
              accept=".lua,.txt,text/plain"
              aria-label="Import Lua config file"
              onChange={handleImportFileChange}
              className="hidden"
            />

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={loading}
                onClick={handleExportConfig}
                title="Export current config as .lua"
                className="h-9 px-3 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>EXPORT</span>
              </button>

              <button
                type="button"
                disabled={loading || importing || isLocked}
                onClick={() => importInputRef.current?.click()}
                title="Import .lua config file"
                className="h-9 px-3 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{importing ? 'IMPORTING...' : 'IMPORT'}</span>
              </button>

              <button
                type="button"
                disabled={loading || isLocked}
                onClick={() => setConfigsOpen((prev) => !prev)}
                className={`h-9 px-3 border text-[10px] font-bold tracking-[0.12em] uppercase rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap ${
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
                disabled={loading || resetting || isLocked}
                onClick={() => setConfirmResetOpen((prev) => !prev)}
                className="h-9 px-3 bg-[#07080A] border border-rose-500/45 hover:border-rose-400 text-[10px] font-bold tracking-[0.12em] uppercase text-rose-300 rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>RESET</span>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Version history"
                value=""
                disabled={loading || undoing || isLocked || versions.length === 0}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isInteger(val) && val > 0) {
                    void handleRollback(val);
                  }
                }}
                className="h-9 px-2.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-mono font-bold tracking-[0.08em] uppercase text-[#DCE1EA] rounded-[3px] disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:border-[#89B4E8]/60"
              >
                <option value="" disabled>
                  {versions.length === 0 ? 'HISTORY (0)' : `HISTORY (${versions.length})`}
                </option>
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version} · {formatDateTime(v.time)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={loading || undoing || isLocked || latestUndoTarget === null}
                onClick={() => latestUndoTarget !== null && handleRollback(latestUndoTarget)}
                title={latestUndoTarget !== null ? `Undo back to v${latestUndoTarget}` : 'No previous version yet'}
                className="h-9 px-3 bg-[#07080A] border border-[#1B1F28] hover:border-[#89B4E8]/50 text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{undoing ? 'UNDOING...' : 'UNDO'}</span>
              </button>

              <button
                type="button"
                disabled={loading || applying || isLocked}
                onClick={handleApply}
                className="h-9 px-4 bg-[#A5CEFF] hover:bg-[#B8D8FF] text-[#090B0E] text-[10px] font-extrabold tracking-[0.14em] uppercase rounded-[3px] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {applying ? 'APPLYING...' : 'APPLY'}
              </button>
            </div>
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
                if (isLocked) return;
                setSource(next);
                if (errorLine) setErrorLine(null);
              }}
              errorLine={errorLine}
              readOnly={isLocked}
            />
          )}
        </div>

        {/* Editor Footer Notes */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7685]">
          <span>
            {lineCount} LINES · LUA 5.1 TABLE VALIDATED · IN-PLACE MERGE (
            {isGameLive ? 'SYNC ACTIVE' : connectionGate.state === 'DROPPED' ? 'SYNC DISCONNECTED' : 'SYNC LOCKED'})
          </span>
          <span>
            CustomCursor rebuilds live on apply; restart script if executor restricts GUI calls.
          </span>
        </div>
      </section>

      {/* Starter Loader Card */}
      <section
        aria-label="Starter Loader"
        className="bg-[#0D0F13] border border-[#1C2029] rounded-[4px] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-extrabold tracking-[0.04em] uppercase text-white">
              STARTER LOADER
            </h3>
            <p className="text-xs text-[#9AA2B1] mt-1">
              Personal executor loader bound to your <span className="font-mono text-[#DCE1EA]">SCRIPT_KEY</span>.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!starterScript}
              onClick={() => handleCopyText(starterScript, 'starter loader')}
              className="h-9 px-3.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>COPY CODE</span>
            </button>
            <button
              type="button"
              disabled={!starterScript}
              onClick={() => handleDownloadText(loaderFilename, starterScript)}
              className="h-9 px-3.5 bg-[#07080A] border border-[#1B1F28] hover:border-[#2E3646] text-[10px] font-bold tracking-[0.12em] uppercase text-[#DCE1EA] rounded-[3px] inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span>DOWNLOAD</span>
            </button>
          </div>
        </div>

        <div className="flex items-center">
          <span className="h-8 px-4 inline-flex items-center text-[10px] font-bold tracking-[0.1em] uppercase rounded-[3px] border bg-[#171C25] border-[#89B4E8]/50 text-[#89B4E8]">
            Starter Loader
          </span>
        </div>

        {starterScript ? (
          <pre className="max-h-56 overflow-auto p-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-[11px] leading-relaxed text-[#B6C0D0] whitespace-pre">
            {starterScript}
          </pre>
        ) : (
          <div className="p-3.5 bg-[#08090C] border border-[#1A1E27] rounded-[3px] font-mono text-[11px] text-[#6E7685]">
            {loading
              ? 'Loading your personal loader...'
              : 'No license key bound to this account. Register with a license key to generate your loader.'}
          </div>
        )}
      </section>
    </div>
  );
}
