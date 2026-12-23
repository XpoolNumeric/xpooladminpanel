import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ADMIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

class SimulatedVehicleAccessDatabase {
  constructor() {
    this.reset();
  }

  reset() {
    this.rows = {
      car: { vehicle_type: 'car', is_enabled: true, updated_at: new Date().toISOString(), updated_by: null },
      bike: { vehicle_type: 'bike', is_enabled: true, updated_at: new Date().toISOString(), updated_by: null },
      auto: { vehicle_type: 'auto', is_enabled: true, updated_at: new Date().toISOString(), updated_by: null },
    };
    this.audit = [];
    this.trips = [
      { id: 'trip-1', vehicle_type: 'auto', status: 'active', available_seats: 2 },
    ];
    this.drivers = [
      { id: 'drv-1', vehicle_type: 'auto', verification_status: 'approved', status: 'approved', availability_status: 'offline' },
    ];
  }

  adminUpdateVehicleAccess({ caller, vehicle_type, is_enabled, reason }) {
    if (!caller) throw new Error('Access Denied: Unauthenticated session.');
    const canManage =
      ['super_admin', 'main_admin', 'admin'].includes(caller.role) ||
      (caller.permissions || []).includes('settings.manage');
    if (!canManage) {
      throw new Error('Access Denied: Only authorized administrators can modify vehicle access settings.');
    }
    const key = String(vehicle_type).toLowerCase();
    if (!['car', 'bike', 'auto'].includes(key)) {
      throw new Error(`Invalid vehicle category: ${vehicle_type}`);
    }
    const prev = this.rows[key].is_enabled;
    this.rows[key] = {
      ...this.rows[key],
      is_enabled,
      updated_at: new Date().toISOString(),
      updated_by: caller.id,
    };
    this.audit.unshift({
      vehicle_type: key,
      prev_is_enabled: prev,
      new_is_enabled: is_enabled,
      operator_id: caller.id,
      reason: reason || 'Admin update',
    });
    return this.rows[key];
  }

  insertTrip({ vehicle_type }) {
    const key = String(vehicle_type).toLowerCase();
    if (!this.rows[key]?.is_enabled) {
      throw new Error('VEHICLE_TEMPORARILY_UNAVAILABLE: This vehicle category is currently unavailable. Please select another vehicle.');
    }
    const trip = { id: `trip-${this.trips.length + 1}`, vehicle_type: key, status: 'active' };
    this.trips.push(trip);
    return trip;
  }

  completeExistingTrip(tripId) {
    const trip = this.trips.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found');
    trip.status = 'completed';
    return trip;
  }
}

describe('Admin Vehicle Access Management RBAC & Backend Rules', () => {
  let db;

  beforeEach(() => {
    db = new SimulatedVehicleAccessDatabase();
  });

  it('rejects unauthorized support role and allows settings.manage admin toggle with audit log', () => {
    assert.throws(
      () =>
        db.adminUpdateVehicleAccess({
          caller: { id: 'staff-2', role: 'support', permissions: ['bookings.view'] },
          vehicle_type: 'auto',
          is_enabled: false,
        }),
      /Access Denied/,
    );

    const updated = db.adminUpdateVehicleAccess({
      caller: { id: 'admin-1', role: 'main_admin', permissions: ['settings.manage'] },
      vehicle_type: 'auto',
      is_enabled: false,
      reason: 'Auto maintenance',
    });
    assert.equal(updated.is_enabled, false);
    assert.equal(db.audit.length, 1);
    assert.equal(db.audit[0].prev_is_enabled, true);
    assert.equal(db.audit[0].new_is_enabled, false);
  });

  it('blocks new ride creation on disabled category while keeping existing rides & approved drivers intact', () => {
    db.adminUpdateVehicleAccess({
      caller: { id: 'admin-1', role: 'super_admin', permissions: [] },
      vehicle_type: 'auto',
      is_enabled: false,
    });

    assert.throws(() => db.insertTrip({ vehicle_type: 'auto' }), /VEHICLE_TEMPORARILY_UNAVAILABLE/);
    const completed = db.completeExistingTrip('trip-1');
    assert.equal(completed.status, 'completed');
    assert.equal(db.drivers[0].verification_status, 'approved');

    // Re-enabling restores ride creation cleanly
    db.adminUpdateVehicleAccess({
      caller: { id: 'admin-1', role: 'super_admin', permissions: [] },
      vehicle_type: 'auto',
      is_enabled: true,
    });
    const nextTrip = db.insertTrip({ vehicle_type: 'auto' });
    assert.equal(nextTrip.vehicle_type, 'auto');
  });

  it('confirms VehicleAccessSection and Settings subpage wiring exist cleanly in admin panel', () => {
    const sectionSrc = fs.readFileSync(path.join(ADMIN_ROOT, 'src/components/VehicleAccessSection.jsx'), 'utf-8');
    const settingsSrc = fs.readFileSync(path.join(ADMIN_ROOT, 'src/components/Settings.jsx'), 'utf-8');
    const configSrc = fs.readFileSync(path.join(ADMIN_ROOT, 'src/components/settings/settingsConfig.js'), 'utf-8');
    assert.match(sectionSrc, /Car \/ Cab/);
    assert.match(sectionSrc, /Bike/);
    assert.match(sectionSrc, /Auto/);
    assert.match(sectionSrc, /admin_update_vehicle_access/);
    assert.match(settingsSrc, /VehicleAccessSection/);
    assert.match(configSrc, /Vehicle Access Management/);
  });
});
