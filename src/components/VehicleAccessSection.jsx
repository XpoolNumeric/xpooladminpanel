import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabaseClient';
import { motion, AnimatePresence } from 'framer-motion';

const { div: MotionDiv } = motion;
import {
    Car,
    AlertTriangle,
    CheckCircle2,
    History,
    RefreshCw,
    Lock,
    ShieldAlert,
    User,
    Clock,
    Loader2,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useStaffAuth } from '../context/StaffAuthContext';
import { formatDate } from '../lib/utils';
import xpoolCarImg from '../assets/vehicles/xpool-car.webp';
import xpoolBikeImg from '../assets/vehicles/xpool-bike.webp';
import xpoolAutoImg from '../assets/vehicles/xpool-auto.webp';

const VEHICLE_CARD_DEFS = [
    {
        vehicle_type: 'car',
        name: 'Car / Cab',
        shortName: 'Car',
        description: 'Sedan, Hatchback & SUV passenger pooling (up to 4 seats).',
        image: xpoolCarImg,
        badgeTone: 'Sedan • SUV • Cab',
    },
    {
        vehicle_type: 'bike',
        name: 'Bike',
        shortName: 'Bike',
        description: 'Quick 2-wheeler pillion commutes (1 pillion passenger).',
        image: xpoolBikeImg,
        badgeTone: '2-Wheeler Pillion',
    },
    {
        vehicle_type: 'auto',
        name: 'Auto',
        shortName: 'Auto',
        description: '3-wheeler passenger auto rides (up to 3 seats).',
        image: xpoolAutoImg,
        badgeTone: '3-Wheeler Auto',
    },
];

const DEFAULT_ROWS = VEHICLE_CARD_DEFS.map((def) => ({
    vehicle_type: def.vehicle_type,
    is_enabled: true,
    updated_at: null,
    updated_by: null,
    updated_by_name: 'Default Configuration',
    updated_by_email: null,
}));

