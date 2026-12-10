import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(ADMIN_ROOT, '..');

function readText(relPathFromRepo) {
    return fs.readFileSync(path.join(REPO_ROOT, relPathFromRepo), 'utf8');
}

test('SQL migration provisions private bucket, status checks, and immutable export audit logs', () => {
    const sql = readText('supabase/migrations/20261210170000_driver_data_exports_and_deletion.sql');

    assert.match(sql, /'driver-data-exports'/);
    assert.match(sql, /false,\s*\n\s*209715200/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.driver_data_exports/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.driver_export_audit_logs/);
    assert.match(sql, /prevent_export_audit_mutation/);

    for (const status of [
        'GENERATING',
        'READY',
        'DOWNLOAD_PENDING',
        'DOWNLOADED',
        'DELETION_PENDING',
        'PARTIALLY_DELETED',
        'DELETED',
        'FAILED',
    ]) {
        assert.ok(sql.includes(`'${status}'`), `Expected export status ${status} in SQL migration`);
    }

    for (const delStatus of ['NONE', 'DELETION_PENDING', 'QUARANTINED', 'PARTIALLY_DELETED', 'DELETED', 'FAILED']) {
        assert.ok(sql.includes(`'${delStatus}'`), `Expected deletion status ${delStatus} in SQL migration`);
    }
});

test('driver-data-export Edge Function enforces RBAC, integrity validation, download confirmation gate, and quarantine backup', () => {
    const edgeFn = readText('supabase/functions/driver-data-export/index.ts');

    assert.match(edgeFn, /verifyExportAccess/);
    assert.match(edgeFn, /proofs\.manage/);
    assert.match(edgeFn, /proofs\.view/);
    assert.match(edgeFn, /idempotency_key/);
    assert.match(edgeFn, /validateZipArchiveIntegrity/);
    assert.match(edgeFn, /sha256Hex/);
    assert.match(edgeFn, /explicitConfirm !== true/);
    assert.match(edgeFn, /!expRow\.downloaded_at/);
    assert.match(edgeFn, /quarantine\//);
    assert.match(edgeFn, /PROOF_URL_COLUMNS_TO_CLEAR/);
    assert.match(edgeFn, /permanentConfirm !== "DELETE PERMANENTLY"/);
});

test('Admin frontend never bundles service_role credentials and exposes complete Export & Deletion workflows', () => {
    const serviceSrc = readText('xpooladminpanel-main/src/utils/driverExportService.ts');
    const panelSrc = readText('xpooladminpanel-main/src/components/verification/DriverDataExportPanel.jsx');
    const allExportsSrc = readText('xpooladminpanel-main/src/components/verification/AllDriverExports.jsx');
    const driverReviewSrc = readText('xpooladminpanel-main/src/components/DriverReview.jsx');
    const sidebarSrc = readText('xpooladminpanel-main/src/components/Sidebar.jsx');
    const appSrc = readText('xpooladminpanel-main/src/App.jsx');

    // Security invariant: no service role or Supabase management secrets in client bundle
    for (const code of [serviceSrc, panelSrc, allExportsSrc]) {
        assert.ok(!code.includes('SUPABASE_SERVICE_ROLE_KEY'), 'Frontend must never reference service role key');
        assert.ok(!code.includes('sbp_'), 'Frontend must never embed Supabase personal access tokens');
    }

    // Export modal progress steps and options
    assert.match(panelSrc, /Collecting driver information/);
    assert.match(panelSrc, /Fetching uploaded proofs/);
    assert.match(panelSrc, /Organizing documents/);
    assert.match(panelSrc, /Generating TEXT report/);
    assert.match(panelSrc, /Creating ZIP archive/);
    assert.match(panelSrc, /Validating ZIP integrity/);
    assert.match(panelSrc, /Preparing download/);
    assert.match(panelSrc, /Generate & Download ZIP/);

    // Explicit deletion and permanent purge confirmations
    assert.match(panelSrc, /Delete Original Proofs After Export/);
    assert.match(panelSrc, /I confirm I have downloaded, opened, and verified/);
    assert.match(panelSrc, /DELETE PERMANENTLY/);
    assert.match(panelSrc, /Quarantine Protection/);
    assert.match(panelSrc, /Record Preservation/);

    // Reliable blob download confirmation before marking downloaded
    assert.match(serviceSrc, /downloadExportArchiveWithConfirmation/);
    assert.match(serviceSrc, /confirmExportDownload/);

    // DriverReview integration & global /driver-exports RBAC route
    assert.match(driverReviewSrc, /Download All Data &amp; Proofs/);
    assert.match(driverReviewSrc, /<DriverDataExportPanel/);
    assert.match(sidebarSrc, /Driver Export History/);
    assert.match(sidebarSrc, /\/driver-exports/);
    assert.match(appSrc, /path="\/driver-exports"/);
    assert.match(appSrc, /requiredPermission="proofs\.view"/);
});
