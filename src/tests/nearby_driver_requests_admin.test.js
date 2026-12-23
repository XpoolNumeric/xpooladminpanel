import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ADMIN_SRC = path.resolve(import.meta.dirname, '..');

test('Sidebar includes Passenger Driver Requests navigation item under trips.view RBAC', () => {
  const sidebar = fs.readFileSync(path.join(ADMIN_SRC, 'components', 'Sidebar.jsx'), 'utf8');
  assert.ok(sidebar.includes("label: 'Passenger Driver Requests'"));
  assert.ok(sidebar.includes("path: '/driver-requests'"));
  assert.ok(sidebar.includes("permission: 'trips.view'"));
});

test('App registers /driver-requests PrivateRoute protected by trips.view permission', () => {
  const app = fs.readFileSync(path.join(ADMIN_SRC, 'App.jsx'), 'utf8');
  assert.ok(app.includes('<Route path="/driver-requests"'));
  assert.ok(app.includes('<PrivateRoute requiredPermission="trips.view"><PassengerDriverRequests /></PrivateRoute>'));
});

test('PassengerDriverRequests module enforces human dialer workflow, GPS freshness labels, and contact responses', () => {
  const comp = fs.readFileSync(path.join(ADMIN_SRC, 'components', 'PassengerDriverRequests.jsx'), 'utf8');
  assert.ok(comp.includes('admin_find_nearby_drivers_for_request'));
  assert.ok(comp.includes('Recent GPS'));
  assert.ok(comp.includes('Last Known (Not Live)'));
  assert.ok(comp.includes('tel:${drv.driver_phone}'));
  assert.ok(comp.includes('INTERESTED'));
  assert.ok(comp.includes('NOT_AVAILABLE'));
  assert.ok(comp.includes('NO_RESPONSE'));
  assert.ok(comp.includes('CALL_BACK_LATER'));
  assert.ok(comp.includes("action: 'assign_driver'"));
});

test('Settings and NearbySettingsSection support admin-configurable nearby radius, caps, and expiry', () => {
  const settings = fs.readFileSync(path.join(ADMIN_SRC, 'components', 'Settings.jsx'), 'utf8');
  const settingsConfig = fs.readFileSync(path.join(ADMIN_SRC, 'components', 'settings', 'settingsConfig.js'), 'utf8');
  const nearbySettings = fs.readFileSync(path.join(ADMIN_SRC, 'components', 'NearbySettingsSection.jsx'), 'utf8');
  assert.ok(settings.includes('NearbySettingsSection'));
  assert.ok(settingsConfig.includes('tab-nearby-settings'));
  assert.ok(nearbySettings.includes('admin_update_nearby_settings'));
  assert.ok(nearbySettings.includes("hasPermission('settings.manage')"));
});
