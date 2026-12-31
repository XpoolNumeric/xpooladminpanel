import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ADMIN_ROOT, '..');

function loadTsModule(filePath) {
    const src = fs.readFileSync(filePath, 'utf8');
    const { code } = transformSync(src, { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    const fn = new Function('exports', 'module', code);
    fn(mod.exports, mod);
    return mod.exports;
}

describe('Broadcast Console CORS Policy & Error Diagnostics', () => {
    it('allows exact Vercel production & localhost origins while strictly rejecting untrusted origins', () => {
        const corsMod = loadTsModule(path.join(REPO_ROOT, 'supabase/functions/_shared/cors.ts'));

        // Production Vercel Admin Panel origin
        assert.equal(corsMod.isAllowedOrigin('https://xpooladminpanel.vercel.app'), true);
        const vercelPreflight = corsMod.handleCorsPreflight(
            new Request('https://example.supabase.co/functions/v1/broadcast-notification', {
                method: 'OPTIONS',
                headers: {
                    Origin: 'https://xpooladminpanel.vercel.app',
                    'Access-Control-Request-Method': 'POST',
                    'Access-Control-Request-Headers': 'authorization, x-client-info, apikey, content-type',
                },
            })
        );
        assert.equal(vercelPreflight.status, 200);
        assert.equal(vercelPreflight.headers.get('Access-Control-Allow-Origin'), 'https://xpooladminpanel.vercel.app');
        assert.equal(vercelPreflight.headers.get('Access-Control-Allow-Credentials'), 'true');
        assert.equal(vercelPreflight.headers.get('Vary'), 'Origin');

        // Existing custom domains & localhost dev remain allowed
        assert.equal(corsMod.isAllowedOrigin('https://admin.xpool.co.in'), true);
        assert.equal(corsMod.isAllowedOrigin('https://www.xpool.co.in'), true);
        assert.equal(corsMod.isAllowedOrigin('http://localhost:5173'), true);
        assert.equal(corsMod.isAllowedOrigin('http://localhost:5174'), true);

        // Untrusted origins — including unrelated vercel.app apps — must stay blocked (no wildcard!)
        for (const badOrigin of [
            'https://evil.vercel.app',
            'https://xpool-admin.vercel.app',
            'https://evil-attacker.invalid',
            'null',
        ]) {
            assert.equal(corsMod.isAllowedOrigin(badOrigin), false, `Expected ${badOrigin} to be rejected`);
            const badReq = new Request('https://example.supabase.co/functions/v1/broadcast-notification', {
                method: 'OPTIONS',
                headers: { Origin: badOrigin },
            });
            const res = corsMod.handleCorsPreflight(badReq);
            assert.equal(res.status, 403);
            assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
            assert.equal(corsMod.getCorsHeaders(badReq)['Access-Control-Allow-Origin'], undefined);
        }
    });

    it('classifies CORS/network, auth, RBAC, timeout, unavailable, payload, conflict, and config failures cleanly', async () => {
        const { diagnoseBroadcastError, sanitizeDiagnosticText } = loadTsModule(
            path.join(ADMIN_ROOT, 'src/utils/broadcastDiagnostics.ts')
        );

        const corsErr = await diagnoseBroadcastError(
            {
                name: 'FunctionsFetchError',
                message: 'Failed to send a request to the Edge Function',
                context: new TypeError('Failed to fetch'),
            },
            null,
            { isOffline: false }
        );
        assert.equal(corsErr.category, 'CORS_OR_NETWORK');
        assert.equal(corsErr.retryable, false);
        assert.match(corsErr.userMessage, /CORS/i);

        const offlineErr = await diagnoseBroadcastError(
            {
                name: 'FunctionsFetchError',
                message: 'Failed to send a request to the Edge Function',
                context: new TypeError('Failed to fetch'),
            },
            null,
            { isOffline: true }
        );
        assert.equal(offlineErr.category, 'CORS_OR_NETWORK');
        assert.equal(offlineErr.errorCode, 'NETWORK_OFFLINE');
        assert.equal(offlineErr.retryable, true);

        const origin403 = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response(JSON.stringify({ error: 'Origin not allowed' }), { status: 403 }),
            },
            null
        );
        assert.equal(origin403.category, 'CORS_OR_NETWORK');
        assert.equal(origin403.errorCode, 'ORIGIN_NOT_ALLOWED');
        assert.equal(origin403.httpStatus, 403);

        const rbac403 = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response(
                    JSON.stringify({ success: false, error: 'FORBIDDEN', message: 'Insufficient permissions.' }),
                    { status: 403 }
                ),
            },
            null
        );
        assert.equal(rbac403.category, 'PERMISSION_DENIED');
        assert.equal(rbac403.httpStatus, 403);
        assert.match(rbac403.userMessage, /Admin permission denied/i);

        const auth401 = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response(
                    JSON.stringify({ success: false, error: 'SESSION_EXPIRED', message: 'Your admin session has expired.' }),
                    { status: 401 }
                ),
            },
            null
        );
        assert.equal(auth401.category, 'AUTH_EXPIRED');
        assert.equal(auth401.httpStatus, 401);

        const timeoutErr = await diagnoseBroadcastError(
            {
                name: 'FunctionsFetchError',
                message: 'Failed to send a request to the Edge Function',
                context: Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }),
            },
            null
        );
        assert.equal(timeoutErr.category, 'TIMEOUT');
        assert.equal(timeoutErr.errorCode, 'TIMEOUT');

        const unavailable503 = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response('Service Unavailable', { status: 503 }),
            },
            null
        );
        assert.equal(unavailable503.category, 'FUNCTION_UNAVAILABLE');
        assert.equal(unavailable503.retryable, true);

        const badPayload = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response(
                    JSON.stringify({ success: false, error: 'INVALID_NOTIFICATION_PAYLOAD', message: 'Title is required.' }),
                    { status: 400 }
                ),
            },
            null
        );
        assert.equal(badPayload.category, 'INVALID_PAYLOAD');
        assert.equal(badPayload.httpStatus, 400);

        const conflict409 = await diagnoseBroadcastError(
            {
                name: 'FunctionsHttpError',
                context: new Response(
                    JSON.stringify({ success: false, error: 'BROADCAST_ALREADY_PROCESSED', message: 'Broadcast is already sent.' }),
                    { status: 409 }
                ),
            },
            null
        );
        assert.equal(conflict409.category, 'DUPLICATE_OR_CONFLICT');
        assert.equal(conflict409.httpStatus, 409);

        const configMissing = await diagnoseBroadcastError(
            { name: 'ConfigError', message: 'Production configuration missing: VITE_SUPABASE_URL is not configured.' },
            { error: 'CONFIG_MISSING', message: 'Production configuration missing: VITE_SUPABASE_URL is not configured.' }
        );
        assert.equal(configMissing.category, 'CONFIG_MISSING');

        // Verify sensitive credential redaction
        const redacted = sanitizeDiagnosticText(
            'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk12345 service_role AIzaSyDummyKeyValue1234567890'
        );
        assert.ok(!redacted.includes('eyJhbGci'));
        assert.ok(!redacted.includes('service_role'));
        assert.ok(!redacted.includes('AIzaSy'));
        assert.ok(redacted.includes('[REDACTED]'));
    });

    it('wires session check, explicit Authorization header, timeout, and race-safe idempotency across frontend and Edge Function', () => {
        const ui = fs.readFileSync(path.join(ADMIN_ROOT, 'src/components/PushNotifications.tsx'), 'utf8');
        assert.ok(ui.includes('invokeBroadcastFunction'));
        assert.ok(ui.includes('getSupabaseConfigError'));
        assert.ok(ui.includes('supabase.auth.refreshSession'));
        assert.ok(ui.includes('Authorization: `Bearer ${accessToken}`'));
        assert.ok(ui.includes('timeout: timeoutMs'));
        assert.ok(ui.includes('logSanitizedBroadcastError'));

        const fn = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/broadcast-notification/index.ts'), 'utf8');
        assert.ok(fn.includes('createErr?.code === "23505"'));
        assert.ok(fn.includes('deduplicated: true'));
    });
});
