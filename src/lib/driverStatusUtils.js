/**
 * Canonical driver verification status and filtering helpers for XPOOL Admin Panel.
 * Ensures frontend counts, tabs, search, vehicle filters, and detail views share
 * one authoritative status derivation (verification_status prioritized over legacy status).
 */

export function resolveDriverVerificationStatus(driver) {
    if (!driver) return 'pending';
    const verif = String(driver.verification_status || '').trim().toLowerCase();
    const legacy = String(driver.status || '').trim().toLowerCase();

    if (verif === 'approved') return 'approved';
    if (verif === 'pending' || verif === 'submitted') return 'pending';
    if (verif === 'rejected') return 'rejected';
    if (verif === 'suspended') return 'suspended';
    if (verif === 'quarantine') return 'quarantine';

    if (['approved', 'online', 'offline', 'busy', 'active', 'on_trip'].includes(legacy)) {
        return 'approved';
    }
    if (legacy === 'pending' || legacy === 'submitted') return 'pending';
    if (legacy === 'rejected') return 'rejected';
    if (legacy === 'suspended') return 'suspended';
    if (legacy === 'quarantine') return 'quarantine';

    return 'pending';
}

export function normalizeVehicleCategory(vehicleType) {
    const raw = String(vehicleType || '').trim().toLowerCase();
    if (!raw) return 'other';
    if (raw.includes('bike') || raw.includes('motor') || raw.includes('scooter') || raw.includes('2w')) {
        return 'bike';
    }
    if (raw.includes('auto') || raw.includes('rickshaw') || raw.includes('3w')) {
        return 'auto';
    }
    if (
        raw.includes('car') ||
        raw.includes('taxi') ||
        raw.includes('sedan') ||
        raw.includes('suv') ||
        raw.includes('hatch') ||
        raw.includes('t-board') ||
        raw.includes('cab')
    ) {
        return 'car';
    }
    return raw;
}

export function matchesVehicleFilter(vehicleType, vehicleFilter) {
    const filter = String(vehicleFilter || 'all').trim().toLowerCase();
    if (!filter || filter === 'all') return true;
    const raw = String(vehicleType || '').trim().toLowerCase();
    return raw === filter || normalizeVehicleCategory(raw) === filter;
}

export function hasSubmittedCoreDocs(driver) {
    if (!driver) return false;
    return Boolean(
        driver.dl_front_url &&
        driver.rc_front_url &&
        driver.aadhaar_pan_front_url &&
        driver.insurance_url
    );
}

export function isResubmittedPendingDriver(driver) {
    if (resolveDriverVerificationStatus(driver) !== 'pending') return false;
    if (driver.rejection_reason || driver.previous_rejection_reason) return true;
    if (driver.resubmitted_at) return true;
    if (driver.updated_at && driver.created_at) {
        const diffMs = new Date(driver.updated_at).getTime() - new Date(driver.created_at).getTime();
        return Number.isFinite(diffMs) && diffMs > 60_000;
    }
    return false;
}

export function filterAndCountDrivers(
    drivers = [],
    { statusFilter = 'all', vehicleFilter = 'all', searchQuery = '' } = {},
) {
    const list = Array.isArray(drivers) ? drivers : [];

    const counts = {
        all: list.length,
        approved: 0,
        pending: 0,
        rejected: 0,
        suspended: 0,
        other: 0,
    };

    for (const driver of list) {
        const st = resolveDriverVerificationStatus(driver);
        if (st === 'approved') counts.approved += 1;
        else if (st === 'pending') counts.pending += 1;
        else if (st === 'rejected') counts.rejected += 1;
        else if (st === 'suspended') counts.suspended += 1;
        else counts.other += 1;
    }

    const q = String(searchQuery || '').toLowerCase().trim();
    const qDigits = q.replace(/\D/g, '');

    const filtered = list
        .filter((d) => {
            const effectiveStatus = resolveDriverVerificationStatus(d);
            if (statusFilter !== 'all' && effectiveStatus !== statusFilter) {
                return false;
            }
            if (!matchesVehicleFilter(d.vehicle_type, vehicleFilter)) {
                return false;
            }
            if (q) {
                const name = String(d.full_name || '').toLowerCase();
                const phone = String(d.phone || d.phone_number || '').toLowerCase();
                const phoneDigits = phone.replace(/\D/g, '');
                const veh = String(d.vehicle_number || '').toLowerCase();
                const email = String(d.email || '').toLowerCase();
                const dl = String(d.dl_number || '').toLowerCase();
                const matchesDigitPhone = Boolean(qDigits && phoneDigits.includes(qDigits));
                if (
                    !name.includes(q) &&
                    !phone.includes(q) &&
                    !matchesDigitPhone &&
                    !veh.includes(q) &&
                    !email.includes(q) &&
                    !dl.includes(q)
                ) {
                    return false;
                }
            }
            return true;
        })
        .sort((a, b) => {
            const timeA = new Date(a.updated_at || a.created_at || 0).getTime();
            const timeB = new Date(b.updated_at || b.created_at || 0).getTime();
            return timeB - timeA;
        });

    return { counts, filteredDrivers: filtered };
}
