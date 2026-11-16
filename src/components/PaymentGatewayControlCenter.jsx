import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../supabaseClient';
import { motion, AnimatePresence } from 'framer-motion';
import {
    CreditCard, ShieldCheck, RefreshCw, AlertTriangle, CheckCircle2,
    Clock, ArrowRight, Shield, Lock, Layers, AlertCircle, Info,
    Check, X, ChevronRight, Activity, ToggleLeft, ToggleRight, Sparkles
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useStaffAuth } from '../context/StaffAuthContext';

const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    try {
        return new Date(dateStr).toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch {
        return dateStr;
    }
};

export default function PaymentGatewayControlCenter({ onSettingsChange }) {
    const { staff, hasPermission } = useStaffAuth();
    const canManage = hasPermission('settings.manage') || staff?.is_super_admin;

    const [loading, setLoading] = useState(true);
    const [updating, setUpdating] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [auditLoading, setAuditLoading] = useState(false);

    // Keep latest onSettingsChange in a ref to avoid circular dependency re-render loops
    const onSettingsChangeRef = useRef(onSettingsChange);
    useEffect(() => {
        onSettingsChangeRef.current = onSettingsChange;
    }, [onSettingsChange]);

    // Active Settings State (mirrors public.app_payment_settings)
    const [settings, setSettings] = useState({
        active_gateway: 'razorpay',
        razorpay_enabled: true,
        cashfree_enabled: false,
        razorpay_environment: 'test',
        cashfree_environment: 'sandbox',
        updated_at: null,
        updated_by: null,
    });

    // Audit History (mirrors public.app_payment_settings_audit)
    const [auditLogs, setAuditLogs] = useState([]);
    const [auditPage, setAuditPage] = useState(1);
    const [totalAuditCount, setTotalAuditCount] = useState(0);
    const AUDIT_PAGE_SIZE = 5;

    // Confirmation Modal State
    const [confirmModal, setConfirmModal] = useState({
        isOpen: false,
        type: 'switch_gateway', // 'switch_gateway' | 'toggle_gateway'
        targetGateway: null,
        targetEnabled: null,
        reason: '',
    });

    // ─── 1. FETCH PAYMENT SETTINGS ──────────────────────────────────────────
    // Internal read operation: never trigger external onSettingsChange on query
    const fetchSettings = useCallback(async () => {
        try {
            const { data, error } = await supabase
                .from('app_payment_settings')
                .select('*')
                .eq('id', 1)
                .maybeSingle();

            if (error) throw error;

            if (data) {
                const loaded = {
                    active_gateway: data.active_gateway || 'razorpay',
                    razorpay_enabled: data.razorpay_enabled !== false,
                    cashfree_enabled: data.cashfree_enabled === true,
                    razorpay_environment: data.razorpay_environment || 'test',
                    cashfree_environment: 'sandbox', // Strictly sandbox in Phase 5
                    updated_at: data.updated_at,
                    updated_by: data.updated_by
                };
                setSettings(loaded);
            }
        } catch (err) {
            console.error('[PaymentGatewayControl] Failed to fetch settings:', err);
            toast.error('Failed to load payment gateway settings: ' + (err.message || 'Unknown error'));
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    // ─── 2. FETCH AUDIT HISTORY ─────────────────────────────────────────────
    const fetchAuditHistory = useCallback(async () => {
        setAuditLoading(true);
        try {
            const from = (auditPage - 1) * AUDIT_PAGE_SIZE;
            const to = from + AUDIT_PAGE_SIZE - 1;

            const { data, error, count } = await supabase
                .from('app_payment_settings_audit')
                .select('*', { count: 'exact' })
                .order('created_at', { ascending: false })
                .range(from, to);

            if (!error && data) {
                setAuditLogs(data);
                if (count !== null) setTotalAuditCount(count);
            }
        } catch (err) {
            console.warn('[PaymentGatewayControl] Could not fetch audit history:', err);
        } finally {
            setAuditLoading(false);
        }
    }, [auditPage]);

    // Initial load for settings (runs once on mount)
    useEffect(() => {
        fetchSettings();
    }, [fetchSettings]);

    // Fetch audit history on mount and when pagination page changes
    useEffect(() => {
        fetchAuditHistory();
    }, [fetchAuditHistory]);

    // Manual Refresh
    const handleRefresh = async () => {
        setRefreshing(true);
        await Promise.all([fetchSettings(), fetchAuditHistory()]);
        toast.success('Gateway settings refreshed');
    };

    // ─── 3. VALIDATION RULES (Pre-flight client checks) ─────────────────────
    const validateProposedChange = ({ proposedActive, proposedRzpEnabled, proposedCfEnabled }) => {
        // Rule 1 & 4: Active gateway must be enabled
        if (proposedActive === 'razorpay' && !proposedRzpEnabled) {
            return 'Cannot set Razorpay as the active gateway while it is disabled.';
        }
        if (proposedActive === 'cashfree' && !proposedCfEnabled) {
            return 'Cannot set Cashfree as the active gateway while it is disabled.';
        }

        // Rule 2: Both gateways cannot be disabled
        if (!proposedRzpEnabled && !proposedCfEnabled) {
            return 'Both payment gateways cannot be disabled simultaneously. At least one enabled gateway is required.';
        }

        // Rule 3: Disabling active gateway requires selecting another enabled gateway
        if (settings.active_gateway === 'razorpay' && !proposedRzpEnabled && proposedActive === 'razorpay') {
            return 'Cannot disable Razorpay while it is the active gateway. Switch active gateway to Cashfree first.';
        }
        if (settings.active_gateway === 'cashfree' && !proposedCfEnabled && proposedActive === 'cashfree') {
            return 'Cannot disable Cashfree while it is the active gateway. Switch active gateway to Razorpay first.';
        }

        return null;
    };

    // ─── 4. INITIATE SWITCH MODAL ───────────────────────────────────────────
    const handleInitiateSwitch = (targetGateway) => {
        if (!canManage) {
            toast.error('Permission denied: You need "settings.manage" permission to change gateway settings.');
            return;
        }

        if (targetGateway === settings.active_gateway) {
            return; // Already active
        }

        // Validate target is enabled
        const isTargetEnabled = targetGateway === 'razorpay' ? settings.razorpay_enabled : settings.cashfree_enabled;
        if (!isTargetEnabled) {
            toast.error(`Cannot activate ${targetGateway === 'cashfree' ? 'Cashfree' : 'Razorpay'} because it is currently disabled. Enable it first.`);
            return;
        }

        const validationError = validateProposedChange({
            proposedActive: targetGateway,
            proposedRzpEnabled: settings.razorpay_enabled,
            proposedCfEnabled: settings.cashfree_enabled
        });

        if (validationError) {
            toast.error(validationError);
            return;
        }

        setConfirmModal({
            isOpen: true,
            type: 'switch_gateway',
            targetGateway,
            targetEnabled: null,
            reason: ''
        });
    };

    // ─── 5. INITIATE TOGGLE MODAL ───────────────────────────────────────────
    const handleInitiateToggle = (gatewayName, newEnabledState) => {
        if (!canManage) {
            toast.error('Permission denied: You need "settings.manage" permission to change gateway settings.');
            return;
        }

        const proposedRzpEnabled = gatewayName === 'razorpay' ? newEnabledState : settings.razorpay_enabled;
        const proposedCfEnabled = gatewayName === 'cashfree' ? newEnabledState : settings.cashfree_enabled;

        const validationError = validateProposedChange({
            proposedActive: settings.active_gateway,
            proposedRzpEnabled,
            proposedCfEnabled
        });

        if (validationError) {
            toast.error(validationError);
            return;
        }

        setConfirmModal({
            isOpen: true,
            type: 'toggle_gateway',
            targetGateway: gatewayName,
            targetEnabled: newEnabledState,
            reason: ''
        });
    };

    // ─── 6. EXECUTE RPC SETTINGS UPDATE ─────────────────────────────────────
    const handleConfirmUpdate = async () => {
        setUpdating(true);
        try {
            let proposedActive = settings.active_gateway;
            let proposedRzpEnabled = settings.razorpay_enabled;
            let proposedCfEnabled = settings.cashfree_enabled;

            if (confirmModal.type === 'switch_gateway') {
                proposedActive = confirmModal.targetGateway;
            } else if (confirmModal.type === 'toggle_gateway') {
                if (confirmModal.targetGateway === 'razorpay') {
                    proposedRzpEnabled = confirmModal.targetEnabled;
                } else if (confirmModal.targetGateway === 'cashfree') {
                    proposedCfEnabled = confirmModal.targetEnabled;
                }
            }

            // Server-authoritative RPC invocation with strict parameters
            const { data, error } = await supabase.rpc('admin_update_payment_settings', {
                p_active_gateway: proposedActive,
                p_razorpay_enabled: proposedRzpEnabled,
                p_cashfree_enabled: proposedCfEnabled,
                p_razorpay_environment: settings.razorpay_environment,
                p_cashfree_environment: 'sandbox', // Strictly enforced sandbox in Phase 5
                p_reason: confirmModal.reason?.trim() || null,
                p_ip_address: null
            });

            if (error) {
                throw error;
            }

            if (!data?.success) {
                throw new Error(data?.message || 'Gateway update failed on server');
            }

            toast.success(data.message || 'Payment gateway configuration updated successfully!');

            // Close modal & reload state
            setConfirmModal({ isOpen: false, type: 'switch_gateway', targetGateway: null, targetEnabled: null, reason: '' });
            await Promise.all([fetchSettings(), fetchAuditHistory()]);

            if (typeof onSettingsChangeRef.current === 'function') {
                onSettingsChangeRef.current({
                    active_gateway: proposedActive,
                    razorpay_enabled: proposedRzpEnabled,
                    cashfree_enabled: proposedCfEnabled,
                    razorpay_environment: settings.razorpay_environment,
                    cashfree_environment: 'sandbox'
                });
            }

        } catch (err) {
            console.error('[PaymentGatewayControl] RPC error:', err);
            const msg = err.message || 'Failed to update payment settings';
            toast.error(msg);
        } finally {
            setUpdating(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* ═══ 1. GATEWAY CONTROL BANNER & ACTIVE ROUTE SUMMARY ═══ */}
            <div className="bg-gradient-to-br from-gray-900 via-slate-900 to-gray-950 rounded-3xl p-6 text-white border border-gray-800 shadow-xl relative overflow-hidden">
                <div className="absolute top-0 right-0 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
                <div className="absolute bottom-0 left-0 w-80 h-80 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
                    <div>
                        <div className="flex items-center gap-3 mb-2">
                            <div className="p-2.5 bg-gradient-to-br from-amber-400 to-orange-500 rounded-2xl text-white shadow-lg shadow-amber-500/20">
                                <CreditCard size={22} />
                            </div>
                            <div>
                                <h2 className="text-xl font-black tracking-tight flex items-center gap-2">
                                    <span>Payment Gateway Control Center</span>
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                        LIVE SYSTEM
                                    </span>
                                </h2>
                                <p className="text-xs text-gray-400 font-medium">
                                    Multi-gateway routing, provider isolation & server-authoritative ledger control
                                </p>
                            </div>
                        </div>

                        {/* Status Pills */}
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-300 mt-4">
                            <span className="px-3 py-1 rounded-xl bg-gray-800/90 border border-gray-700/70 font-semibold flex items-center gap-1.5">
                                <Activity size={13} className="text-amber-400" />
                                Active Gateway: <strong className="text-white uppercase font-black">{settings.active_gateway}</strong>
                            </span>

                            <span className={`px-2.5 py-1 rounded-xl font-bold uppercase tracking-wider border ${
                                settings.razorpay_environment === 'live'
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            }`}>
                                Razorpay: {settings.razorpay_environment.toUpperCase()}
                            </span>

                            <span className="px-2.5 py-1 rounded-xl font-bold uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/40">
                                Cashfree: SANDBOX ONLY
                            </span>

                            {!canManage && (
                                <span className="px-2.5 py-1 rounded-xl bg-red-500/20 text-red-300 border border-red-500/40 font-bold flex items-center gap-1">
                                    <Lock size={12} /> Read-Only (Requires settings.manage)
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <button
                            onClick={handleRefresh}
                            disabled={refreshing}
                            className="px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-bold transition-all flex items-center gap-2 border border-gray-700 active:scale-95 disabled:opacity-50"
                            title="Refresh gateway settings from database"
                        >
                            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* ═══ 2. GATEWAY CARDS (SIDE-BY-SIDE) ═══ */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* ── CARD 1: RAZORPAY ── */}
                <div className={`rounded-3xl p-6 border transition-all relative overflow-hidden bg-white ${
                    settings.active_gateway === 'razorpay'
                        ? 'border-amber-400 shadow-lg shadow-amber-500/10 ring-2 ring-amber-400/20'
                        : 'border-gray-200 shadow-sm'
                }`}>
                    <div className="flex items-start justify-between gap-4 mb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 font-black text-xl shadow-xs">
                                R
                            </div>
                            <div>
                                <h3 className="font-extrabold text-gray-900 text-base flex items-center gap-2">
                                    <span>Razorpay</span>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200 uppercase">
                                        Primary
                                    </span>
                                </h3>
                                <p className="text-xs text-gray-500">Android Standard Checkout & Web</p>
                            </div>
                        </div>

                        {/* Active Route Pill */}
                        {settings.active_gateway === 'razorpay' ? (
                            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1.5 shadow-xs">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                                ACTIVE ROUTE
                            </span>
                        ) : (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-500 border border-gray-200">
                                STANDBY
                            </span>
                        )}
                    </div>

                    <p className="text-xs text-gray-600 leading-relaxed mb-5">
                        Native Android Checkout SDK with UPI Intent, Cards, Net Banking & Wallets. Handles standard ride fare settlements and driver recharges.
                    </p>

                    <div className="grid grid-cols-2 gap-3 mb-5 p-3.5 bg-gray-50 rounded-2xl border border-gray-100 text-xs">
                        <div>
                            <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider block">Environment</span>
                            <span className={`font-extrabold uppercase mt-0.5 inline-block ${
                                settings.razorpay_environment === 'live' ? 'text-emerald-700' : 'text-amber-700'
                            }`}>
                                {settings.razorpay_environment.toUpperCase()} MODE
                            </span>
                        </div>
                        <div>
                            <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider block">Verification</span>
                            <span className="font-bold text-gray-800 mt-0.5 inline-block">HMAC-SHA256</span>
                        </div>
                    </div>

                    <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-gray-700">Status:</span>
                            <span className={`text-xs font-extrabold px-2 py-0.5 rounded-md ${
                                settings.razorpay_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                            }`}>
                                {settings.razorpay_enabled ? 'Enabled' : 'Disabled'}
                            </span>
                        </div>

                        {canManage && (
                            <button
                                type="button"
                                onClick={() => handleInitiateToggle('razorpay', !settings.razorpay_enabled)}
                                disabled={settings.active_gateway === 'razorpay' && settings.razorpay_enabled}
                                className={`text-xs font-bold px-3 py-1.5 rounded-xl transition-all border ${
                                    settings.razorpay_enabled
                                        ? 'bg-white hover:bg-red-50 text-red-600 border-red-200 disabled:opacity-40 disabled:cursor-not-allowed'
                                        : 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                }`}
                                title={settings.active_gateway === 'razorpay' && settings.razorpay_enabled ? 'Cannot disable the currently active gateway' : ''}
                            >
                                {settings.razorpay_enabled ? 'Disable Razorpay' : 'Enable Razorpay'}
                            </button>
                        )}
                    </div>
                </div>

                {/* ── CARD 2: CASHFREE ── */}
                <div className={`rounded-3xl p-6 border transition-all relative overflow-hidden bg-white ${
                    settings.active_gateway === 'cashfree'
                        ? 'border-purple-400 shadow-lg shadow-purple-500/10 ring-2 ring-purple-400/20'
                        : 'border-gray-200 shadow-sm'
                }`}>
                    <div className="flex items-start justify-between gap-4 mb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-2xl bg-purple-50 border border-purple-100 flex items-center justify-center text-purple-600 font-black text-xl shadow-xs">
                                C
                            </div>
                            <div>
                                <h3 className="font-extrabold text-gray-900 text-base flex items-center gap-2">
                                    <span>Cashfree</span>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200 uppercase">
                                        Secondary
                                    </span>
                                </h3>
                                <p className="text-xs text-gray-500">Android Drop Checkout SDK (v2.6.1)</p>
                            </div>
                        </div>

                        {/* Active Route Pill */}
                        {settings.active_gateway === 'cashfree' ? (
                            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-purple-100 text-purple-800 border border-purple-300 flex items-center gap-1.5 shadow-xs">
                                <span className="w-2 h-2 rounded-full bg-purple-500 animate-ping" />
                                ACTIVE ROUTE
                            </span>
                        ) : (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-500 border border-gray-200">
                                STANDBY
                            </span>
                        )}
                    </div>

                    <p className="text-xs text-gray-600 leading-relaxed mb-5">
                        Native Android Drop Checkout SDK integration with server-side payment verification. Strictly sandboxed for testing and validation.
                    </p>

                    <div className="grid grid-cols-2 gap-3 mb-5 p-3.5 bg-gray-50 rounded-2xl border border-gray-100 text-xs">
                        <div>
                            <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider block">Environment</span>
                            <span className="font-extrabold text-purple-700 uppercase mt-0.5 inline-block">
                                SANDBOX ONLY
                            </span>
                        </div>
                        <div>
                            <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider block">SDK Version</span>
                            <span className="font-bold text-gray-800 mt-0.5 inline-block">v2.6.1</span>
                        </div>
                    </div>

                    <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-gray-700">Status:</span>
                            <span className={`text-xs font-extrabold px-2 py-0.5 rounded-md ${
                                settings.cashfree_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'
                            }`}>
                                {settings.cashfree_enabled ? 'Enabled' : 'Disabled'}
                            </span>
                        </div>

                        {canManage && (
                            <button
                                type="button"
                                onClick={() => handleInitiateToggle('cashfree', !settings.cashfree_enabled)}
                                disabled={settings.active_gateway === 'cashfree' && settings.cashfree_enabled}
                                className={`text-xs font-bold px-3 py-1.5 rounded-xl transition-all border ${
                                    settings.cashfree_enabled
                                        ? 'bg-white hover:bg-red-50 text-red-600 border-red-200 disabled:opacity-40 disabled:cursor-not-allowed'
                                        : 'bg-purple-600 hover:bg-purple-700 text-white border-purple-600 shadow-sm'
                                }`}
                                title={settings.active_gateway === 'cashfree' && settings.cashfree_enabled ? 'Cannot disable the currently active gateway' : ''}
                            >
                                {settings.cashfree_enabled ? 'Disable Cashfree' : 'Enable Cashfree'}
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* ═══ 3. ACTIVE GATEWAY ROUTING CONTROL ═══ */}
            <div className="bg-white rounded-3xl p-6 border border-gray-200 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
                    <div>
                        <h3 className="text-base font-extrabold text-gray-900 flex items-center gap-2">
                            <Layers size={18} className="text-amber-500" />
                            <span>Active Route Selector</span>
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            Select which enabled payment gateway processes newly initiated ride payments and wallet recharges
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-500">Current Route:</span>
                        <span className="text-xs font-black uppercase px-2.5 py-1 rounded-xl bg-gray-900 text-amber-400">
                            {settings.active_gateway}
                        </span>
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Switch to Razorpay Button/Card */}
                    <div
                        onClick={() => settings.active_gateway !== 'razorpay' && handleInitiateSwitch('razorpay')}
                        className={`p-4 rounded-2xl border-2 transition-all flex items-center justify-between ${
                            settings.active_gateway === 'razorpay'
                                ? 'border-amber-500 bg-amber-50/40 cursor-default'
                                : settings.razorpay_enabled
                                    ? 'border-gray-200 hover:border-amber-400 hover:bg-gray-50 cursor-pointer'
                                    : 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'
                        }`}
                    >
                        <div className="flex items-center gap-3">
                            <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                settings.active_gateway === 'razorpay' ? 'border-amber-500 bg-amber-500' : 'border-gray-300'
                            }`}>
                                {settings.active_gateway === 'razorpay' && <Check size={10} className="text-white" />}
                            </div>
                            <div>
                                <span className="font-extrabold text-sm text-gray-900 block">Route to Razorpay</span>
                                <span className="text-[11px] text-gray-500">
                                    {settings.razorpay_enabled ? 'Ready for production traffic' : 'Disabled (Enable first)'}
                                </span>
                            </div>
                        </div>

                        {settings.active_gateway === 'razorpay' ? (
                            <span className="text-[11px] font-extrabold text-amber-700 bg-amber-100 px-2.5 py-1 rounded-lg">
                                ACTIVE
                            </span>
                        ) : canManage && settings.razorpay_enabled ? (
                            <button
                                type="button"
                                className="text-xs font-bold text-amber-600 hover:text-amber-700 bg-white border border-amber-200 px-3 py-1.5 rounded-xl shadow-xs"
                            >
                                Switch
                            </button>
                        ) : null}
                    </div>

                    {/* Switch to Cashfree Button/Card */}
                    <div
                        onClick={() => settings.active_gateway !== 'cashfree' && handleInitiateSwitch('cashfree')}
                        className={`p-4 rounded-2xl border-2 transition-all flex items-center justify-between ${
                            settings.active_gateway === 'cashfree'
                                ? 'border-purple-500 bg-purple-50/40 cursor-default'
                                : settings.cashfree_enabled
                                    ? 'border-gray-200 hover:border-purple-400 hover:bg-gray-50 cursor-pointer'
                                    : 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'
                        }`}
                    >
                        <div className="flex items-center gap-3">
                            <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                settings.active_gateway === 'cashfree' ? 'border-purple-500 bg-purple-500' : 'border-gray-300'
                            }`}>
                                {settings.active_gateway === 'cashfree' && <Check size={10} className="text-white" />}
                            </div>
                            <div>
                                <span className="font-extrabold text-sm text-gray-900 block">Route to Cashfree</span>
                                <span className="text-[11px] text-gray-500">
                                    {settings.cashfree_enabled ? 'Sandbox test environment' : 'Disabled (Enable first)'}
                                </span>
                            </div>
                        </div>

                        {settings.active_gateway === 'cashfree' ? (
                            <span className="text-[11px] font-extrabold text-purple-700 bg-purple-100 px-2.5 py-1 rounded-lg">
                                ACTIVE
                            </span>
                        ) : canManage && settings.cashfree_enabled ? (
                            <button
                                type="button"
                                className="text-xs font-bold text-purple-600 hover:text-purple-700 bg-white border border-purple-200 px-3 py-1.5 rounded-xl shadow-xs"
                            >
                                Switch
                            </button>
                        ) : null}
                    </div>
                </div>

                <div className="mt-4 p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl flex items-start gap-3 text-xs text-blue-900">
                    <Info size={16} className="text-blue-600 shrink-0 mt-0.5" />
                    <div>
                        <strong className="font-bold">Provider Isolation Guarantee:</strong> Switching the active gateway only routes <em>newly created</em> bookings and wallet recharges. Any pending payments initiated prior to the switch will continue to verify and settle against their original gateway.
                    </div>
                </div>
            </div>

            {/* ═══ 4. AUDIT TRAIL LOG ═══ */}
            <div className="bg-white rounded-3xl p-6 border border-gray-200 shadow-sm">
                <div className="flex items-center justify-between gap-4 mb-4">
                    <div>
                        <h3 className="text-base font-extrabold text-gray-900 flex items-center gap-2">
                            <Clock size={18} className="text-gray-500" />
                            <span>Gateway Configuration Change History</span>
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            Immutable audit trail of administrator gateway switches, environment states & reasons
                        </p>
                    </div>

                    <span className="text-xs font-bold text-gray-500 bg-gray-100 px-3 py-1 rounded-xl">
                        {totalAuditCount} Total Events
                    </span>
                </div>

                {auditLoading && auditLogs.length === 0 ? (
                    <div className="py-8 text-center text-xs text-gray-400 flex items-center justify-center gap-2">
                        <RefreshCw size={14} className="animate-spin text-amber-500" />
                        <span>Loading audit logs...</span>
                    </div>
                ) : auditLogs.length === 0 ? (
                    <div className="py-8 text-center text-xs text-gray-400 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
                        No gateway changes have been recorded yet.
                    </div>
                ) : (
                    <div className="overflow-x-auto relative">
                        {auditLoading && (
                            <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex items-center justify-center z-10 transition-opacity">
                                <RefreshCw size={16} className="animate-spin text-amber-500" />
                            </div>
                        )}
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-gray-100 text-gray-400 uppercase text-[10px] font-extrabold">
                                    <th className="py-2.5 px-3">Timestamp</th>
                                    <th className="py-2.5 px-3">Operator</th>
                                    <th className="py-2.5 px-3">Active Route</th>
                                    <th className="py-2.5 px-3">Razorpay State</th>
                                    <th className="py-2.5 px-3">Cashfree State</th>
                                    <th className="py-2.5 px-3">Reason</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 font-medium text-gray-700">
                                {auditLogs.map((log) => (
                                    <tr key={log.id} className="hover:bg-gray-50/70 transition-colors">
                                        <td className="py-3 px-3 text-gray-500 whitespace-nowrap">
                                            {formatDate(log.created_at)}
                                        </td>
                                        <td className="py-3 px-3 whitespace-nowrap">
                                            <span className="font-bold text-gray-900 block">{log.operator_email || 'System'}</span>
                                            <span className="text-[10px] text-gray-400 uppercase font-semibold">{log.operator_role || 'admin'}</span>
                                        </td>
                                        <td className="py-3 px-3 whitespace-nowrap">
                                            <div className="flex items-center gap-1.5 font-bold">
                                                <span className="text-gray-400 uppercase text-[11px]">{log.prev_active_gateway || 'none'}</span>
                                                <ArrowRight size={12} className="text-gray-400" />
                                                <span className="text-amber-600 uppercase text-[11px] font-extrabold">{log.new_active_gateway}</span>
                                            </div>
                                        </td>
                                        <td className="py-3 px-3 whitespace-nowrap">
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                                log.new_razorpay_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                                            }`}>
                                                {log.new_razorpay_enabled ? 'Enabled' : 'Disabled'}
                                            </span>
                                        </td>
                                        <td className="py-3 px-3 whitespace-nowrap">
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                                log.new_cashfree_enabled ? 'bg-purple-50 text-purple-700' : 'bg-gray-100 text-gray-600'
                                            }`}>
                                                {log.new_cashfree_enabled ? 'Enabled (Sandbox)' : 'Disabled'}
                                            </span>
                                        </td>
                                        <td className="py-3 px-3 text-gray-600 max-w-xs truncate" title={log.reason || 'No reason provided'}>
                                            {log.reason || <span className="text-gray-400 italic">None</span>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Pagination */}
                        {totalAuditCount > AUDIT_PAGE_SIZE && (
                            <div className="flex items-center justify-between pt-4 border-t border-gray-100 text-xs">
                                <span className="text-gray-500">
                                    Page {auditPage} of {Math.ceil(totalAuditCount / AUDIT_PAGE_SIZE)}
                                </span>
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setAuditPage(p => Math.max(1, p - 1))}
                                        disabled={auditPage === 1}
                                        className="px-3 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-bold disabled:opacity-40"
                                    >
                                        Previous
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setAuditPage(p => p + 1)}
                                        disabled={auditPage * AUDIT_PAGE_SIZE >= totalAuditCount}
                                        className="px-3 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-bold disabled:opacity-40"
                                    >
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ═══ 5. MANDATORY CONFIRMATION MODAL ═══ */}
            <AnimatePresence>
                {confirmModal.isOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-gray-100 relative"
                        >
                            <div className="flex items-start gap-4 mb-4">
                                <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                                    <AlertTriangle size={24} />
                                </div>
                                <div>
                                    <h4 className="text-lg font-black text-gray-900">
                                        {confirmModal.type === 'switch_gateway' ? 'Confirm Gateway Route Switch' : 'Confirm Gateway Status Change'}
                                    </h4>
                                    <p className="text-xs text-gray-500 mt-0.5">
                                        Please review the operational and financial impact before applying.
                                    </p>
                                </div>
                            </div>

                            <div className="space-y-3 p-4 bg-gray-50 rounded-2xl border border-gray-100 text-xs text-gray-700 mb-4">
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Current Gateway:</span>
                                    <span className="font-extrabold uppercase text-gray-900">{settings.active_gateway}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Proposed Action:</span>
                                    <span className="font-extrabold uppercase text-amber-600">
                                        {confirmModal.type === 'switch_gateway' 
                                            ? `SWITCH TO ${confirmModal.targetGateway}` 
                                            : `${confirmModal.targetEnabled ? 'ENABLE' : 'DISABLE'} ${confirmModal.targetGateway}`
                                        }
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Environment:</span>
                                    <span className="font-bold text-gray-900">
                                        {confirmModal.targetGateway === 'cashfree' ? 'SANDBOX (Strict)' : settings.razorpay_environment.toUpperCase()}
                                    </span>
                                </div>
                            </div>

                            {/* Warning Box */}
                            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 font-medium mb-4 space-y-1">
                                <div className="font-bold flex items-center gap-1.5 text-amber-800">
                                    <Shield size={14} /> Immediate Production Effect:
                                </div>
                                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                                    <li>Takes effect immediately for all <strong>new</strong> bookings and wallet recharges.</li>
                                    <li>Existing pending orders remain bound to their creating gateway.</li>
                                    <li>Mobile clients update automatically on next app foreground.</li>
                                </ul>
                            </div>

                            {/* Optional Reason Input */}
                            <div className="mb-5">
                                <label className="block text-xs font-bold text-gray-700 mb-1">
                                    Change Reason / Audit Note <span className="text-gray-400 font-normal">(Optional)</span>
                                </label>
                                <input
                                    type="text"
                                    value={confirmModal.reason}
                                    onChange={(e) => setConfirmModal(prev => ({ ...prev, reason: e.target.value }))}
                                    placeholder="e.g. Scheduled Cashfree sandbox testing or maintenance switch"
                                    className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                                    maxLength={150}
                                />
                            </div>

                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    onClick={() => setConfirmModal({ isOpen: false, type: 'switch_gateway', targetGateway: null, targetEnabled: null, reason: '' })}
                                    disabled={updating}
                                    className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-xs transition-colors disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleConfirmUpdate}
                                    disabled={updating}
                                    className="flex-1 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl font-bold text-xs transition-all shadow-md shadow-amber-500/20 disabled:opacity-50 flex items-center justify-center gap-1.5"
                                >
                                    {updating ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                                    <span>{updating ? 'Applying...' : 'Confirm Switch'}</span>
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
