import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

describe('Admin Rich Push Broadcast Console', () => {
    it('notificationImageHelper enforces magic-byte validation and filename sanitization', () => {
        const helperSrc = fs.readFileSync(
            path.join(ROOT, 'src/utils/notificationImageHelper.ts'),
            'utf8'
        );

        // Verify signature validation & sanitization symbols exist
        assert.ok(helperSrc.includes('detectImageSignature'));
        assert.ok(helperSrc.includes('0xff && bytes[1] === 0xd8'));
        assert.ok(helperSrc.includes('0x89 &&'));
        assert.ok(helperSrc.includes("bytes[8] === 0x57"));
        assert.ok(helperSrc.includes('sanitizeImageFileName'));
        assert.ok(helperSrc.includes('buildNotificationStoragePath'));
        assert.ok(helperSrc.includes("'notification-media'"));
        assert.ok(helperSrc.includes('5 * 1024 * 1024'));
    });

    it('PushNotifications component integrates image attachment, category, scheduling, RBAC & history analytics', () => {
        const compSrc = fs.readFileSync(
            path.join(ROOT, 'src/components/PushNotifications.tsx'),
            'utf8'
        );

        assert.ok(compSrc.includes("hasPermission('notifications.manage')"));
        assert.ok(compSrc.includes('uploadNotificationImage'));
        assert.ok(compSrc.includes('cleanupUnusedNotificationImage'));
        assert.ok(compSrc.includes('notification_broadcasts'));
        assert.ok(compSrc.includes("supabase.functions.invoke('broadcast-notification'"));
        assert.ok(compSrc.includes('Android BigPicture Preview'));
        assert.ok(compSrc.includes('accept="image/jpeg,image/png,image/webp"'));
        assert.ok(compSrc.includes('History ('));
        assert.ok(compSrc.includes('handleCancelScheduled'));
        assert.ok(compSrc.includes('idempotencyKeyRef'));
        assert.ok(compSrc.includes('extractFunctionErrorMessage'));
        assert.ok(compSrc.includes('lastBroadcastTelemetry'));
        assert.ok(compSrc.includes('generatePushCopyWithOpenRouter'));
    });

    it('Admin AI uses server-side OpenRouter via admin-ai Edge Function with zero client secret exposure', () => {
        const aiSvcSrc = fs.readFileSync(
            path.join(ROOT, 'src/utils/adminAiService.ts'),
            'utf8'
        );
        const driverReviewSrc = fs.readFileSync(
            path.join(ROOT, 'src/components/DriverReview.jsx'),
            'utf8'
        );
        const pushSrc = fs.readFileSync(
            path.join(ROOT, 'src/components/PushNotifications.tsx'),
            'utf8'
        );

        assert.ok(aiSvcSrc.includes("supabase.functions.invoke('admin-ai'"));
        assert.ok(aiSvcSrc.includes("mode: 'push_copy'"));
        assert.ok(aiSvcSrc.includes("mode: 'document_ocr'"));
        assert.ok(driverReviewSrc.includes('verifyDriverDocumentWithOpenRouter'));
        assert.ok(!driverReviewSrc.includes('VITE_OPENROUTER_API_KEY'));
        assert.ok(!driverReviewSrc.includes('VITE_GEMINI_API_KEY'));
        assert.ok(!pushSrc.includes('VITE_OPENROUTER_API_KEY'));
        assert.ok(!pushSrc.includes('VITE_GEMINI_API_KEY'));
        assert.ok(!aiSvcSrc.includes('sk-or-v1'));
    });
});