export default function VehicleAccessSection() {
    const { staff, hasPermission } = useStaffAuth();
    const canManage = hasPermission('settings.manage') || staff?.is_super_admin;

    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [updatingType, setUpdatingType] = useState(null);
    const [vehicleRows, setVehicleRows] = useState(DEFAULT_ROWS);
    const [auditLogs, setAuditLogs] = useState([]);
    const [auditLoading, setAuditLoading] = useState(false);

    // Confirmation Dialog State
    const [pendingToggle, setPendingToggle] = useState(null); // { def, nextEnabled, reason }

    const loadVehicleSettings = useCallback(async () => {
        try {
            let rows = null;
            try {
                const rpcRes = await supabase.rpc('get_vehicle_access_settings');
                if (!rpcRes.error && Array.isArray(rpcRes.data) && rpcRes.data.length > 0) {
                    rows = rpcRes.data;
                }
            } catch {
                // Fall back to direct table select
            }

            if (!rows) {
                const { data, error } = await supabase
                    .from('vehicle_access_settings')
                    .select('id, vehicle_type, is_enabled, updated_at, updated_by');
                if (error) throw error;
                rows = data;
            }

            if (Array.isArray(rows) && rows.length > 0) {
                const byType = new Map(rows.map((r) => [String(r.vehicle_type).toLowerCase(), r]));
                setVehicleRows(
                    VEHICLE_CARD_DEFS.map((def) => {
                        const hit = byType.get(def.vehicle_type);
                        return {
                            vehicle_type: def.vehicle_type,
                            is_enabled: hit ? hit.is_enabled !== false : true,
                            updated_at: hit?.updated_at || null,
                            updated_by: hit?.updated_by || null,
                            updated_by_name: hit?.updated_by_name || (hit?.updated_by ? 'Administrator' : 'Default Configuration'),
                            updated_by_email: hit?.updated_by_email || null,
                        };
                    }),
                );
            }
        } catch (err) {
            console.error('[VehicleAccessSection] Load error:', err);
            toast.error('Failed to load vehicle access settings.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    const loadAuditLogs = useCallback(async () => {
        setAuditLoading(true);
        try {
            const { data, error } = await supabase
                .from('vehicle_access_settings_audit')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(12);
            if (!error && Array.isArray(data)) {
                setAuditLogs(data);
            }
        } catch (err) {
            console.warn('[VehicleAccessSection] Audit trail load warning:', err);
        } finally {
            setAuditLoading(false);
        }
    }, []);

    useEffect(() => {
        loadVehicleSettings();
        loadAuditLogs();

        const channel = supabase
            .channel('admin:vehicle_access_settings')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'vehicle_access_settings' },
                () => {
                    loadVehicleSettings();
                    loadAuditLogs();
                },
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [loadVehicleSettings, loadAuditLogs]);

    const handleRequestToggle = (def, currentEnabled) => {
        if (!canManage) {
            toast.error('Access Denied: Authorized settings.manage permission required to modify vehicle access.');
            return;
        }
        if (updatingType) return;

        setPendingToggle({
            def,
            nextEnabled: !currentEnabled,
            reason: '',
        });
    };

    const handleConfirmToggle = async () => {
        if (!pendingToggle || updatingType) return;
        const { def, nextEnabled, reason } = pendingToggle;

        if (!canManage) {
            toast.error('Access Denied: Only authorized administrators can modify vehicle access.');
            setPendingToggle(null);
            return;
        }

        setUpdatingType(def.vehicle_type);
        try {
            const defaultReason = nextEnabled
                ? `Enabled ${def.name} category from Admin Panel`
                : `Disabled ${def.name} category from Admin Panel`;

            const { data, error } = await supabase.rpc('admin_update_vehicle_access', {
                p_vehicle_type: def.vehicle_type,
                p_is_enabled: nextEnabled,
                p_reason: reason.trim() || defaultReason,
            });

            if (error) throw error;

            setVehicleRows((prev) =>
                prev.map((row) =>
                    row.vehicle_type === def.vehicle_type
                        ? {
                            ...row,
                            is_enabled: data?.is_enabled ?? nextEnabled,
                            updated_at: data?.updated_at || new Date().toISOString(),
                            updated_by_name: staff?.name || 'Administrator',
                            updated_by_email: staff?.email || data?.updated_by_email || null,
                        }
                        : row,
                ),
            );

            toast.success(
                nextEnabled
                    ? `${def.name} enabled across XPOOL.`
                    : `${def.name} disabled across XPOOL.`,
            );
            setPendingToggle(null);
            await Promise.all([loadVehicleSettings(), loadAuditLogs()]);
        } catch (err) {
            console.error('[VehicleAccessSection] Toggle failed:', err);
            toast.error(err?.message || `Failed to update ${def.name} status.`);
        } finally {
            setUpdatingType(null);
        }
    };

    const enabledCount = vehicleRows.filter((r) => r.is_enabled).length;

    if (loading) {
        return (
            <div className="flex items-center justify-center p-12 bg-white rounded-3xl border border-gray-100 shadow-sm">
                <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            </div>
        );
    }

    return (
        <div className="space-y-6" data-testid="vehicle-access-management-section">
            {/* ── Header Summary Card ───────────────────────────────────── */}
            <div className="bg-white rounded-3xl border border-amber-200/80 shadow-sm p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-[#FFC107]" />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                            <Car className="w-6 h-6 text-[#0f172a]" />
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-lg font-black text-[#0f172a] tracking-tight">
                                    Vehicle Access Management
                                </h2>
                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FFC107]/20 text-[#0f172a] border border-[#FFC107]/50">
                                    {enabledCount} of 3 Active
                                </span>
                            </div>
                            <p className="text-xs text-gray-500 font-medium mt-1 max-w-2xl">
                                Centrally enable or disable vehicle categories across Passenger and Driver apps.
                                Disabling a category takes effect immediately in real time and enforces backend rejection on new rides, searches, registrations, and bookings.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            setRefreshing(true);
                            loadVehicleSettings();
                            loadAuditLogs();
                        }}
                        disabled={refreshing}
                        className="self-start sm:self-center inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-[#0f172a] text-xs font-bold transition-colors shrink-0"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                </div>

                {!canManage && (
                    <div className="mt-4 flex items-center gap-2.5 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                        <Lock className="w-4 h-4 shrink-0 text-amber-600" />
                        Read-only mode: Your staff role does not hold <code>settings.manage</code> permission. Only authorized administrators can toggle vehicle categories.
                    </div>
                )}

                {enabledCount === 0 && (
                    <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                        <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                        <span>
                            Warning: All three vehicle categories are currently disabled. Passengers will see a temporary unavailability screen and no new trips or bookings can be created until at least one category is re-enabled.
                        </span>
                    </div>
                )}
            </div>

            {/* ── Three Independent Vehicle Control Cards ───────────────── */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {VEHICLE_CARD_DEFS.map((def) => {
                    const row = vehicleRows.find((r) => r.vehicle_type === def.vehicle_type) || {
                        vehicle_type: def.vehicle_type,
                        is_enabled: true,
                    };
                    const isEnabled = row.is_enabled !== false;
                    const isSaving = updatingType === def.vehicle_type;

                    return (
                        <div
                            key={def.vehicle_type}
                            data-testid={`vehicle-access-card-${def.vehicle_type}`}
                            className={`bg-white rounded-3xl border shadow-sm p-5 flex flex-col justify-between transition-all ${
                                isEnabled
                                    ? 'border-gray-200 hover:border-[#FFC107]'
                                    : 'border-rose-200/80 bg-rose-50/20'
                            }`}
                        >
                            <div>
                                {/* Card Top Row: Badge + Status */}
                                <div className="flex items-center justify-between gap-2 mb-4">
                                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-gray-100 text-[#0f172a]">
                                        {def.badgeTone}
                                    </span>
                                    <span
                                        data-testid={`vehicle-status-badge-${def.vehicle_type}`}
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                                            isEnabled
                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                                        }`}
                                    >
                                        <span
                                            className={`w-1.5 h-1.5 rounded-full ${
                                                isEnabled ? 'bg-emerald-500' : 'bg-rose-500'
                                            }`}
                                        />
                                        {isEnabled ? 'Enabled' : 'Disabled'}
                                    </span>
                                </div>

                                {/* Vehicle Illustration */}
                                <div className="w-full h-32 rounded-2xl bg-gradient-to-b from-amber-50/70 to-gray-50/80 border border-gray-100 flex items-center justify-center p-3 mb-4">
                                    <img
                                        src={def.image}
                                        alt={def.name}
                                        className={`max-h-24 w-auto object-contain transition-all duration-300 ${
                                            isEnabled ? '' : 'grayscale opacity-65'
                                        }`}
                                    />
                                </div>

                                {/* Title + Description */}
                                <h3 className="text-lg font-black text-[#0f172a] tracking-tight">
                                    {def.name}
                                </h3>
                                <p className="text-xs text-gray-500 font-medium mt-1 leading-relaxed">
                                    {def.description}
                                </p>
                            </div>

                            <div className="mt-5 pt-4 border-t border-gray-100 space-y-3">
                                {/* Last Updated Metadata */}
                                <div className="flex items-center justify-between text-[11px] text-gray-400 font-medium">
                                    <span className="inline-flex items-center gap-1 truncate max-w-[60%]">
                                        <User className="w-3 h-3 shrink-0" />
                                        <span className="truncate">{row.updated_by_name || 'System'}</span>
                                    </span>
                                    <span className="inline-flex items-center gap-1 shrink-0">
                                        <Clock className="w-3 h-3" />
                                        {row.updated_at ? formatDate(row.updated_at) : 'Default'}
                                    </span>
                                </div>

                                {/* Toggle Action Bar */}
                                <div className="flex items-center justify-between gap-3 bg-gray-50/90 rounded-2xl px-3.5 py-2.5 border border-gray-100">
                                    <span className="text-xs font-bold text-[#0f172a]">
                                        {isEnabled ? 'Available Platform-Wide' : 'Hidden & Blocked'}
                                    </span>

                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={isEnabled}
                                        aria-label={`Toggle ${def.name} availability`}
                                        data-testid={`vehicle-toggle-${def.vehicle_type}`}
                                        disabled={!canManage || isSaving}
                                        onClick={() => handleRequestToggle(def, isEnabled)}
                                        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#FFC107] focus:ring-offset-2 ${
                                            isEnabled ? 'bg-[#FFC107]' : 'bg-gray-300'
                                        } ${(!canManage || isSaving) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                                    >
                                        <span
                                            className={`inline-block h-5 w-5 transform rounded-full bg-[#0f172a] shadow transition-transform ${
                                                isEnabled ? 'translate-x-6' : 'translate-x-1'
                                            }`}
                                        />
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* ── Configuration Status Table + Audit Trail ──────────────── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Summary Matrix Table */}
                <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-5">
                    <div className="flex items-center gap-2 mb-4">
                        <CheckCircle2 className="w-4 h-4 text-amber-500" />
                        <h3 className="text-sm font-extrabold text-[#0f172a]">
                            Live Category Enforcement Matrix
                        </h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-gray-100 text-gray-400 uppercase tracking-wider text-[10px] font-bold">
                                    <th className="pb-2.5">Vehicle</th>
                                    <th className="pb-2.5">Status</th>
                                    <th className="pb-2.5">Enforcement</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {VEHICLE_CARD_DEFS.map((def) => {
                                    const row = vehicleRows.find((r) => r.vehicle_type === def.vehicle_type);
                                    const enabled = row ? row.is_enabled !== false : true;
                                    return (
                                        <tr key={def.vehicle_type}>
                                            <td className="py-3 font-bold text-[#0f172a]">{def.shortName}</td>
                                            <td className="py-3">
                                                <span
                                                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                                        enabled
                                                            ? 'bg-emerald-50 text-emerald-700'
                                                            : 'bg-rose-50 text-rose-700'
                                                    }`}
                                                >
                                                    {enabled ? 'Enabled' : 'Disabled'}
                                                </span>
                                            </td>
                                            <td className="py-3 text-gray-500 font-medium">
                                                {enabled
                                                    ? 'Visible & bookable everywhere'
                                                    : 'Hidden in UI & rejected in API/DB'}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Audit History Card */}
                <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-5">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2">
                            <History className="w-4 h-4 text-amber-500" />
                            <h3 className="text-sm font-extrabold text-[#0f172a]">
                                Recent Vehicle Access Audit Trail
                            </h3>
                        </div>
                        {auditLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />}
                    </div>

                    {auditLogs.length === 0 ? (
                        <p className="text-xs text-gray-400 py-6 text-center font-medium">
                            No vehicle configuration changes recorded yet.
                        </p>
                    ) : (
                        <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                            {auditLogs.map((log) => (
                                <div
                                    key={log.id}
                                    className="flex items-start justify-between gap-3 p-3 rounded-2xl bg-gray-50/80 border border-gray-100 text-xs"
                                >
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="font-extrabold uppercase text-[#0f172a]">
                                                {log.vehicle_type}
                                            </span>
                                            <span
                                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                    log.new_is_enabled
                                                        ? 'bg-emerald-100 text-emerald-800'
                                                        : 'bg-rose-100 text-rose-800'
                                                }`}
                                            >
                                                {log.new_is_enabled ? 'Enabled' : 'Disabled'}
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-gray-500 mt-1 truncate">
                                            {log.reason || 'Updated via Admin Panel'} • {log.operator_email || 'Administrator'}
                                        </p>
                                    </div>
                                    <span className="text-[10px] text-gray-400 font-medium whitespace-nowrap">
                                        {log.created_at ? formatDate(log.created_at) : ''}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* ── Confirmation Dialog ───────────────────────────────────── */}
            <AnimatePresence>
                {pendingToggle && (
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="vehicle-toggle-dialog-title"
                    >
                        <MotionDiv
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-gray-100"
                        >
                            <div className="flex items-start justify-between gap-3 mb-4">
                                <div className="flex items-center gap-3">
                                    <div
                                        className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                                            pendingToggle.nextEnabled
                                                ? 'bg-amber-100 text-[#0f172a]'
                                                : 'bg-rose-100 text-rose-600'
                                        }`}
                                    >
                                        <AlertTriangle className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3
                                            id="vehicle-toggle-dialog-title"
                                            className="text-base font-black text-[#0f172a]"
                                        >
                                            {pendingToggle.nextEnabled
                                                ? `Enable ${pendingToggle.def.name}?`
                                                : `Disable ${pendingToggle.def.name}?`}
                                        </h3>
                                        <p className="text-[11px] font-semibold text-gray-400">
                                            Immediate platform-wide effect
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => !updatingType && setPendingToggle(null)}
                                    className="p-1.5 rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                                    aria-label="Close confirmation dialog"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>

                            <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 text-xs text-[#0f172a] leading-relaxed font-medium mb-4">
                                {pendingToggle.nextEnabled ? (
                                    <>
                                        Re-enabling <strong>{pendingToggle.def.name}</strong> will immediately restore{' '}
                                        <strong>{pendingToggle.def.shortName}</strong> visibility for passenger bookings,
                                        ride search, driver registrations, and ride publishing. Existing driver profiles
                                        under {pendingToggle.def.shortName} will regain normal access automatically.
                                    </>
                                ) : (
                                    <>
                                        <strong>{pendingToggle.def.shortName}</strong> will no longer be available for{' '}
                                        <strong>new passenger bookings</strong> and{' '}
                                        <strong>new driver registrations</strong> or ride creation across XPOOL.
                                        Existing confirmed rides, active bookings, driver profiles, and documents remain safely preserved.
                                    </>
                                )}
                            </div>

                            <div className="mb-5">
                                <label
                                    htmlFor="vehicle-toggle-reason"
                                    className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5"
                                >
                                    Audit Reason (Optional)
                                </label>
                                <input
                                    id="vehicle-toggle-reason"
                                    type="text"
                                    value={pendingToggle.reason}
                                    onChange={(e) =>
                                        setPendingToggle((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                                    }
                                    placeholder={
                                        pendingToggle.nextEnabled
                                            ? `e.g. Restoring ${pendingToggle.def.shortName} operations`
                                            : `e.g. Temporary maintenance for ${pendingToggle.def.shortName}`
                                    }
                                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-[#0f172a] focus:outline-none focus:border-[#FFC107]"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    disabled={Boolean(updatingType)}
                                    onClick={() => setPendingToggle(null)}
                                    className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    data-testid="confirm-vehicle-toggle-btn"
                                    disabled={Boolean(updatingType)}
                                    onClick={handleConfirmToggle}
                                    className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold transition-all shadow-sm ${
                                        pendingToggle.nextEnabled
                                            ? 'bg-[#FFC107] hover:bg-amber-400 text-[#0f172a]'
                                            : 'bg-rose-600 hover:bg-rose-700 text-white'
                                    }`}
                                >
                                    {updatingType && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                    {pendingToggle.nextEnabled
                                        ? `Confirm & Enable ${pendingToggle.def.shortName}`
                                        : `Confirm & Disable ${pendingToggle.def.shortName}`}
                                </button>
                            </div>
                        </MotionDiv>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
