import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './lib/api';
import type { LicenseRecord, MeResponse, PublicStatusResponse, UserProfile } from './types';
import { PublicHome } from './components/PublicHome';
import { AuthPages } from './components/AuthPages';
import { MemberDashboard } from './components/MemberDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { OwnerDashboard } from './components/OwnerDashboard';

type AppRoute = '/' | '/login' | '/register' | '/dashboard';

function parseRoute(pathname: string): AppRoute {
  if (pathname === '/login') return '/login';
  if (pathname === '/register') return '/register';
  if (pathname === '/dashboard') return '/dashboard';
  return '/';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.pathname));
  // Bearer token kept strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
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

  const refreshPublicStatus = useCallback(async () => {
    try {
      const status = await apiFetch<PublicStatusResponse>('/api/public/status');
      setPublicStatus(status);
    } catch {
      // keep existing state on transient error
    }
  }, []);

  useEffect(() => {
    refreshPublicStatus();
  }, [refreshPublicStatus]);

  const refreshMe = useCallback(
    async (overrideToken?: string) => {
      const activeToken = overrideToken ?? token;
      if (!activeToken) {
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
          setMe(null);
          navigate('/login');
        }
      } finally {
        setLoadingMe(false);
      }
    },
    [token, navigate]
  );

  async function handleAuthSuccess(payload: {
    token: string;
    user: UserProfile;
    license: LicenseRecord | null;
    source: 'login' | 'register';
  }) {
    setToken(payload.token);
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
    setMe(null);
    setDashboardNotice(null);
    navigate('/');
    if (activeToken) {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST', token: activeToken });
      } catch {
        // ignore logout cleanup errors
      }
    }
  }

  // Protected route guard: redirect unauthenticated /dashboard requests to /login
  useEffect(() => {
    if (route === '/dashboard' && !token) {
      navigate('/login');
    }
  }, [route, token, navigate]);

  if (route === '/') {
    return (
      <PublicHome
        onNavigate={navigate}
        isAuthenticated={Boolean(token && me)}
        userRole={me?.user.role ?? null}
        token={token}
        publicStatus={publicStatus}
        onRefreshPublicStatus={refreshPublicStatus}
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

  if (!me || !token) {
    return (
      <div className="min-h-screen bg-[#0B0C0F] text-[#9AA2B1] flex items-center justify-center text-sm">
        {loadingMe ? 'Loading workspace...' : 'Redirecting...'}
      </div>
    );
  }

  if (me.user.role === 'OWNER') {
    return (
      <OwnerDashboard
        user={me.user}
        notifications={me.notifications}
        settings={me.settings}
        token={token}
        onNavigateHome={() => navigate('/')}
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
        token={token}
        onNavigateHome={() => navigate('/')}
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
      token={token}
      initialNotice={dashboardNotice}
      onDismissInitialNotice={() => setDashboardNotice(null)}
      onNavigateHome={() => navigate('/')}
      onLogout={handleLogout}
      onRefreshMe={() => refreshMe()}
    />
  );
}
