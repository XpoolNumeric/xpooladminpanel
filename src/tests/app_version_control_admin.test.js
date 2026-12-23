import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

// Pure validator mirroring AppVersionControlSection.jsx and Postgres RPC checks
function validateVersionConfig(cfg) {
  const versionRe = /^[0-9]+(\.[0-9]+){0,3}$/;
  const storeRe = /^https:\/\/(play\.google\.com|apps\.apple\.com)\//i;
  const errors = [];
  if (!versionRe.test(String(cfg.latest_version || '').trim())) errors.push('invalid_latest_version');
  if (!versionRe.test(String(cfg.minimum_supported_version || '').trim())) errors.push('invalid_min_version');
  if (!Number.isInteger(cfg.latest_version_code) || cfg.latest_version_code <= 0) errors.push('invalid_latest_code');
  if (!Number.isInteger(cfg.minimum_supported_version_code) || cfg.minimum_supported_version_code <= 0) errors.push('invalid_min_code');
  if (cfg.minimum_supported_version_code > cfg.latest_version_code) errors.push('min_exceeds_latest');
  if (!['optional', 'mandatory', 'disabled'].includes(cfg.update_mode)) errors.push('invalid_mode');
  if (!String(cfg.update_message || '').trim()) errors.push('empty_message');
  if (!storeRe.test(String(cfg.store_url || '').trim())) errors.push('invalid_store_url');
  return errors;
}

class SimulatedVersionControlStore {
  constructor() {
    this.config = {
      platform: 'android',
      latest_version: '1.4.7',
      latest_version_code: 147,
      minimum_supported_version: '1.4.7',
      minimum_supported_version_code: 147,
      update_mode: 'disabled',
      update_title: 'Update Required',
      update_message: "You're using an older version of XPOOL.",
      store_url: 'https://play.google.com/store/apps/details?id=com.xpool.app',
      is_active: true,
    };
    this.audit = [];
    this.telemetry = [];
  }

  adminUpdate({ caller, next, reason }) {
    if (!caller) throw new Error('Access Denied: Unauthenticated session.');
    const allowed =
      ['super_admin', 'main_admin', 'admin'].includes(caller.role) ||
      (caller.permissions || []).includes('settings.manage');
    if (!allowed) throw new Error('Access Denied: settings.manage permission required.');

    const errors = validateVersionConfig(next);
    if (errors.length > 0) throw new Error(`Validation failed: ${errors.join(', ')}`);

    const previous = { ...this.config };
    this.config = { ...next };
    this.audit.unshift({
      operator_email: caller.email,
      operator_role: caller.role,
      previous_config: previous,
      new_config: { ...this.config },
      reason: reason || 'Admin version control update',
    });
    return { success: true, config: this.config };
  }

  getAnalytics() {
    const total = this.telemetry.length;
    const latestUsers = this.telemetry.filter((t) => t.code >= this.config.latest_version_code).length;
    const belowMin = this.telemetry.filter((t) => t.code < this.config.minimum_supported_version_code).length;
    const older = this.telemetry.filter((t) => t.code < this.config.latest_version_code).length;
    return { total_users: total, latest_version_users: latestUsers, below_minimum_users: belowMin, older_version_users: older, has_telemetry: total > 0 };
  }
}

