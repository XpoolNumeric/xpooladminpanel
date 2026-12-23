import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ADMIN_ROOT, '..');

function loadSharedFcmModule() {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/_shared/fcmRichPush.ts'), 'utf8');
    // Stub Deno/esm.sh imports cleanly for offline unit testing of classification & batch delivery
    const patched = src
        .replace(/import\s+\{[^}]*\}\s+from\s+"https:\/\/esm\.sh\/@supabase\/supabase-js[^"]*";/, 'type SupabaseClient = any;')
        .replace(/import\s+\{[^}]*\}\s+from\s+"\.\/cors\.ts";/, 'const strictCorsHeaders: Record<string, string> = {};')
        .replace(/Deno\.env\.get\(/g, '((k) => globalThis.__TEST_ENV__?.[k])(');

    const { code } = transformSync(patched, { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    const fn = new Function('exports', 'module', code);
    fn(mod.exports, mod);
    return mod.exports;
}

describe('XPOOL Production FCM Delivery, Error Classification & Token Lifecycle Suite', () => {
    it('Classifies 404 UNREGISTERED, INVALID_ARGUMENT payload vs token, QUOTA_EXCEEDED, UNAVAILABLE, and AUTH errors accurately', () => {
        const { classifyFcmError } = loadSharedFcmModule();

        // 1. Exact production error from Broadcast Analytics screenshot
        const unreg = classifyFcmError(
            404,
            JSON.stringify({
                error: {
                    code: 404,
                    message: 'NotRegistered',
                    status: 'NOT_FOUND',
                    details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
                },
            })
        );
        assert.equal(unreg.category, 'UNREGISTERED');
        assert.equal(unreg.shouldDeactivate, true);
        assert.equal(unreg.retryable, false);
        assert.equal(unreg.tokenStatus, 'unregistered');

        // 2. INVALID_ARGUMENT for malformed payload must NOT deactivate valid device token!
        const payloadErr = classifyFcmError(
            400,
            JSON.stringify({
                error: {
                    code: 400,
                    message: 'Message data payload exceeds 4096 bytes limit',
                    status: 'INVALID_ARGUMENT',
                },
            })
        );
        assert.equal(payloadErr.category, 'PAYLOAD_INVALID');
        assert.equal(payloadErr.shouldDeactivate, false);
        assert.equal(payloadErr.retryable, false);

        // 3. INVALID_ARGUMENT confirmed targeting registration token -> deactivate
        const badTokenErr = classifyFcmError(
            400,
            JSON.stringify({
                error: {
                    code: 400,
                    message: 'The registration token is not a valid FCM registration token',
                    status: 'INVALID_ARGUMENT',
                },
            })
        );
        assert.equal(badTokenErr.category, 'INVALID_TOKEN');
        assert.equal(badTokenErr.shouldDeactivate, true);
        assert.equal(badTokenErr.tokenStatus, 'invalid');

        // 4. UNAVAILABLE / QUOTA_EXCEEDED -> transient retryable, keep token active
        const unavail = classifyFcmError(503, JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE' } }));
        assert.equal(unavail.retryable, true);
        assert.equal(unavail.shouldDeactivate, false);

        const quota = classifyFcmError(
            429,
            JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ errorCode: 'QUOTA_EXCEEDED' }] } })
        );
        assert.equal(quota.category, 'QUOTA_EXCEEDED');
        assert.equal(quota.retryable, true);
        assert.equal(quota.shouldDeactivate, false);

        // 5. THIRD_PARTY_AUTH_ERROR -> admin alert, do not deactivate tokens or retry blindly
        const authErr = classifyFcmError(
            401,
            JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', details: [{ errorCode: 'THIRD_PARTY_AUTH_ERROR' }] } })
        );
        assert.equal(authErr.category, 'AUTH_CONFIG_ERROR');
        assert.equal(authErr.adminAlert, true);
        assert.equal(authErr.shouldDeactivate, false);
        assert.equal(authErr.retryable, false);
    });

    it('sendFcmBatch delivers valid tokens, deactivates only UNREGISTERED tokens, isolates partial failures, and queues transient retries cleanly', async () => {
        const { sendFcmBatch } = loadSharedFcmModule();
        const origFetch = globalThis.fetch;

        const rpcCalls = [];
        const mockSupabaseAdmin = {
            rpc: async (name, args) => {
                rpcCalls.push({ name, args });
                return { data: args?.p_entries?.length || 0, error: null };
            },
        };

        globalThis.fetch = async (_url, init) => {
            const payload = JSON.parse(init.body);
            const tok = payload.message.token;
            if (tok === 'tok-valid-1' || tok === 'tok-valid-2') {
                return new Response(JSON.stringify({ name: `projects/xpool/messages/${tok}` }), { status: 200 });
            }
            if (tok === 'tok-dead-unreg') {
                return new Response(
                    JSON.stringify({
                        error: {
                            code: 404,
                            message: 'NotRegistered',
                            status: 'NOT_FOUND',
                            details: [{ errorCode: 'UNREGISTERED' }],
                        },
                    }),
                    { status: 404 }
                );
            }
            if (tok === 'tok-temp-down') {
                return new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE' } }), { status: 503 });
            }
            return new Response('{}', { status: 500 });
        };

        try {
            const summary = await sendFcmBatch({
                supabaseAdmin: mockSupabaseAdmin,
                projectId: 'xpool-prod',
                accessToken: 'test-oauth-token',
                fcmTokens: ['tok-valid-1', 'tok-valid-2', 'tok-dead-unreg', 'tok-temp-down'],
                title: 'Test Campaign',
                body: 'Hello XPOOL',
                channelId: 'xpool_general',
                customData: { category: 'updates' },
                concurrency: 4,
            });

            assert.equal(summary.totalTokens, 4);
            assert.equal(summary.deliveredCount, 2);
            assert.equal(summary.permanentFailedCount, 1);
            assert.equal(summary.retryableFailedCount, 1);
            assert.equal(summary.purgedCount, 1);
            assert.deepEqual(summary.transientFailedTokens, ['tok-temp-down']);

            // Confirm ONLY tok-dead-unreg was deactivated, never valid or transient tokens
            assert.equal(rpcCalls.length, 1);
            assert.equal(rpcCalls[0].name, 'deactivate_invalid_fcm_tokens');
            assert.equal(rpcCalls[0].args.p_entries.length, 1);
            assert.equal(rpcCalls[0].args.p_entries[0].fcm_token, 'tok-dead-unreg');
            assert.equal(rpcCalls[0].args.p_entries[0].token_status, 'unregistered');

            // Confirm human-readable summary has zero raw JSON braces
            assert.ok(summary.humanErrorSummary);
            assert.ok(!summary.humanErrorSummary.includes('{'));
            assert.ok(summary.humanErrorSummary.includes('1 device skipped'));
        } finally {
            globalThis.fetch = origFetch;
        }
    });

    it('SQL migration & Broadcast Console UI enforce active-token filtering, safe ownership transfer, and readable error formatting', () => {
        const sql = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/migrations/20261216110000_fcm_token_lifecycle_and_delivery_analytics.sql'),
            'utf8'
        );
        const ui = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/PushNotifications.tsx'),
            'utf8'
        );

        assert.ok(sql.includes('token_status'));
        assert.ok(sql.includes('deactivate_invalid_fcm_tokens'));
        assert.ok(sql.includes('upsert_fcm_token'));
        assert.ok(sql.includes("t.token_status = 'active'"));
        assert.ok(sql.includes('permanent_failed_count'));
        assert.ok(sql.includes('invalidated_tokens_count'));

        assert.ok(ui.includes('formatHumanDeliveryError'));
        assert.ok(ui.includes('Invalidated Tokens'));
        assert.ok(ui.includes('Retryable Fail'));
        assert.ok(ui.includes('Perm. Failed'));
    });
});
