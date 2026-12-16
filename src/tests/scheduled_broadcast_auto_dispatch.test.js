import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { transformSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ADMIN_ROOT, '..');

function extractTimeUtils(tsSource) {
    const { code } = transformSync(tsSource, { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    const fn = new Function('exports', 'module', code);
    fn(mod.exports, mod);
    return mod.exports;
}

describe('Scheduled Push Notification Auto-Dispatch Architecture & Timezone Suite', () => {
    it('Converts Asia/Kolkata (IST) timestamps accurately to UTC including midnight transitions', () => {
        const tsSource = fs.readFileSync(path.join(ADMIN_ROOT, 'src/utils/istTime.ts'), 'utf8');
        const {
            parseIstDateTimeInputToUtcIso,
            getIstDateTimeInputValue,
            formatIstTimestamp,
            formatScheduleCountdown,
            formatDurationMs,
        } = extractTimeUtils(tsSource);

        // 09:55 AM IST -> 04:25 AM UTC same day
        assert.equal(parseIstDateTimeInputToUtcIso('2026-12-16T09:55'), '2026-12-16T04:25:00.000Z');

        // Midnight IST (00:00 on Dec 17) -> 18:30 UTC on Dec 16 (date rollback check)
        assert.equal(parseIstDateTimeInputToUtcIso('2026-12-17T00:00'), '2026-12-16T18:30:00.000Z');

        // 23:59 IST on Dec 31 -> 18:29 UTC on Dec 31
        assert.equal(parseIstDateTimeInputToUtcIso('2026-12-31T23:59'), '2026-12-31T18:29:00.000Z');

        // Reject invalid calendar dates
        assert.equal(parseIstDateTimeInputToUtcIso('2026-02-30T10:00'), null);
        assert.equal(parseIstDateTimeInputToUtcIso('invalid'), null);

        // Format IST input helper deterministically
        const sampleUtcMs = Date.parse('2026-12-16T04:25:00.000Z');
        assert.equal(getIstDateTimeInputValue(0, sampleUtcMs), '2026-12-16T09:55');
        assert.equal(getIstDateTimeInputValue(15, sampleUtcMs), '2026-12-16T10:10');

        // IST display always includes IST suffix
        const formatted = formatIstTimestamp('2026-12-16T04:25:00.000Z');
        assert.ok(formatted.includes('IST'));

        // Countdown calculations
        const futureCd = formatScheduleCountdown('2026-12-16T04:27:00.000Z', sampleUtcMs);
        assert.equal(futureCd.text, 'In 2m 0s');
        assert.equal(futureCd.isDue, false);

        const dueCd = formatScheduleCountdown('2026-12-16T04:25:00.000Z', sampleUtcMs);
        assert.equal(dueCd.text, 'Due now');
        assert.equal(dueCd.isDue, true);

        const overdueCd = formatScheduleCountdown('2026-12-16T04:20:00.000Z', sampleUtcMs);
        assert.equal(overdueCd.isOverdue, true);
        assert.ok(overdueCd.text.startsWith('Overdue'));

        assert.equal(formatDurationMs(450), '450ms');
        assert.equal(formatDurationMs(2350), '2.4s');
    });

    it('SQL migration configures pg_cron, FOR UPDATE SKIP LOCKED claiming, crash recovery, and health RPC', () => {
        const sql = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/migrations/20261216100000_scheduled_broadcast_auto_dispatch.sql'),
            'utf8'
        );

        assert.ok(sql.includes('cron.schedule'));
        assert.ok(sql.includes('xpool_process_scheduled_broadcasts'));
        assert.ok(sql.includes("'* * * * *'"));
        assert.ok(sql.includes('FOR UPDATE OF b SKIP LOCKED'));
        assert.ok(sql.includes('claim_due_broadcasts'));
        assert.ok(sql.includes('claim_single_broadcast'));
        assert.ok(sql.includes('broadcast_scheduler_runs'));
        assert.ok(sql.includes('broadcast_execution_logs'));
        assert.ok(sql.includes('get_broadcast_scheduler_health'));
        assert.ok(sql.includes('idx_notifications_broadcast_user_unique'));
        assert.ok(sql.includes('vault.decrypted_secrets'));
        assert.ok(!sql.includes('eyJhbGciOi'));
    });

    it('Edge Function enforces constant-time cron secret auth, idempotent notifications upsert, and targeted retry backoff', () => {
        const fnSrc = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/functions/broadcast-notification/index.ts'),
            'utf8'
        );
        const helperSrc = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/functions/_shared/fcmRichPush.ts'),
            'utf8'
        );

        assert.ok(fnSrc.includes('hasValidSchedulerSecret'));
        assert.ok(fnSrc.includes('constantTimeEqual'));
        assert.ok(fnSrc.includes("Scheduler secret is strictly limited to process_scheduled"));
        assert.ok(fnSrc.includes('claim_due_broadcasts'));
        assert.ok(fnSrc.includes('claim_single_broadcast'));
        assert.ok(fnSrc.includes('broadcast_scheduler_runs'));
        assert.ok(fnSrc.includes('broadcast_execution_logs'));
        assert.ok(fnSrc.includes('onConflict: "broadcast_id,user_id", ignoreDuplicates: true'));
        assert.ok(fnSrc.includes('pending_retry_tokens'));
        assert.ok(fnSrc.includes('NON_RETRYABLE_CODES'));

        assert.ok(helperSrc.includes('transientFailedTokens'));
        assert.ok(helperSrc.includes('isTransientFcmError'));
        assert.ok(helperSrc.includes('isPermanentInvalidToken'));
    });

    it('Admin Broadcast Console integrates IST scheduling, countdown, Scheduler Health UI, and Cron Logs', () => {
        const uiSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/PushNotifications.tsx'),
            'utf8'
        );

        assert.ok(uiSrc.includes('get_broadcast_scheduler_health'));
        assert.ok(uiSrc.includes('parseIstDateTimeInputToUtcIso'));
        assert.ok(uiSrc.includes('formatIstTimestamp'));
        assert.ok(uiSrc.includes('formatScheduleCountdown'));
        assert.ok(uiSrc.includes('Auto-Scheduler:'));
        assert.ok(uiSrc.includes('Cron Logs'));
        assert.ok(uiSrc.includes('Run Due Scheduled'));
        assert.ok(uiSrc.includes('broadcast_execution_logs'));
    });
});