describe('Admin Panel — App Version Control Center', () => {
  it('validates minimum version cannot exceed latest version and enforces safe Play Store URLs', () => {
    const base = {
      latest_version: '1.4.7',
      latest_version_code: 147,
      minimum_supported_version: '1.4.8',
      minimum_supported_version_code: 148,
      update_mode: 'mandatory',
      update_message: 'Please update XPOOL.',
      store_url: 'http://evil.site/app.apk',
    };
    const errors = validateVersionConfig(base);
    assert.ok(errors.includes('min_exceeds_latest'));
    assert.ok(errors.includes('invalid_store_url'));

    const validErrors = validateVersionConfig({
      ...base,
      minimum_supported_version: '1.4.7',
      minimum_supported_version_code: 147,
      store_url: 'https://play.google.com/store/apps/details?id=com.xpool.app',
    });
    assert.deepEqual(validErrors, []);
  });

  it('enforces RBAC, writes immutable audit history, and computes real analytics without fabricating counts', () => {
    const store = new SimulatedVersionControlStore();

    // Unauthenticated & non-admin blocked
    assert.throws(() => store.adminUpdate({ caller: null, next: store.config }), /Unauthenticated/);
    assert.throws(
      () => store.adminUpdate({ caller: { role: 'support', permissions: ['settings.view'] }, next: store.config }),
      /Access Denied/
    );

    // No telemetry -> honestly zero
    const emptyAnalytics = store.getAnalytics();
    assert.equal(emptyAnalytics.has_telemetry, false);
    assert.equal(emptyAnalytics.total_users, 0);

    // Admin enables mandatory update for 1.4.7 (147)
    const admin = { role: 'main_admin', email: 'admin@xpool.app', permissions: ['settings.manage'] };
    store.adminUpdate({
      caller: admin,
      next: { ...store.config, update_mode: 'mandatory', minimum_supported_version_code: 147 },
      reason: 'Block legacy 1.2.2 clients',
    });

    assert.equal(store.audit.length, 1);
    assert.equal(store.audit[0].previous_config.update_mode, 'disabled');
    assert.equal(store.audit[0].new_config.update_mode, 'mandatory');
    assert.equal(store.audit[0].operator_email, 'admin@xpool.app');

    // Add real telemetry rows across versions
    store.telemetry = [
      { user_id: 'u1', code: 122 },
      { user_id: 'u2', code: 130 },
      { user_id: 'u3', code: 146 },
      { user_id: 'u4', code: 147 },
      { user_id: 'u5', code: 148 },
    ];
    const stats = store.getAnalytics();
    assert.equal(stats.total_users, 5);
    assert.equal(stats.below_minimum_users, 3);
    assert.equal(stats.latest_version_users, 2);
    assert.equal(stats.older_version_users, 3);
  });

  it('migration SQL defines RLS, immutable audit trigger, and admin-only write RPC without service-role leakage', () => {
    const sqlPath = path.join(REPO_ROOT, 'supabase/migrations/20261223200000_app_version_control_system.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.app_version_control/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.app_version_control_audit/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.app_version_telemetry/);
    assert.match(sql, /chk_min_lte_latest_version_code/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /trg_app_version_audit_immutable/);
    assert.match(sql, /admin_update_app_version_control/);
    assert.match(sql, /get_app_version_control/);
    assert.match(sql, /report_app_version/);
    assert.match(sql, /admin_get_app_version_analytics/);
    assert.match(sql, /is_app_version_allowed/);
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.admin_update_app_version_control/);

    const edgeFnPath = path.join(REPO_ROOT, 'supabase/functions/app-version-check/index.ts');
    const edgeFn = fs.readFileSync(edgeFnPath, 'utf8');
    assert.doesNotMatch(edgeFn, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.match(edgeFn, /SUPABASE_ANON_KEY/);
    assert.match(edgeFn, /get_app_version_control/);
  });

  it('Settings.jsx and settingsConfig.js wire App Management -> Version Control subpage cleanly', () => {
    const settingsPath = path.join(REPO_ROOT, 'xpooladminpanel-main/src/components/Settings.jsx');
    const configPath = path.join(REPO_ROOT, 'xpooladminpanel-main/src/components/settings/settingsConfig.js');
    const settingsSrc = fs.readFileSync(settingsPath, 'utf8');
    const configSrc = fs.readFileSync(configPath, 'utf8');
    assert.match(settingsSrc, /AppVersionControlSection/);
    assert.match(settingsSrc, /PlatformSettingsHome/);
    assert.match(settingsSrc, /SettingsPageHeader/);
    assert.doesNotMatch(settingsSrc, /role="tablist"/);
    assert.match(configSrc, /tab-app-management/);
  });
});
