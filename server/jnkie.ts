export interface JnkieKeyRecord {
  id: number | string;
  key_value: string;
  service_id?: number | null;
  service_name?: string | null;
  provider_id?: number | null;
  provider_name?: string | null;
  expires_at?: string | null;
  used_at?: string | null;
  is_premium?: boolean;
  is_invalidated?: boolean;
  one_time_use?: boolean;
  expiry_on_first_use?: boolean;
  hwids?: Array<{ hwid: string; bound_at?: string; bound_by?: string }>;
  keys_hwid?: string[];
}

export interface JnkieVerifyResult {
  ok: boolean;
  status: number;
  code:
    | 'VALID'
    | 'JNKIE_NOT_CONFIGURED'
    | 'KEY_NOT_FOUND'
    | 'KEY_INVALIDATED'
    | 'KEY_EXPIRED'
    | 'KEY_ALREADY_USED'
    | 'SERVICE_MISMATCH'
    | 'JNKIE_AUTH_ERROR'
    | 'JNKIE_RATE_LIMITED'
    | 'JNKIE_UPSTREAM_ERROR';
  error?: string;
  keyData?: {
    jnkieKeyId: string;
    keyValue: string;
    isPremium: boolean;
    tierName: string;
    expiresAt: string | null;
    hwid: string | null;
    serviceName: string | null;
  };
}

export interface JnkieMutationResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export interface JnkieClientOptions {
  apiKey?: string;
  baseUrl?: string;
  serviceId?: string;
  fetchFn?: typeof fetch;
}

export interface JnkieClient {
  isConfigured: () => boolean;
  getIntegrationNote: () => {
    configured: boolean;
    baseUrl: string;
    serviceIdConfigured: boolean;
    documentationNote: string;
  };
  verifyLicenseKey: (keyValue: string) => Promise<JnkieVerifyResult>;
  invalidateKey: (keyIdOrValue: string) => Promise<JnkieMutationResult>;
  resetKeyHwid: (keyIdOrValue: string) => Promise<JnkieMutationResult>;
}

const DEFAULT_BASE_URL = 'https://api.jnkie.com/api/v2';

