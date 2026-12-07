import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './lib/api';
import type { LicenseRecord, MeResponse, PublicStatusResponse, UserProfile } from './types';
import { PublicHome } from './components/PublicHome';
import { GameStatusPage } from './components/GameStatusPage';
import { AuthPages } from './components/AuthPages';
import { MemberDashboard } from './components/MemberDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { OwnerDashboard } from './components/OwnerDashboard';
import { SharedGalleryPage } from './components/SharedGalleryPage';

type AppRoute = '/' | '/status' | '/configs' | '/login' | '/register' | '/dashboard';

function parseRoute(pathname: string): AppRoute {
  if (pathname === '/status') return '/status';
  if (pathname === '/configs') return '/configs';
  if (pathname === '/login') return '/login';
  if (pathname === '/register') return '/register';
  if (pathname === '/dashboard') return '/dashboard';
  return '/';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.pathname));
  // Bearer token kept strictly in React memory; HttpOnly celine_session cookie persists across reloads
  const [token, setToken] = useState<string | null>(null);
  const [hasCookieSession, setHasCookieSession] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [publicStatus, setPublicStatus] = useState<PublicStatusResponse | null>(null);
  const [loadingMe, setLoadingMe] = useState(false);
  const [dashboardNotice, setDashboardNotice] = useState<string | null>(null);

  const navigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    if (window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const fetchPublicStatus = useCallback(async (): Promise<PublicStatusResponse | null> => {
    try {
      const status = await apiFetch<PublicStatusResponse>('/api/public/status');
      setPublicStatus(status);
      return status;
    } catch {
      // keep existing state on transient error
      return null;
    }
  }, []);

  const refreshPublicStatus = useCallback(async (): Promise<void> => {
    await fetchPublicStatus();
  }, [fetchPublicStatus]);

  useEffect(() => {
    let active = true;
    (async () => {
      const status = await fetchPublicStatus();
      if (!active) return;
      if (status?.hasSession) {
        try {
          const res = await apiFetch<MeResponse>('/api/auth/me');
          if (!active) return;
          setMe(res);
          setHasCookieSession(true);
        } catch {
          // ignore expired/invalid cookie
        }
      }
      if (active) setSessionChecked(true);
    })();
    return () => {
      active = false;
    };
  }, [fetchPublicStatus]);

  const refreshMe = useCallback(
    async (overrideToken?: string) => {
      const activeToken = overrideToken ?? token;
      if (!activeToken && !hasCookieSession) {
        setMe(null);
        return;
      }
      setLoadingMe(true);
      try {
        const res = await apiFetch<MeResponse>('/api/auth/me', { token: activeToken });
        setMe(res);
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 401 || status === 403) {
          setToken(null);
          setHasCookieSession(false);
          setMe(null);
          navigate('/login');
        }
      } finally {
        setLoadingMe(false);
      }
    },
    [hasCookieSession, token, navigate]
  );

  async function handleAuthSuccess(payload: {
    token: string;
    user: UserProfile;
    license: LicenseRecord | null;
    source: 'login' | 'register';
  }) {
    setToken(payload.token);
    setHasCookieSession(true);
    setSessionChecked(true);
    setMe({
      user: payload.user,
      license: payload.license,
      notifications: [],
      settings: publicStatus?.settings ?? {
        registrationEnabled: true,
        requireHwidBinding: true,
        platformNotice: '',
        serviceLabel: 'CELINE Access Network',
        discordUrl: '',
      },
      jnkie: publicStatus?.jnkie ?? {
        configured: true,
        baseUrl: 'https://api.jnkie.com/api/v2',
        serviceIdConfigured: false,
        documentationNote: '',
      },
    });
    setDashboardNotice(payload.source === 'register' ? 'Registration successful.' : null);
    navigate('/dashboard');
    void refreshMe(payload.token);
  }

  async function handleLogout() {
    const activeToken = token;
    setToken(null);
    setHasCookieSession(false);
    setMe(null);
    setDashboardNotice(null);
    navigate('/');
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', token: activeToken });
    } catch {
      // ignore logout cleanup errors
    }
  }

  const isAuthenticated = Boolean(token || hasCookieSession);

  // Protected route guard: redirect unauthenticated /dashboard or /configs requests to /login
  useEffect(() => {
    if ((route === '/dashboard' || route === '/configs') && sessionChecked && !isAuthenticated) {
      navigate('/login');
    }
  }, [route, sessionChecked, isAuthenticated, navigate]);

  if (route === '/') {
    return (
      <PublicHome
        onNavigate={navigate}
        isAuthenticated={Boolean(isAuthenticated && me)}
        userRole={me?.user.role ?? null}
        token={token}
        publicStatus={publicStatus}
        onRefreshPublicStatus={refreshPublicStatus}
      />
    );
  }

  if (route === '/status') {
    const isGameStatusOwner = Boolean(
      isAuthenticated && me && (me.user.isOwner || me.user.role === 'OWNER')
    );
    return (
      <GameStatusPage
        onNavigate={navigate}
        isAuthenticated={Boolean(isAuthenticated && me)}
        isOwner={isGameStatusOwner}
        token={token}
        publicStatus={publicStatus}
      />
    );
  }

  if (route === '/configs') {
    if (!me || !isAuthenticated) {
      return (
        <div className="min-h-screen bg-[#0B0C0F] text-[#9AA2B1] flex items-center justify-center text-sm">
          {!sessionChecked || loadingMe ? 'Loading workspace...' : 'Redirecting...'}
        </div>
      );
    }
    const isGalleryOwner = Boolean(me.user.isOwner || me.user.role === 'OWNER');
    return (
      <SharedGalleryPage
        onNavigate={navigate}
        isAuthenticated={true}
        isOwner={isGalleryOwner}
        token={token}
        publicStatus={publicStatus}
      />
    );
  }

  if (route === '/login' || route === '/register') {
    return (
      <AuthPages
        mode={route === '/register' ? 'register' : 'login'}
        onNavigate={navigate}
        onAuthSuccess={handleAuthSuccess}
        publicStatus={publicStatus}
        onRefreshPublicStatus={refreshPublicStatus}
      />
    );
  }

  if (!me || !isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#0B0C0F] text-[#9AA2B1] flex items-center justify-center text-sm">
        {!sessionChecked || loadingMe ? 'Loading workspace...' : 'Redirecting...'}
      </div>
    );
  }

  if (me.user.role === 'OWNER') {
    return (
      <OwnerDashboard
        user={me.user}
        notifications={me.notifications}
        settings={me.settings}
        token={token ?? ''}
        onNavigateHome={() => navigate('/')}
        onNavigateStatus={() => navigate('/status')}
        onNavigateConfigs={() => navigate('/configs')}
        onLogout={handleLogout}
        onRefreshMe={() => refreshMe()}
        onRefreshPublicStatus={refreshPublicStatus}
      />
    );
  }

  if (me.user.role === 'ADMIN') {
    return (
      <AdminDashboard
        user={me.user}
        notifications={me.notifications}
        settings={me.settings}
        token={token ?? ''}
        onNavigateHome={() => navigate('/')}
        onNavigateStatus={() => navigate('/status')}
        onNavigateConfigs={() => navigate('/configs')}
        onLogout={handleLogout}
        onRefreshMe={() => refreshMe()}
      />
    );
  }

  return (
    <MemberDashboard
      user={me.user}
      license={me.license}
      notifications={me.notifications}
      settings={me.settings}
      jnkie={me.jnkie}
      token={token ?? ''}
      initialNotice={dashboardNotice}
      onDismissInitialNotice={() => setDashboardNotice(null)}
      onNavigateHome={() => navigate('/')}
      onNavigateStatus={() => navigate('/status')}
      onNavigateConfigs={() => navigate('/configs')}
      onLogout={handleLogout}
      onRefreshMe={() => refreshMe()}
    />
  );
}
