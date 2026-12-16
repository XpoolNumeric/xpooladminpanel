import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    resolveDriverVerificationStatus,
    matchesVehicleFilter,
    isResubmittedPendingDriver,
    filterAndCountDrivers,
} from '../lib/driverStatusUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_ROOT = path.resolve(__dirname, '../..');

describe('Admin Panel Driver Pending Queue & Filter Synchronization', () => {
    it('normalizes decoupled verification_status and legacy status accurately without dropping pending rows', () => {
        // Resubmitted or newly pending record even if legacy status lagged behind
        assert.equal(
            resolveDriverVerificationStatus({ verification_status: 'pending', status: 'rejected' }),
            'pending'
        );
        // Approved operational driver (status synced or online/offline)
        assert.equal(
            resolveDriverVerificationStatus({ verification_status: 'approved', status: 'online' }),
            'approved'
        );
        assert.equal(
            resolveDriverVerificationStatus({ verification_status: null, status: 'offline' }),
            'approved'
        );
        // Rejected driver
        assert.equal(
            resolveDriverVerificationStatus({ verification_status: 'rejected', status: 'rejected' }),
            'rejected'
        );
        // Submitted alias
        assert.equal(
            resolveDriverVerificationStatus({ verification_status: 'submitted', status: 'submitted' }),
            'pending'
        );
    });

    it('matches normalized vehicle categories for Car, Bike, Auto, and All', () => {
        assert.equal(matchesVehicleFilter('Commercial Taxi (T-Board)', 'car'), true);
        assert.equal(matchesVehicleFilter('Sedan', 'car'), true);
        assert.equal(matchesVehicleFilter('Bike', 'bike'), true);
        assert.equal(matchesVehicleFilter('Motorcycle', 'bike'), true);
        assert.equal(matchesVehicleFilter('Auto Rickshaw', 'auto'), true);
        assert.equal(matchesVehicleFilter('Bike', 'car'), false);
        assert.equal(matchesVehicleFilter('anything', 'all'), true);
    });

    it('TEST D: computes consistent counts, orders resubmissions first in Pending Queue, and searches phone/name/vehicle', () => {
        const sampleDrivers = [
            {
                id: 'd1',
                full_name: 'Arul Prakash',
                phone: '+919876543210',
                vehicle_type: 'Commercial Taxi (T-Board)',
                vehicle_number: 'TN01AB1234',
                verification_status: 'pending',
                status: 'pending',
                rejection_reason: 'Updated RC photo',
                created_at: '2026-10-01T10:00:00Z',
                updated_at: '2026-12-14T08:00:00Z',
            },
            {
                id: 'd2',
                full_name: 'Karthik Raja',
                phone: '9123456780',
                vehicle_type: 'Bike',
                vehicle_number: 'TN09XY9999',
                verification_status: 'approved',
                status: 'online',
                created_at: '2026-11-01T10:00:00Z',
                updated_at: '2026-11-05T10:00:00Z',
            },
            {
                id: 'd3',
                full_name: 'Vikram Dev',
                phone: '+919000011111',
                vehicle_type: 'Auto',
                vehicle_number: 'TN10ZZ0001',
                verification_status: 'rejected',
                status: 'rejected',
                created_at: '2026-12-01T10:00:00Z',
                updated_at: '2026-12-01T10:00:00Z',
            },
        ];

        assert.equal(isResubmittedPendingDriver(sampleDrivers[0]), true);
        assert.equal(isResubmittedPendingDriver(sampleDrivers[1]), false);

        const allRes = filterAndCountDrivers(sampleDrivers, { statusFilter: 'all' });
        assert.deepEqual(allRes.counts, { all: 3, approved: 1, pending: 1, rejected: 1, suspended: 0, other: 0 });
        assert.equal(allRes.filteredDrivers.length, 3);
        assert.equal(allRes.filteredDrivers[0].id, 'd1');

        const pendingRes = filterAndCountDrivers(sampleDrivers, { statusFilter: 'pending' });
        assert.equal(pendingRes.filteredDrivers.length, 1);
        assert.equal(pendingRes.filteredDrivers[0].id, 'd1');

        const searchByPhone = filterAndCountDrivers(sampleDrivers, {
            statusFilter: 'all',
            searchQuery: '9876543210',
        });
        assert.equal(searchByPhone.filteredDrivers.length, 1);
        assert.equal(searchByPhone.filteredDrivers[0].id, 'd1');

        const filterCar = filterAndCountDrivers(sampleDrivers, {
            statusFilter: 'pending',
            vehicleFilter: 'car',
        });
        assert.equal(filterCar.filteredDrivers.length, 1);
    });

    it('verifies PendingDrivers.jsx, DriverReview.jsx, and Dashboard.jsx query verification_status and handle errors cleanly', () => {
        const pendingSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/PendingDrivers.jsx'),
            'utf8'
        );
        const reviewSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/DriverReview.jsx'),
            'utf8'
        );
        const dashSrc = fs.readFileSync(
            path.join(ADMIN_ROOT, 'src/components/Dashboard.jsx'),
            'utf8'
        );

        assert.ok(pendingSrc.includes('verification_status'));
        assert.ok(pendingSrc.includes('filterAndCountDrivers'));
        assert.ok(pendingSrc.includes('setFetchError'));
        assert.ok(pendingSrc.includes("statusFilter === 'all'\n                                            ? 'No driver records are currently available.'") || pendingSrc.includes("No driver records are currently available."));
        assert.ok(reviewSrc.includes('resolveDriverVerificationStatus'));
        assert.ok(reviewSrc.includes('Previous Rejection Feedback (Resubmitted)'));
        assert.ok(dashSrc.includes("or('verification_status.eq.approved,status.eq.approved')"));
        assert.ok(dashSrc.includes("useRealtime('drivers'"));
    });
});