export function createJnkieClient(options: JnkieClientOptions = {}): JnkieClient {
  const cleanSecret = (val: string | undefined): string =>
    (val ?? '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/^Bearer\s+/i, '')
      .trim();

  const getApiKey = () => cleanSecret(options.apiKey ?? process.env.JNKIE_API_KEY);
  const getBaseUrl = () =>
    (options.baseUrl ?? process.env.JNKIE_API_BASE_URL?.trim() ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const getServiceId = () =>
    (options.serviceId ?? process.env.JNKIE_SERVICE_ID ?? '').trim().replace(/^["']|["']$/g, '');
  const doFetch = options.fetchFn ?? fetch;

  async function requestJson(
    method: 'GET' | 'POST' | 'PUT',
    pathWithQuery: string,
    body?: unknown
  ): Promise<{ ok: boolean; status: number; data: unknown; rawError?: string }> {
    const apiKey = getApiKey();
    const url = `${getBaseUrl()}${pathWithQuery}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          'User-Agent': 'CELINE-Platform/1.0',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let parsed: unknown = null;
      const text = await response.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { error: text.slice(0, 300) };
        }
      }

      return {
        ok: response.ok,
        status: response.status,
        data: parsed,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network request to JNKIE failed';
      return {
        ok: false,
        status: 502,
        data: null,
        rawError: message,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function extractUpstreamError(data: unknown): string {
    if (!data || typeof data !== 'object') return '';
    const obj = data as Record<string, unknown>;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    return '';
  }

  async function matchesConfiguredService(record: JnkieKeyRecord, expectedServiceId: string): Promise<boolean> {
    if (!expectedServiceId) return true;
    const expectedLower = expectedServiceId.toLowerCase();

    if (record.service_id != null && String(record.service_id) === expectedServiceId) {
      return true;
    }
    if (typeof record.service_name === 'string' && record.service_name.trim().toLowerCase() === expectedLower) {
      return true;
    }

    // Provider-scoped keys in Junkie can have service_id=null and service_name=null while setting provider_id/provider_name
    if (record.service_id == null && record.service_name == null) {
      if (record.provider_id != null && String(record.provider_id) === expectedServiceId) {
        return true;
      }
      if (
        typeof record.provider_name === 'string' &&
        record.provider_name.trim().toLowerCase() === expectedLower
      ) {
        return true;
      }

      // If JNKIE_SERVICE_ID is a numeric service ID (e.g. "77362"), resolve its service name via GET /services
      // and check whether it matches record.provider_name (e.g. "celine") or provider.service_id via GET /providers.
      if (typeof record.provider_name === 'string' && record.provider_name.trim()) {
        const servicesRes = await requestJson('GET', '/services');
        if (servicesRes.ok && servicesRes.data && typeof servicesRes.data === 'object') {
          const services = (servicesRes.data as { services?: Array<{ id?: number | string; name?: string }> })
            .services;
          if (Array.isArray(services)) {
            const matchedService = services.find(
              (s) =>
                (s.id != null && String(s.id) === expectedServiceId) ||
                (typeof s.name === 'string' && s.name.trim().toLowerCase() === expectedLower)
            );
            if (
              matchedService &&
              typeof matchedService.name === 'string' &&
              matchedService.name.trim().toLowerCase() === record.provider_name.trim().toLowerCase()
            ) {
              return true;
            }
          }
        }
      }

      if (record.provider_id != null) {
        const providersRes = await requestJson('GET', '/providers');
        if (providersRes.ok && providersRes.data && typeof providersRes.data === 'object') {
          const providers = (
            providersRes.data as { providers?: Array<{ id?: number | string; service_id?: number | string | null }> }
          ).providers;
          if (Array.isArray(providers)) {
            const matchedProvider = providers.find((p) => String(p.id ?? '') === String(record.provider_id));
            if (matchedProvider?.service_id != null && String(matchedProvider.service_id) === expectedServiceId) {
              return true;
            }
          }
        }
      }
    }

    return false;
  }

  async function evaluateKeyRecord(record: JnkieKeyRecord, submittedKey: string): Promise<JnkieVerifyResult> {
    if (record.key_value !== submittedKey) {
      return {
        ok: false,
        status: 400,
        code: 'KEY_NOT_FOUND',
        error: 'Invalid key',
      };
    }

    if (record.is_invalidated) {
      return {
        ok: false,
        status: 403,
        code: 'KEY_INVALIDATED',
        error: 'Invalid key',
      };
    }

    if (record.expires_at) {
      const expiresMs = Date.parse(record.expires_at);
      if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
        return {
          ok: false,
          status: 403,
          code: 'KEY_EXPIRED',
          error: 'Invalid key (expired)',
        };
      }
    }

    if (record.one_time_use && record.used_at) {
      return {
        ok: false,
        status: 409,
        code: 'KEY_ALREADY_USED',
        error: 'error: Key already in use!',
      };
    }

    const expectedServiceId = getServiceId();
    if (expectedServiceId && !(await matchesConfiguredService(record, expectedServiceId))) {
      return {
        ok: false,
        status: 403,
        code: 'SERVICE_MISMATCH',
        error: 'Invalid key (not valid for this service)',
      };
    }

    const boundHwid =
      record.keys_hwid && record.keys_hwid.length > 0
        ? record.keys_hwid[0]
        : record.hwids && record.hwids.length > 0
          ? record.hwids[0].hwid
          : null;

    return {
      ok: true,
      status: 200,
      code: 'VALID',
      keyData: {
        jnkieKeyId: String(record.id),
        keyValue: record.key_value,
        isPremium: Boolean(record.is_premium),
        tierName: record.is_premium ? 'Premium' : 'Standard',
        expiresAt: record.expires_at ?? null,
        hwid: boundHwid,
        serviceName: record.service_name ?? record.provider_name ?? null,
      },
    };
  }

  return {
    isConfigured: () => getApiKey().length > 0,

    getIntegrationNote: () => ({
      configured: getApiKey().length > 0,
      baseUrl: getBaseUrl(),
      serviceIdConfigured: getServiceId().length > 0,
      documentationNote:
        'Uses documented JNKIE REST API v2 endpoints: GET /keys/{keyId} and GET /keys?key= for key inspection, PUT /keys/{keyId} for invalidation, and POST /keys/{keyId}/reset-hwid for HWID reset.',
    }),

    async verifyLicenseKey(keyValue: string): Promise<JnkieVerifyResult> {
      if (!getApiKey()) {
        return {
          ok: false,
          status: 503,
          code: 'JNKIE_NOT_CONFIGURED',
          error:
            'License verification is unavailable because JNKIE_API_KEY is not configured in server environment secrets.',
        };
      }

      // 1) Try documented endpoint: GET /api/v2/keys/{keyId}
      const detailRes = await requestJson('GET', `/keys/${encodeURIComponent(keyValue)}`);
      if (detailRes.status === 429) {
        return {
          ok: false,
          status: 429,
          code: 'JNKIE_RATE_LIMITED',
          error: 'JNKIE API rate limit reached. Please wait a moment and try again.',
        };
      }

      if (detailRes.ok && detailRes.data && typeof detailRes.data === 'object') {
        const body = detailRes.data as { key?: JnkieKeyRecord };
        if (body.key) {
          return await evaluateKeyRecord(body.key, keyValue);
        }
      }

      // 2) Fallback to documented filtered search: GET /api/v2/keys?key=...&limit=25
      //    Needed when GET /keys/{keyId} requires a numeric integer ID rather than UUID key_value.
      if (
        detailRes.status === 400 ||
        detailRes.status === 403 ||
        detailRes.status === 404
      ) {
        const listRes = await requestJson('GET', `/keys?key=${encodeURIComponent(keyValue)}&limit=25`);
        if (listRes.status === 429) {
          return {
            ok: false,
            status: 429,
            code: 'JNKIE_RATE_LIMITED',
            error: 'JNKIE API rate limit reached. Please wait a moment and try again.',
          };
        }
        if (listRes.ok && listRes.data && typeof listRes.data === 'object') {
          const body = listRes.data as { keys?: JnkieKeyRecord[] };
          const exactMatch = Array.isArray(body.keys)
            ? body.keys.find((item) => item.key_value === keyValue)
            : undefined;
          if (!exactMatch) {
            return {
              ok: false,
              status: 400,
              code: 'KEY_NOT_FOUND',
              error: 'Invalid key',
            };
          }
          return await evaluateKeyRecord(exactMatch, keyValue);
        }

        if (listRes.status === 401 || listRes.status === 403) {
          const reason = extractUpstreamError(listRes.data);
          console.warn(`[JNKIE] GET /keys?key=... returned HTTP ${listRes.status}: ${reason}`);
          return {
            ok: false,
            status: 502,
            code: 'JNKIE_AUTH_ERROR',
            error: reason
              ? `JNKIE API authentication failed (HTTP ${listRes.status}: ${reason}).`
              : `JNKIE API rejected server credentials (HTTP ${listRes.status}). Verify JNKIE_API_KEY and rest-api:* scope.`,
          };
        }
      }

      if (detailRes.status === 401 || detailRes.status === 403) {
        const reason = extractUpstreamError(detailRes.data);
        console.warn(`[JNKIE] GET /keys/{keyId} returned HTTP ${detailRes.status}: ${reason}`);
        return {
          ok: false,
          status: 502,
          code: 'JNKIE_AUTH_ERROR',
          error: reason
            ? `JNKIE API authentication failed (HTTP ${detailRes.status}: ${reason}).`
            : `JNKIE API rejected server credentials (HTTP ${detailRes.status}). Verify JNKIE_API_KEY and rest-api:* scope.`,
        };
      }

      if (detailRes.status === 404) {
        return {
          ok: false,
          status: 400,
          code: 'KEY_NOT_FOUND',
          error: 'Invalid key',
        };
      }

      if (detailRes.rawError || detailRes.status >= 500) {
        return {
          ok: false,
          status: 502,
          code: 'JNKIE_UPSTREAM_ERROR',
          error: detailRes.rawError || 'Unable to reach JNKIE verification service.',
        };
      }

      return {
        ok: false,
        status: 400,
        code: 'KEY_NOT_FOUND',
        error: 'Invalid key',
      };
    },

    async invalidateKey(keyIdOrValue: string): Promise<JnkieMutationResult> {
      if (!getApiKey()) {
        return { ok: true, skipped: true };
      }
      const res = await requestJson('PUT', `/keys/${encodeURIComponent(keyIdOrValue)}`, {
        is_invalidated: true,
      });
      if (!res.ok) {
        return {
          ok: false,
          error: `JNKIE key invalidation failed (HTTP ${res.status}).`,
        };
      }
      return { ok: true };
    },

    async resetKeyHwid(keyIdOrValue: string): Promise<JnkieMutationResult> {
      if (!getApiKey()) {
        return { ok: true, skipped: true };
      }
      const res = await requestJson('POST', `/keys/${encodeURIComponent(keyIdOrValue)}/reset-hwid`);
      if (!res.ok) {
        return {
          ok: false,
          error: `JNKIE HWID reset failed (HTTP ${res.status}).`,
        };
      }
      return { ok: true };
    },
  };
}
