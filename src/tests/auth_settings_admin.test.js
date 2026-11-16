import test, { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Simulated Centralized Auth Settings Store & RPC Engine
class SimulatedAuthSettingsDatabase {
  constructor() {
    this.reset();
  }

  reset() {
    this.settings = {
      id: 1,
      otp_enabled: true,
      google_enabled: true,
      updated_at: new Date().toISOString(),
      updated_by: '00000000-0000-0000-0000-000000000001',
    };
    this.auditLogs = [];
  }

  // Simulates Postgres CHECK constraint: (otp_enabled OR google_enabled)
  validateDatabaseCheckConstraint(otp_enabled, google_enabled) {
    if (!otp_enabled && !google_enabled) {
      throw new Error('new row for relation "app_auth_settings" violates check constraint "at_least_one_auth_method"');
    }
  }

  // Simulates RPC: public.admin_update_auth_settings
  admin_update_auth_settings({ caller, p_otp_enabled, p_google_enabled, p_reason }) {
    // 1. RBAC authorization
    if (!caller) {
      throw new Error('Access Denied: Unauthenticated session.');
    }

    const isSuperAdmin = ['super_admin', 'main_admin', 'admin'].includes(caller.role);
    const hasManagePerm = isSuperAdmin || (caller.permissions || []).includes('settings.manage');

    if (!hasManagePerm) {
      throw new Error('Access Denied: Only authorized administrators can modify authentication settings.');
    }

    // 2. Mandatory Authentication Rule validation
    if (p_otp_enabled === false && p_google_enabled === false) {
      throw new Error('Safety Restriction: At least one authentication method must remain enabled. Disabling both OTP and Google authentication is prohibited.');
    }

    // 3. Database Check Constraint
    this.validateDatabaseCheckConstraint(p_otp_enabled, p_google_enabled);

    // 4. Capture previous values
    const prevOtp = this.settings.otp_enabled;
    const prevGoogle = this.settings.google_enabled;

    // 5. Apply mutation
    this.settings.otp_enabled = p_otp_enabled;
    this.settings.google_enabled = p_google_enabled;
    this.settings.updated_at = new Date().toISOString();
    this.settings.updated_by = caller.id;

    // 6. Record audit log
    const auditRecord = {
      id: `audit-${Date.now()}-${Math.random()}`,
      operator_id: caller.id,
      operator_email: caller.email,
      operator_role: caller.role,
      prev_otp_enabled: prevOtp,
      prev_google_enabled: prevGoogle,
      new_otp_enabled: p_otp_enabled,
      new_google_enabled: p_google_enabled,
      reason: p_reason || 'Admin toggle update',
      created_at: this.settings.updated_at,
    };
    this.auditLogs.unshift(auditRecord);

    return {
      success: true,
      otp_enabled: this.settings.otp_enabled,
      google_enabled: this.settings.google_enabled,
      updated_at: this.settings.updated_at,
      updated_by: this.settings.updated_by,
      updated_by_email: caller.email,
    };
  }
}

describe('Admin Panel — Centralized Authentication Settings Suite', () => {
  let db;

  beforeEach(() => {
    db = new SimulatedAuthSettingsDatabase();
  });

  // ==========================================================================
  // Test Matrix: All 4 Configurations
  // ==========================================================================
  describe('1. Configuration Combination Matrix', () => {
    const mainAdmin = {
      id: 'admin-uuid-001',
      email: 'admin@xpool.app',
      role: 'main_admin',
      permissions: ['settings.manage'],
    };

    it('Test 1: OTP ON + Google ON (Both methods enabled)', () => {
      const res = db.admin_update_auth_settings({
        caller: mainAdmin,
        p_otp_enabled: true,
        p_google_enabled: true,
        p_reason: 'Enable both methods',
      });

      assert.equal(res.success, true);
      assert.equal(res.otp_enabled, true);
      assert.equal(res.google_enabled, true);
    });

    it('Test 2: OTP ON + Google OFF (OTP only)', () => {
      const res = db.admin_update_auth_settings({
        caller: mainAdmin,
        p_otp_enabled: true,
        p_google_enabled: false,
        p_reason: 'Disable Google for maintenance',
      });

      assert.equal(res.success, true);
      assert.equal(res.otp_enabled, true);
      assert.equal(res.google_enabled, false);
      assert.equal(db.settings.google_enabled, false);
    });

    it('Test 3: OTP OFF + Google ON (Google only)', () => {
      const res = db.admin_update_auth_settings({
        caller: mainAdmin,
        p_otp_enabled: false,
        p_google_enabled: true,
        p_reason: 'Disable OTP due to SMS gateway downtime',
      });

      assert.equal(res.success, true);
      assert.equal(res.otp_enabled, false);
      assert.equal(res.google_enabled, true);
      assert.equal(db.settings.otp_enabled, false);
    });

    it('Test 4: OTP OFF + Google OFF (Strictly Rejected)', () => {
      assert.throws(
        () => {
          db.admin_update_auth_settings({
            caller: mainAdmin,
            p_otp_enabled: false,
            p_google_enabled: false,
            p_reason: 'Attempt invalid disabling of both',
          });
        },
        /Safety Restriction: At least one authentication method must remain enabled/
      );

      // Verify that database state remained unchanged
      assert.equal(db.settings.otp_enabled, true);
      assert.equal(db.settings.google_enabled, true);
    });
  });

  // ==========================================================================
  // 2. Access Control & RBAC Permissions
  // ==========================================================================
  describe('2. RBAC Permissions & Authorization', () => {
    it('Should allow super_admin / main_admin to update settings', () => {
      const superAdmin = { id: 'super-1', email: 'super@xpool.app', role: 'super_admin' };
      const res = db.admin_update_auth_settings({
        caller: superAdmin,
        p_otp_enabled: true,
        p_google_enabled: false,
      });
      assert.equal(res.success, true);
    });

    it('Should reject support staff lacking settings.manage permission', () => {
      const supportUser = {
        id: 'supp-1',
        email: 'support@xpool.app',
        role: 'support',
        permissions: ['dashboard.view', 'users.view', 'trips.view'],
      };

      assert.throws(
        () => {
          db.admin_update_auth_settings({
            caller: supportUser,
            p_otp_enabled: false,
            p_google_enabled: true,
          });
        },
        /Access Denied: Only authorized administrators/
      );
    });

    it('Should reject unauthenticated calls', () => {
      assert.throws(
        () => {
          db.admin_update_auth_settings({
            caller: null,
            p_otp_enabled: true,
            p_google_enabled: true,
          });
        },
        /Access Denied: Unauthenticated session/
      );
    });
  });

  // ==========================================================================
  // 3. Audit Logging
  // ==========================================================================
  describe('3. Audit Logging & State Tracking', () => {
    it('Accurately logs previous state, new state, operator, timestamp, and reason', () => {
      const admin = { id: 'admin-99', email: 'lead.admin@xpool.app', role: 'main_admin' };

      // Transition from [true, true] to [true, false]
      db.admin_update_auth_settings({
        caller: admin,
        p_otp_enabled: true,
        p_google_enabled: false,
        p_reason: 'Scheduled maintenance of OAuth client',
      });

      assert.equal(db.auditLogs.length, 1);
      const log = db.auditLogs[0];
      assert.equal(log.operator_id, 'admin-99');
      assert.equal(log.operator_email, 'lead.admin@xpool.app');
      assert.equal(log.prev_otp_enabled, true);
      assert.equal(log.prev_google_enabled, true);
      assert.equal(log.new_otp_enabled, true);
      assert.equal(log.new_google_enabled, false);
      assert.equal(log.reason, 'Scheduled maintenance of OAuth client');
      assert.ok(log.created_at);
    });
  });
});

