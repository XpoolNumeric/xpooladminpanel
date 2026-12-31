export type BroadcastErrorCategory =
    | 'CONFIG_MISSING'
    | 'AUTH_EXPIRED'
    | 'PERMISSION_DENIED'
    | 'TIMEOUT'
    | 'CORS_OR_NETWORK'
    | 'FUNCTION_UNAVAILABLE'
    | 'INVALID_PAYLOAD'
    | 'DUPLICATE_OR_CONFLICT'
    | 'SERVER_ERROR'
    | 'UNKNOWN';

export interface BroadcastDiagnostic {
    category: BroadcastErrorCategory;
    userMessage: string;
    httpStatus: number | null;
    errorCode: string | null;
    retryable: boolean;
    sanitizedDetail: string;
}

const MAX_DETAIL_LENGTH = 260;

/**
 * Redacts JWTs, Bearer tokens, API keys, and sensitive credential patterns
 * before any diagnostic string is logged or surfaced in the UI.
 */
export function sanitizeDiagnosticText(input: unknown): string {
    const raw = String(input ?? '').trim();
    if (!raw) return '';
    return raw
        .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
        .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[JWT_REDACTED]')
        .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, '[SUPABASE_KEY_REDACTED]')
        .replace(/sk[-_][A-Za-z0-9_-]{12,}/g, '[API_KEY_REDACTED]')
        .replace(/AIza[A-Za-z0-9_-]{20,}/g, '[GOOGLE_KEY_REDACTED]')
        .replace(/"private_key"\s*:\s*"[^"]*"/gi, '"private_key":"[REDACTED]"')
        .replace(/service_role/gi, 'server_role')
        .slice(0, MAX_DETAIL_LENGTH);
}

function readHttpStatus(error: any): number | null {
    const candidate = error?.context?.status ?? error?.status ?? null;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
        ? candidate
        : null;
}

async function readErrorBody(error: any): Promise<{ code: string | null; message: string | null }> {
    const ctx = error?.context;
    if (!ctx) return { code: null, message: null };

    try {
        if (typeof ctx.clone === 'function') {
            const cloned = ctx.clone();
            if (typeof cloned.json === 'function') {
                const json = await cloned.json();
                return {
                    code: typeof json?.error === 'string' ? json.error : null,
                    message: typeof json?.message === 'string' ? json.message : null,
                };
            }
        } else if (typeof ctx.json === 'function') {
            const json = await ctx.json();
            return {
                code: typeof json?.error === 'string' ? json.error : null,
                message: typeof json?.message === 'string' ? json.message : null,
            };
        }
    } catch {
        // Response body may be plain text or already consumed
    }

    try {
        if (typeof ctx.text === 'function') {
            const text = await ctx.text();
            if (text && text.trim()) {
                return { code: null, message: sanitizeDiagnosticText(text) };
            }
        }
    } catch {
        // Ignore unreadable body
    }

    return { code: null, message: null };
}

/**
 * Classifies Supabase Edge Function invocation failures into sanitized,
 * actionable categories so admins never see only the generic
 * "Failed to send a request to the Edge Function" message.
 */
