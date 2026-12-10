import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ADMIN_ROOT, '..');

describe('Admin Driver Verification & Trust Intelligence Integration', () => {
    it('SQL migration creates all 7 audit/intelligence tables, immutable trigger, and duplicate RPC', () => {
        const sql = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/migrations/20261210160000_driver_verification_intelligence.sql'),
            'utf8'
        );

        for (const table of [
            'driver_verification_sessions',
            'driver_document_analysis',
            'driver_verification_checks',
            'driver_trust_scores',
            'driver_verification_alerts',
            'driver_verification_history',
            'verification_provider_logs',
        ]) {
            assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`), `Missing table ${table}`);
            assert.ok(sql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${table}`);
        }
        assert.ok(sql.includes('prevent_verification_history_mutation'));
        assert.ok(sql.includes('find_duplicate_driver_doc_matches'));
    });

    it('driver-verification Edge Function enforces operator permissions, explicit consent, and no fake Gov responses', () => {
        const fnSrc = fs.readFileSync(
            path.join(REPO_ROOT, 'supabase/functions/driver-verification/index.ts'),
            'utf8'
        );

        assert.ok(fnSrc.includes('verifyOperatorAccess'));
        assert.ok(fnSrc.includes('CONSENT_REQUIRED'));
        assert.ok(fnSrc.includes('Official Verification Not Connected'));
        assert.ok(fnSrc.includes('find_duplicate_driver_doc_matches'));
        assert.ok(fnSrc.includes('sha256Hex'));
    });

    it('DriverReview and DriverVerificationDashboard expose all admin actions and explicit confirmation', () => {
        const dashSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/verification/DriverVerificationDashboard.jsx'),
            'utf8'
        );
        const reviewSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/DriverReview.jsx'),
            'utf8'
        );

        assert.ok(dashSrc.includes('Official Verification Not Connected'));
        assert.ok(dashSrc.includes('Request Re-upload'));
        assert.ok(dashSrc.includes('Manual Review'));
        assert.ok(dashSrc.includes('PDF Report'));
        assert.ok(dashSrc.includes('Overview & Alerts'));
        assert.ok(dashSrc.includes('Document Intelligence'));
        assert.ok(dashSrc.includes('Cross-Verification'));
        assert.ok(dashSrc.includes('Gov Sources & Audit'));
        assert.ok(dashSrc.includes('cleanFieldValue'));
        assert.ok(dashSrc.includes('Verify Provider'));
        assert.ok(reviewSrc.includes('DriverVerificationDashboard'));
        assert.ok(reviewSrc.includes('rejectionReason'));
        assert.ok(reviewSrc.includes('recordAdminVerificationDecision'));
    });
});
