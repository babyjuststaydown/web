import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { apiFetch, safeExternalUrl } from '../lib/api';
import type { LicenseRecord, PublicStatusResponse, UserProfile } from '../types';

interface AuthSuccessPayload {
  token: string;
  user: UserProfile;
  license: LicenseRecord | null;
}

interface AuthPagesProps {
  mode: 'login' | 'register';
  onNavigate: (route: '/' | '/status' | '/login' | '/register' | '/dashboard') => void;
  onAuthSuccess: (payload: AuthSuccessPayload & { source: 'login' | 'register' }) => void;
  publicStatus: PublicStatusResponse | null;
  onRefreshPublicStatus: () => Promise<void>;
}

export function AuthPages({
  mode,
  onNavigate,
  onAuthSuccess,
  publicStatus,
  onRefreshPublicStatus,
}: AuthPagesProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showLicenseKey, setShowLicenseKey] = useState(false);
  const [staySignedIn, setStaySignedIn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // First-run Authority Bootstrap state (only shown if server has no OWNER/ADMIN yet)
  const [showBootstrap, setShowBootstrap] = useState(false);
  const [ownerUsername, setOwnerUsername] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [bootstrapMessage, setBootstrapMessage] = useState<string | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    setLoading(true);
    try {
      const result = await apiFetch<AuthSuccessPayload>('/api/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      onAuthSuccess({ ...result, source: 'login' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    setLoading(true);
    try {
      const result = await apiFetch<AuthSuccessPayload>('/api/auth/register', {
        method: 'POST',
        body: {
          username: username.trim(),
          password,
          licenseKey: licenseKey.trim(),
        },
      });
      setSuccessNotice('Registration successful.');
      await new Promise((resolve) => setTimeout(resolve, 400));
      onAuthSuccess({ ...result, source: 'register' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBootstrapMessage(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/bootstrap', {
        method: 'POST',
        body: {
          ...(publicStatus?.missingRoles.owner
            ? { ownerUsername: ownerUsername.trim(), ownerPassword }
            : {}),
          ...(publicStatus?.missingRoles.admin
            ? { adminUsername: adminUsername.trim(), adminPassword }
            : {}),
        },
      });
      setBootstrapMessage(res.message);
      setShowBootstrap(false);
      await onRefreshPublicStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Server authority setup failed.');
    } finally {
      setLoading(false);
    }
  }

  const bootstrapNeeded = Boolean(publicStatus?.bootstrapRequired);
  const discordUrl = safeExternalUrl(publicStatus?.settings.discordUrl);

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#ECEEF2] flex flex-col">
      <div className="w-full max-w-[960px] mx-auto px-4 pt-3 pb-10 flex-1 flex flex-col">
        {/* Compact Two-Row Header matching PRADA.WTF */}
        <header className="bg-[#13151B] border border-[#1E222B] rounded-[3px] shadow-[0_10px_30px_rgba(0,0,0,0.45)] overflow-hidden">
          <div className="px-6 h-16 flex items-center justify-between gap-4 border-b border-[#1E222B]">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="text-[22px] font-extrabold tracking-tight text-white uppercase leading-none whitespace-nowrap shrink-0"
            >
              CELINE
            </button>

            <div className="text-xs font-semibold text-center truncate px-2">
              {successNotice ? (
                <span className="text-emerald-300">{successNotice}</span>
              ) : error ? (
                <span className="text-rose-300">{error}</span>
              ) : null}
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <div className="inline-flex border border-[#242936] bg-[#0B0C0F] rounded-[2px] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onNavigate('/login');
                  }}
                  className={`px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
                    mode === 'login' ? 'bg-[#171B24] text-white' : 'text-[#9AA2B1] hover:text-white'
                  }`}
                >
                  LOGIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onNavigate('/register');
                  }}
                  className={`px-4 py-2 text-[10px] font-bold tracking-[0.12em] uppercase border-l border-[#242936] transition-colors whitespace-nowrap ${
                    mode === 'register' ? 'bg-[#171B24] text-white' : 'text-[#9AA2B1] hover:text-white'
                  }`}
                >
                  REGISTER
                </button>
              </div>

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
              className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white transition-colors whitespace-nowrap"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/status')}
              className="h-full flex items-center text-xs font-medium text-[#9AA2B1] hover:text-white transition-colors whitespace-nowrap"
            >
              STATUS
            </button>
          </nav>
        </header>

        {/* Centered Auth Card matching PRADA.WTF Login & Register */}
        <main className="flex-1 flex flex-col items-center justify-center py-12">
          <div className="w-full max-w-[380px] bg-[#13151B] border border-[#1E222B] rounded-[3px] shadow-[0_14px_40px_rgba(0,0,0,0.45)] p-8">
            <div className="text-center mb-7">
              <h1 className="text-2xl font-extrabold tracking-tight text-white uppercase">
                {showBootstrap ? 'SERVER SETUP' : mode === 'login' ? 'LOGIN' : 'REGISTER'}
              </h1>
              <p className="text-[11px] tracking-[0.16em] uppercase text-[#6E7685] mt-1">CELINE</p>
            </div>

            {mode === 'register' && publicStatus && !publicStatus.jnkie.configured && (
              <div className="mb-4 rounded-[2px] bg-[#18140C] border border-amber-400/25 px-3 py-2.5 text-[11px] text-amber-200/90 leading-relaxed">
                Server <code className="font-mono">JNKIE_API_KEY</code> is not configured in environment secrets.
              </div>
            )}

            {bootstrapMessage && (
              <div className="mb-4 rounded-[2px] bg-[#111926] border border-[#89B4E8]/30 px-3 py-2.5 text-[11px] text-[#A5CEFF]">
                {bootstrapMessage}
              </div>
            )}

            {mode === 'login' && !showBootstrap && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    USERNAME
                  </label>
                  <input
                    id="login-username"
                    name="username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    className="w-full h-10 px-3.5 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    PASSWORD
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full h-10 pl-3.5 pr-10 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6E7685] hover:text-white transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8B93A1] cursor-pointer select-none pt-0.5">
                  <input
                    type="checkbox"
                    checked={staySignedIn}
                    onChange={(e) => setStaySignedIn(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#A5CEFF] rounded-[2px]"
                  />
                  <span>STAY SIGNED IN</span>
                </label>

                {error && (
                  <p
                    role="alert"
                    className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-10 bg-[#A5CEFF] hover:bg-[#BAD9FF] text-[#090B0E] text-xs font-bold tracking-[0.1em] uppercase rounded-[2px] disabled:opacity-50 transition-colors"
                >
                  {loading ? 'SIGNING IN...' : 'LOGIN'}
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <label
                    htmlFor="reg-username"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    USERNAME
                  </label>
                  <input
                    id="reg-username"
                    name="username"
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    className="w-full h-10 px-3.5 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reg-password"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    PASSWORD
                  </label>
                  <div className="relative">
                    <input
                      id="reg-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full h-10 pl-3.5 pr-10 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6E7685] hover:text-white transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reg-license"
                    className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1.5"
                  >
                    LICENSE KEY <span className="text-[#89B4E8]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="reg-license"
                      name="licenseKey"
                      type={showLicenseKey ? 'text' : 'password'}
                      required
                      autoComplete="off"
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value)}
                      placeholder="Enter your license key"
                      className="w-full h-10 pl-3.5 pr-10 text-sm font-mono bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white placeholder-[#5B6372] focus:outline-none focus:border-[#89B4E8]/60 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLicenseKey((prev) => !prev)}
                      aria-label={showLicenseKey ? 'Hide license key' : 'Show license key'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6E7685] hover:text-white transition-colors"
                    >
                      {showLicenseKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {successNotice && (
                  <p
                    role="status"
                    className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-[2px] px-3 py-2"
                  >
                    {successNotice}
                  </p>
                )}

                {error && (
                  <p
                    role="alert"
                    className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-10 bg-[#A5CEFF] hover:bg-[#BAD9FF] text-[#090B0E] text-xs font-bold tracking-[0.1em] uppercase rounded-[2px] disabled:opacity-50 transition-colors"
                >
                  {loading ? 'VERIFYING...' : 'REGISTER'}
                </button>
              </form>
            )}

            {mode === 'login' && showBootstrap && bootstrapNeeded && (
              <form onSubmit={handleBootstrap} className="space-y-4">
                {publicStatus?.missingRoles.owner && (
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="boot-owner-user"
                        className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1"
                      >
                        Owner Username
                      </label>
                      <input
                        id="boot-owner-user"
                        type="text"
                        required
                        minLength={3}
                        value={ownerUsername}
                        onChange={(e) => setOwnerUsername(e.target.value)}
                        className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="boot-owner-pass"
                        className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1"
                      >
                        Owner Password
                      </label>
                      <input
                        id="boot-owner-pass"
                        type="password"
                        required
                        minLength={8}
                        value={ownerPassword}
                        onChange={(e) => setOwnerPassword(e.target.value)}
                        className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white"
                      />
                    </div>
                  </div>
                )}

                {publicStatus?.missingRoles.admin && (
                  <div className="space-y-3 pt-3 border-t border-[#1E222B]">
                    <div>
                      <label
                        htmlFor="boot-admin-user"
                        className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1"
                      >
                        Admin Username
                      </label>
                      <input
                        id="boot-admin-user"
                        type="text"
                        required
                        minLength={3}
                        value={adminUsername}
                        onChange={(e) => setAdminUsername(e.target.value)}
                        className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="boot-admin-pass"
                        className="block text-[10px] font-semibold tracking-[0.12em] uppercase text-[#8B93A1] mb-1"
                      >
                        Admin Password
                      </label>
                      <input
                        id="boot-admin-pass"
                        type="password"
                        required
                        minLength={8}
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        className="w-full h-9 px-3 text-sm bg-[#0B0C0F] border border-[#1E222B] rounded-[2px] text-white"
                      />
                    </div>
                  </div>
                )}

                {error && (
                  <p
                    role="alert"
                    className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-[2px] px-3 py-2"
                  >
                    {error}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setShowBootstrap(false);
                    }}
                    className="h-10 px-4 text-[10px] font-bold tracking-[0.1em] uppercase bg-[#0B0C0F] border border-[#1E222B] text-[#9AA2B1] hover:text-white rounded-[2px]"
                  >
                    BACK
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 h-10 bg-[#A5CEFF] hover:bg-[#BAD9FF] text-[#090B0E] text-xs font-bold tracking-[0.1em] uppercase rounded-[2px] disabled:opacity-50"
                  >
                    {loading ? 'SAVING...' : 'PROVISION ACCOUNTS'}
                  </button>
                </div>
              </form>
            )}

            <div className="mt-6 pt-5 border-t border-[#1E222B] text-center text-[10px] tracking-[0.08em] uppercase text-[#6E7685]">
              {mode === 'login' ? (
                <>
                  NO ACCOUNT?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      onNavigate('/register');
                    }}
                    className="text-[#89B4E8] hover:text-[#A5CEFF] font-semibold normal-case tracking-normal"
                  >
                    Register
                  </button>
                </>
              ) : (
                <>
                  MEMBER?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      onNavigate('/login');
                    }}
                    className="text-[#89B4E8] hover:text-[#A5CEFF] font-semibold normal-case tracking-normal"
                  >
                    Login
                  </button>
                </>
              )}
            </div>
          </div>

          {mode === 'login' && bootstrapNeeded && !showBootstrap && (
            <div className="w-full max-w-[380px] mt-3 bg-[#13151B] border border-[#1E222B] rounded-[3px] px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#9AA2B1]">First-run setup: Owner/Admin unprovisioned</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setShowBootstrap(true);
                }}
                className="px-3 py-1.5 text-[10px] font-bold tracking-[0.08em] uppercase bg-[#0B0C0F] border border-[#242936] text-[#89B4E8] hover:text-white rounded-[2px] whitespace-nowrap"
              >
                Provision Setup
              </button>
            </div>
          )}
        </main>

        <footer className="text-center text-[11px] text-[#6E7685]">CELINE &copy; 2026</footer>
      </div>
    </div>
  );
}