export async function diagnoseBroadcastError(
    error: any,
    data: any,
    options: { fallback?: string; isOffline?: boolean } = {}
): Promise<BroadcastDiagnostic> {
    const fallback = options.fallback || 'Broadcast request failed.';
    const isOffline =
        typeof options.isOffline === 'boolean'
            ? options.isOffline
            : typeof navigator !== 'undefined' && navigator.onLine === false;

    const httpStatus = readHttpStatus(error);
    const dataCode = typeof data?.error === 'string' ? data.error : null;
    const dataMessage = typeof data?.message === 'string' ? data.message : null;
    const body = error ? await readErrorBody(error) : { code: null, message: null };

    const errorCode = dataCode || body.code || null;
    const serverMessage = sanitizeDiagnosticText(dataMessage || body.message || '');
    const rawErrName = String(error?.name || '');
    const underlyingErr = error?.context instanceof Error ? error.context : null;
    const underlyingName = String(underlyingErr?.name || '');
    const rawErrMsg = sanitizeDiagnosticText(
        underlyingErr?.message || error?.message || ''
    );
    const lowerMsg = `${rawErrName} ${underlyingName} ${rawErrMsg} ${errorCode || ''} ${serverMessage}`.toLowerCase();

    // 1. Pre-flight configuration errors thrown before invoke
    if (errorCode === 'CONFIG_MISSING' || lowerMsg.includes('configuration missing') || lowerMsg.includes('vite_supabase_')) {
        return {
            category: 'CONFIG_MISSING',
            userMessage: serverMessage || rawErrMsg || 'Production configuration missing: check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
            httpStatus: null,
            errorCode: 'CONFIG_MISSING',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 2. Timeout / AbortController cancellation
    if (
        underlyingName === 'AbortError' ||
        underlyingName === 'TimeoutError' ||
        rawErrName === 'AbortError' ||
        lowerMsg.includes('timed out') ||
        lowerMsg.includes('aborted')
    ) {
        return {
            category: 'TIMEOUT',
            userMessage: 'Request timed out waiting for the broadcast Edge Function. Check Broadcast History before retrying to avoid duplicate sends.',
            httpStatus,
            errorCode: 'TIMEOUT',
            retryable: true,
            sanitizedDetail: rawErrMsg || 'Request aborted due to timeout',
        };
    }

    // 3. Authentication expired / missing JWT
    if (
        httpStatus === 401 ||
        errorCode === 'UNAUTHORIZED' ||
        errorCode === 'SESSION_EXPIRED' ||
        errorCode === 'AUTH_EXPIRED' ||
        lowerMsg.includes('session has expired') ||
        lowerMsg.includes('jwt expired') ||
        lowerMsg.includes('invalid jwt')
    ) {
        return {
            category: 'AUTH_EXPIRED',
            userMessage: serverMessage
                ? `${serverMessage} (HTTP 401)`
                : 'Your admin session has expired. Please sign in again and retry.',
            httpStatus: httpStatus ?? 401,
            errorCode: errorCode || 'AUTH_EXPIRED',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 4. Explicit RBAC permission denial (HTTP 403 from handler)
    if (
        httpStatus === 403 ||
        errorCode === 'FORBIDDEN' ||
        lowerMsg.includes('insufficient permissions')
    ) {
        const isOriginDenied = lowerMsg.includes('origin not allowed');
        if (isOriginDenied) {
            return {
                category: 'CORS_OR_NETWORK',
                userMessage: 'Origin not allowed by the broadcast Edge Function CORS policy (HTTP 403). Add this deployment origin to Supabase CORS settings and redeploy broadcast-notification.',
                httpStatus: 403,
                errorCode: 'ORIGIN_NOT_ALLOWED',
                retryable: false,
                sanitizedDetail: serverMessage || rawErrMsg,
            };
        }
        return {
            category: 'PERMISSION_DENIED',
            userMessage: serverMessage
                ? `Admin permission denied: ${serverMessage} (HTTP 403)`
                : 'Admin permission denied: notifications.manage access is required. (HTTP 403)',
            httpStatus: 403,
            errorCode: errorCode || 'FORBIDDEN',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 5. Network / CORS / Fetch failure (e.g., Supabase FunctionsFetchError when preflight returns 403 without ACAO)
    if (
        rawErrName === 'FunctionsFetchError' ||
        lowerMsg.includes('failed to send a request to the edge function') ||
        lowerMsg.includes('failed to fetch') ||
        lowerMsg.includes('networkerror') ||
        lowerMsg.includes('load failed')
    ) {
        if (isOffline) {
            return {
                category: 'CORS_OR_NETWORK',
                userMessage: 'No internet connection detected. Reconnect to the network and try again.',
                httpStatus: null,
                errorCode: 'NETWORK_OFFLINE',
                retryable: true,
                sanitizedDetail: rawErrMsg,
            };
        }
        return {
            category: 'CORS_OR_NETWORK',
            userMessage: 'Network/CORS error: could not reach the broadcast-notification Edge Function. Confirm this site origin is allowed by the function CORS policy and that broadcast-notification is deployed to the active Supabase project.',
            httpStatus: null,
            errorCode: 'CORS_OR_NETWORK',
            retryable: false,
            sanitizedDetail: rawErrMsg,
        };
    }

    // 6. Edge Function relay / unavailable (404, 502, 503, 504)
    if (
        rawErrName === 'FunctionsRelayError' ||
        httpStatus === 404 ||
        httpStatus === 502 ||
        httpStatus === 503 ||
        httpStatus === 504
    ) {
        const isNotFound = httpStatus === 404;
        const msg = isNotFound
            ? serverMessage
                ? `${serverMessage} (HTTP 404)`
                : 'Edge Function unavailable (HTTP 404): broadcast-notification is not deployed or the requested record was not found.'
            : `Edge Function temporarily unavailable${httpStatus ? ` (HTTP ${httpStatus})` : ''}. Please retry shortly.`;
        return {
            category: 'FUNCTION_UNAVAILABLE',
            userMessage: msg,
            httpStatus,
            errorCode: errorCode || (isNotFound ? 'NOT_FOUND' : 'FUNCTION_UNAVAILABLE'),
            retryable: !isNotFound,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 7. Duplicate / state conflict (409)
    if (
        httpStatus === 409 ||
        errorCode === 'BROADCAST_ALREADY_PROCESSED' ||
        errorCode === 'INVALID_STATE'
    ) {
        return {
            category: 'DUPLICATE_OR_CONFLICT',
            userMessage: serverMessage
                ? `${serverMessage}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`
                : 'This broadcast cannot be modified because it is already processing or sent.',
            httpStatus: httpStatus ?? 409,
            errorCode: errorCode || 'CONFLICT',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 8. Invalid payload (400)
    if (
        httpStatus === 400 ||
        errorCode?.startsWith('INVALID_') ||
        errorCode?.startsWith('UNTRUSTED_') ||
        errorCode === 'IMAGE_UNREACHABLE'
    ) {
        return {
            category: 'INVALID_PAYLOAD',
            userMessage: serverMessage
                ? `Invalid notification payload: ${serverMessage}${errorCode ? ` (${errorCode})` : ''}`
                : `Invalid notification payload.${httpStatus ? ` (HTTP ${httpStatus})` : ''}`,
            httpStatus: httpStatus ?? 400,
            errorCode: errorCode || 'INVALID_PAYLOAD',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 9. Server-side errors (5xx)
    if (httpStatus !== null && httpStatus >= 500) {
        return {
            category: 'SERVER_ERROR',
            userMessage: serverMessage
                ? `${serverMessage}${errorCode ? ` (${errorCode})` : ''} (HTTP ${httpStatus})`
                : `Broadcast Edge Function encountered a server error (HTTP ${httpStatus}).`,
            httpStatus,
            errorCode: errorCode || 'SERVER_ERROR',
            retryable: false,
            sanitizedDetail: serverMessage || rawErrMsg,
        };
    }

    // 10. Fallback with sanitized context
    const detail = serverMessage || rawErrMsg || fallback;
    return {
        category: 'UNKNOWN',
        userMessage: errorCode ? `${detail} (${errorCode})` : detail,
        httpStatus,
        errorCode,
        retryable: false,
        sanitizedDetail: detail,
    };
}

export class BroadcastClientError extends Error {
    diagnostic: BroadcastDiagnostic;

    constructor(diagnostic: BroadcastDiagnostic) {
        super(diagnostic.userMessage);
        this.name = 'BroadcastClientError';
        this.diagnostic = diagnostic;
    }
}

export function logSanitizedBroadcastError(
    action: string,
    diagnostic: BroadcastDiagnostic,
    extra: { attempt?: number; hasIdempotencyKey?: boolean; durationMs?: number } = {}
): void {
    console.error('[BroadcastDiagnostic]', {
        action,
        category: diagnostic.category,
        httpStatus: diagnostic.httpStatus,
        errorCode: diagnostic.errorCode,
        retryable: diagnostic.retryable,
        detail: sanitizeDiagnosticText(diagnostic.sanitizedDetail),
        origin: typeof window !== 'undefined' ? window.location.origin : 'non-browser',
        ...extra,
    });
}
