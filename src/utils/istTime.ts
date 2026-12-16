/**
 * Canonical Asia/Kolkata (+05:30) timezone utilities for XPOOL Admin scheduling.
 * Converts admin-selected IST wall-clock date/times strictly to UTC ISO timestamps
 * regardless of the administrator's browser timezone.
 */

export const XPOOL_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Parses an HTML `datetime-local` string ("YYYY-MM-DDTHH:mm") as Asia/Kolkata (+05:30)
 * and returns a canonical UTC ISO-8601 timestamp string.
 */
export function parseIstDateTimeInputToUtcIso(rawInput: string | null | undefined): string | null {
    if (!rawInput || typeof rawInput !== 'string') return null;
    const trimmed = rawInput.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] ? Number(match[6]) : 0;

    if (
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        return null;
    }

    // Construct UTC epoch matching the IST wall-clock fields, verify zero calendar overflow (e.g. Feb 30),
    // then subtract +05:30 to obtain exact UTC epoch.
    const wallUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
    const checkDate = new Date(wallUtcMs);
    if (
        checkDate.getUTCFullYear() !== year ||
        checkDate.getUTCMonth() !== month - 1 ||
        checkDate.getUTCDate() !== day ||
        checkDate.getUTCHours() !== hour ||
        checkDate.getUTCMinutes() !== minute
    ) {
        return null;
    }

    return new Date(wallUtcMs - IST_OFFSET_MS).toISOString();
}

/**
 * Formats an epoch timestamp (ms) in Asia/Kolkata as "YYYY-MM-DDTHH:mm" for `datetime-local`.
 */
export function getIstDateTimeInputValue(offsetMinutes = 0, baseMs = Date.now()): string {
    const shifted = new Date(baseMs + offsetMinutes * 60_000 + IST_OFFSET_MS);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
        shifted.getUTCDate()
    )}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

/**
 * Formats a UTC ISO timestamp cleanly in Asia/Kolkata (IST).
 */
export function formatIstTimestamp(
    iso: string | null | undefined,
    options?: { includeSeconds?: boolean }
): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';

    try {
        const formatted = new Intl.DateTimeFormat('en-IN', {
            timeZone: XPOOL_TIMEZONE,
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            ...(options?.includeSeconds ? { second: '2-digit' } : {}),
            hour12: true,
        }).format(d);
        return `${formatted} IST`;
    } catch {
        return d.toISOString();
    }
}

/**
 * Computes human-readable countdown toward a scheduled UTC timestamp.
 */
export function formatScheduleCountdown(
    iso: string | null | undefined,
    nowMs = Date.now()
): { text: string; isDue: boolean; isOverdue: boolean } {
    if (!iso) return { text: '', isDue: false, isOverdue: false };
    const targetMs = new Date(iso).getTime();
    if (Number.isNaN(targetMs)) return { text: '', isDue: false, isOverdue: false };

    const diffSec = Math.round((targetMs - nowMs) / 1000);
    if (diffSec <= -90) {
        const overdueMin = Math.floor(Math.abs(diffSec) / 60);
        return {
            text: `Overdue ${overdueMin}m`,
            isDue: true,
            isOverdue: true,
        };
    }
    if (diffSec <= 0) {
        return { text: 'Due now', isDue: true, isOverdue: false };
    }
    if (diffSec < 60) {
        return { text: `In ${diffSec}s`, isDue: false, isOverdue: false };
    }
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    if (mins < 60) {
        return { text: `In ${mins}m ${secs}s`, isDue: false, isOverdue: false };
    }
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hrs < 24) {
        return { text: `In ${hrs}h ${remMins}m`, isDue: false, isOverdue: false };
    }
    const days = Math.floor(hrs / 24);
    return { text: `In ${days}d ${hrs % 24}h`, isDue: false, isOverdue: false };
}

export function formatDurationMs(ms: number | null | undefined): string {
    if (ms === null || ms === undefined || Number.isNaN(Number(ms))) return '—';
    const val = Number(ms);
    if (val < 1000) return `${Math.round(val)}ms`;
    return `${(val / 1000).toFixed(1)}s`;
}
