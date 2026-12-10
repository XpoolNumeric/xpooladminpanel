/**
 * Shared helpers for Admin Panel Trip lifecycle status, filtering,
 * and automatic ETA-based expiration badges.
 */

export const AUTO_CLOSE_BADGE_TEXT = 'Automatically closed — Estimated ride time exceeded';

export function isAutoClosedTrip(trip) {
  if (!trip) return false;
  const method = String(trip.completion_method || '').toUpperCase();
  if (method === 'SYSTEM_AUTO' || method === 'SYSTEM_AUTO_EXPIRED') {
    return true;
  }
  const reason = String(trip.auto_close_reason || '').toLowerCase();
  return reason.includes('estimated ride time exceeded') || reason.includes('automatically closed');
}

export function getAutoClosedBadgeText(trip) {
  return isAutoClosedTrip(trip) ? AUTO_CLOSE_BADGE_TEXT : '';
}

export function isLiveTripStatus(status) {
  const s = String(status || '').toLowerCase();
  return s === 'active' || s === 'full' || s === 'started' || s === 'in_progress';
}

export function matchesTripFilter(trip, filterKey) {
  if (!trip) return false;
  if (!filterKey || filterKey === 'all') return true;
  const status = String(trip.status || '').toLowerCase();

  if (filterKey === 'active') {
    return isLiveTripStatus(status);
  }
  if (filterKey === 'auto_closed') {
    return isAutoClosedTrip(trip);
  }
  if (filterKey === 'requested') {
    return status === 'requested' || status === 'pending';
  }
  return status === filterKey.toLowerCase();
}
