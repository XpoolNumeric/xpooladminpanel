import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabaseClient';
import { motion, AnimatePresence } from 'framer-motion';
import {
    ShieldCheck, Smartphone, AlertTriangle, CheckCircle2, History,
    User, Clock, RefreshCw, Info, Lock, Globe, AlertCircle, ShieldAlert
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useStaffAuth } from '../context/StaffAuthContext';
import { formatDate } from '../lib/utils';

export default function AuthSettingsSection() {
    const { staff, hasPermission } = useStaffAuth();
    const canManage = hasPermission('settings.manage') || staff?.is_super_admin;

    const [loading, setLoading] = useState(true);
    const [updating, setUpdating] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [auditLoading, setAuditLoading] = useState(false);

    // Active Settings State
    const [settings, setSettings] = useState({
        otp_enabled: true,
        google_enabled: true,
        updated_at: null,
        updated_by: null,
        updated_by_name: null,
        updated_by_email: null,
    });

    // Audit History
    const [auditLogs, setAuditLogs] = useState([]);

    // ─── Fetch Current Auth Settings ─────────────────────────────────────────
    const loadAuthSettings = useCallback(async () => {
        try {
            // Attempt RPC first for operator metadata resolution
            let data = null;
            let error = null;

            try {
                const res = await supabase.rpc('get_app_auth_settings');
                if (!res.error && res.data) {
                    data = res.data;
                }
            } catch {
                // Fall back to table query
            }

            if (!data) {
                const tableRes = await supabase
                    .from('app_auth_settings')
                    .select('*')
                    .eq('id', 1)
                    .maybeSingle();
                data = tableRes.data;
                error = tableRes.error;
            }

            if (error) throw error;

            if (data) {
                setSettings({
                    otp_enabled: data.otp_enabled !== false,
                    google_enabled: data.google_enabled !== false,
                    updated_at: data.updated_at,
                    updated_by: data.updated_by,
                    updated_by_name: data.updated_by_name || 'System Administrator',
                    updated_by_email: data.updated_by_email || null,
                });
            }
        } catch (err) {
            console.error('[AuthSettings] Failed to fetch settings:', err);
            toast.error('Failed to load authentication settings.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    // ─── Fetch Audit History ─────────────────────────────────────────────────
    const loadAuditLogs = useCallback(async () => {
        setAuditLoading(true);
        try {
            const { data, error } = await supabase
                .from('app_auth_settings_audit')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(10);

            if (!error && data) {
                setAuditLogs(data);
            }
        } catch (err) {
            console.warn('[AuthSettings] Could not load audit trail:', err);
        } finally {
            setAuditLoading(false);
        }
    }, []);

    useEffect(() => {
        loadAuthSettings();
        loadAuditLogs();
    }, [loadAuthSettings, loadAuditLogs]);

    // ─── Handle Toggle Authentication Method ─────────────────────────────────
    const handleToggleMethod = async (methodToToggle) => {
        if (!canManage) {
            toast.error('Access Denied: Only authorized Main Admin users can modify authentication settings.');
            return;
        }

        if (updating) return;

        const currentOtp = settings.otp_enabled;
        const currentGoogle = settings.google_enabled;

        let nextOtp = currentOtp;
        let nextGoogle = currentGoogle;

        if (methodToToggle === 'otp') {
            nextOtp = !currentOtp;
        } else if (methodToToggle === 'google') {
            nextGoogle = !currentGoogle;
        }

        // ─── MANDATORY AUTHENTICATION RULE ENFORCEMENT ───────────────────────
        // Never allow disabling both methods simultaneously.
        if (!nextOtp && !nextGoogle) {
            toast.error(
                'Safety Restriction: At least one authentication method must always remain enabled. You cannot disable the only remaining active method.',
                { duration: 5000, icon: '⚠️' }
            );
            return;
        }

        setUpdating(true);

        try {
            // Call secure administrative RPC
            const { data, error } = await supabase.rpc('admin_update_auth_settings', {
                p_otp_enabled: nextOtp,
                p_google_enabled: nextGoogle,
                p_reason: `Admin toggle: ${methodToToggle.toUpperCase()} turned ${methodToToggle === 'otp' ? (nextOtp ? 'ON' : 'OFF') : (nextGoogle ? 'ON' : 'OFF')}`,
            });

            if (error) {
                throw error;
            }

            // Update local state
            setSettings(prev => ({
                ...prev,
                otp_enabled: nextOtp,
                google_enabled: nextGoogle,
                updated_at: new Date().toISOString(),
                updated_by_name: staff?.name || 'Main Admin',
                updated_by_email: staff?.email || '',
            }));

            // Clear feedback confirmation message
            let confirmationMessage = 'Authentication Settings Updated Successfully';
            if (methodToToggle === 'otp') {
                confirmationMessage = nextOtp ? 'OTP Authentication Enabled' : 'OTP Authentication Disabled';
            } else if (methodToToggle === 'google') {
                confirmationMessage = nextGoogle ? 'Google Authentication Enabled' : 'Google Authentication Disabled';
            }

            toast.success(confirmationMessage);

            // Refresh audit logs
            loadAuditLogs();
        } catch (err) {
            console.error('[AuthSettings] Update failed:', err);
            toast.error(err.message || 'Failed to update authentication settings.');
            // Re-sync with backend to ensure state consistency
            loadAuthSettings();
        } finally {
            setUpdating(false);
        }
    };

    const isSingleActive = (settings.otp_enabled && !settings.google_enabled) || (!settings.otp_enabled && settings.google_enabled);

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-gray-400">
                <RefreshCw className="w-8 h-8 animate-spin mb-3 text-amber-500" />
                <p className="text-sm font-medium">Loading authentication settings…</p>
            </div>
        );
    }

    return (
        <div className="space-y-6" data-testid="auth-settings-section">
            {/* ── Section Header ────────────────────────────────────────────── */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-gray-100 shadow-sm">
                <div>
                    <div className="flex items-center gap-2.5 mb-1">
                        <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600">
                            <ShieldCheck className="w-5 h-5" />
                        </span>
                        <h2 className="text-lg font-bold text-gray-900 tracking-tight">
                            Authentication Settings
                        </h2>
                    </div>
                    <p className="text-xs text-gray-500">
                        Control customer login methods available in the XPOOL mobile application. At least one method must always remain active.
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => { setRefreshing(true); loadAuthSettings(); loadAuditLogs(); }}
                        disabled={refreshing || updating}
                        className="px-3 py-1.5 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm"
                        title="Refresh settings"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                </div>
            </div>

            {/* ── Warning Banner for Single Active Method ────────────────────── */}
            <AnimatePresence>
                {isSingleActive && (
                    <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        className="p-4 rounded-xl bg-amber-50/80 border border-amber-200/80 text-amber-900 flex items-start gap-3 shadow-sm"
                        data-testid="single-auth-warning"
                    >
                        <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                        <div className="text-xs">
                            <p className="font-bold text-amber-900 mb-0.5">
                                Single Authentication Method Active
                            </p>
                            <p className="text-amber-800 leading-relaxed">
                                Only {settings.otp_enabled ? 'Mobile OTP (SMS)' : 'Google Sign-In'} is currently enabled for users. Disabling this remaining method is prevented by the Mandatory Authentication Rule to guarantee uninterrupted customer access.
                            </p>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Status Metrics Overview ────────────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Active Methods */}
                <div className="p-4 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600 shrink-0">
                        <Lock className="w-5 h-5" />
                    </div>
                    <div>
                        <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                            Active Channels
                        </p>
                        <p className="text-base font-extrabold text-gray-900 mt-0.5" data-testid="active-methods-count">
                            {[settings.otp_enabled, settings.google_enabled].filter(Boolean).length} of 2 Enabled
                        </p>
                    </div>
                </div>

                {/* Last Updated Timestamp */}
                <div className="p-4 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-purple-50 text-purple-600 shrink-0">
                        <Clock className="w-5 h-5" />
                    </div>
                    <div className="overflow-hidden">
                        <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                            Last Updated
                        </p>
                        <p className="text-xs font-bold text-gray-900 mt-0.5 truncate" title={settings.updated_at}>
                            {settings.updated_at ? new Date(settings.updated_at).toLocaleString('en-IN', {
                                day: 'numeric', month: 'short', year: 'numeric',
                                hour: '2-digit', minute: '2-digit'
                            }) : 'Default (Initial Seed)'}
                        </p>
                    </div>
                </div>

                {/* Updated By Operator */}
                <div className="p-4 rounded-xl bg-white border border-gray-100 shadow-sm flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600 shrink-0">
                        <User className="w-5 h-5" />
                    </div>
                    <div className="overflow-hidden">
                        <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                            Modified By
                        </p>
                        <p className="text-xs font-bold text-gray-900 mt-0.5 truncate" title={settings.updated_by_email || settings.updated_by_name}>
                            {settings.updated_by_name || 'System Initializer'}
                        </p>
                        {settings.updated_by_email && (
                            <p className="text-[10px] text-gray-400 truncate">{settings.updated_by_email}</p>
                        )}
                    </div>
                </div>
            </div>

            {/* ── Independent Toggle Controls ────────────────────────────────── */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                {/* 1. OTP Authentication Control Card */}
                <div
                    className={`p-5 rounded-2xl bg-white border transition-all shadow-sm ${
                        settings.otp_enabled
                            ? 'border-emerald-200/80 bg-gradient-to-b from-emerald-50/20 to-white'
                            : 'border-gray-200 opacity-85'
                    }`}
                    data-testid="otp-auth-card"
                >
                    <div className="flex items-start justify-between gap-4 mb-4">
                        <div className="flex items-center gap-3">
                            <div className={`p-3 rounded-xl ${settings.otp_enabled ? 'bg-emerald-500 text-white' : 'bg-gray-100 text-gray-400'} shadow-sm`}>
                                <Smartphone className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-sm font-bold text-gray-900">
                                    OTP Authentication
                                </h3>
                                <p className="text-xs text-gray-500">
                                    Mobile Number + SMS OTP
                                </p>
                            </div>
                        </div>

                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                            settings.otp_enabled
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-gray-100 text-gray-500'
                        }`}>
                            {settings.otp_enabled ? 'Active' : 'Disabled'}
                        </span>
                    </div>

                    <p className="text-xs text-gray-600 mb-5 leading-relaxed">
                        When enabled, customers can authenticate by entering their Indian mobile number and verifying a 6-digit server-generated OTP code. When disabled, the OTP flow is hidden from the login screen.
                    </p>

                    <div className="pt-4 border-t border-gray-100 flex items-center justify-between">
                        <div className="text-[11px] text-gray-500 font-medium">
                            {settings.otp_enabled && !settings.google_enabled ? (
                                <span className="text-amber-600 font-semibold flex items-center gap-1">
                                    <AlertCircle className="w-3.5 h-3.5" />
                                    Cannot disable (Only active method)
                                </span>
                            ) : (
                                <span>Status: {settings.otp_enabled ? 'Allowed' : 'Blocked'}</span>
                            )}
                        </div>

                        {/* Toggle Button */}
                        <button
                            type="button"
                            role="switch"
                            aria-checked={settings.otp_enabled}
                            disabled={updating || !canManage || (settings.otp_enabled && !settings.google_enabled)}
                            onClick={() => handleToggleMethod('otp')}
                            className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 ${
                                settings.otp_enabled ? 'bg-emerald-500' : 'bg-gray-200'
                            } ${(updating || !canManage || (settings.otp_enabled && !settings.google_enabled)) ? 'opacity-60 cursor-not-allowed' : ''}`}
                            data-testid="toggle-otp-button"
                            title={settings.otp_enabled && !settings.google_enabled ? 'Cannot disable the last active authentication method' : 'Toggle OTP Authentication'}
                        >
                            <span className="sr-only">Toggle OTP Authentication</span>
                            <span
                                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                    settings.otp_enabled ? 'translate-x-6' : 'translate-x-0'
                                }`}
                            />
                        </button>
                    </div>
                </div>

                {/* 2. Google Authentication Control Card */}
                <div
                    className={`p-5 rounded-2xl bg-white border transition-all shadow-sm ${
                        settings.google_enabled
                            ? 'border-blue-200/80 bg-gradient-to-b from-blue-50/20 to-white'
                            : 'border-gray-200 opacity-85'
                    }`}
                    data-testid="google-auth-card"
                >
                    <div className="flex items-start justify-between gap-4 mb-4">
                        <div className="flex items-center gap-3">
                            <div className={`p-3 rounded-xl ${settings.google_enabled ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-400'} shadow-sm`}>
                                <Globe className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-sm font-bold text-gray-900">
                                    Google Authentication
                                </h3>
                                <p className="text-xs text-gray-500">
                                    Google Sign-In / OAuth
                                </p>
                            </div>
                        </div>

                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                            settings.google_enabled
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-gray-100 text-gray-500'
                        }`}>
                            {settings.google_enabled ? 'Active' : 'Disabled'}
                        </span>
                    </div>

                    <p className="text-xs text-gray-600 mb-5 leading-relaxed">
                        When enabled, displays the "Continue with Google" button for instant 1-tap authentication. When disabled, the Google Sign-In button is completely removed from the login screen.
                    </p>

                    <div className="pt-4 border-t border-gray-100 flex items-center justify-between">
                        <div className="text-[11px] text-gray-500 font-medium">
                            {settings.google_enabled && !settings.otp_enabled ? (
                                <span className="text-amber-600 font-semibold flex items-center gap-1">
                                    <AlertCircle className="w-3.5 h-3.5" />
                                    Cannot disable (Only active method)
                                </span>
                            ) : (
                                <span>Status: {settings.google_enabled ? 'Allowed' : 'Blocked'}</span>
                            )}
                        </div>

                        {/* Toggle Button */}
                        <button
                            type="button"
                            role="switch"
                            aria-checked={settings.google_enabled}
                            disabled={updating || !canManage || (settings.google_enabled && !settings.otp_enabled)}
                            onClick={() => handleToggleMethod('google')}
                            className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 ${
                                settings.google_enabled ? 'bg-blue-600' : 'bg-gray-200'
                            } ${(updating || !canManage || (settings.google_enabled && !settings.otp_enabled)) ? 'opacity-60 cursor-not-allowed' : ''}`}
                            data-testid="toggle-google-button"
                            title={settings.google_enabled && !settings.otp_enabled ? 'Cannot disable the last active authentication method' : 'Toggle Google Authentication'}
                        >
                            <span className="sr-only">Toggle Google Authentication</span>
                            <span
                                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                    settings.google_enabled ? 'translate-x-6' : 'translate-x-0'
                                }`}
                            />
                        </button>
                    </div>
                </div>
            </div>

            {/* ── Mandatory Rule Matrix Reference Card ──────────────────────── */}
            <div className="p-4 rounded-xl bg-gray-50 border border-gray-200/80">
                <div className="flex items-center gap-2 mb-2 text-xs font-bold text-gray-800">
                    <Info className="w-4 h-4 text-gray-500" />
                    Mandatory Policy Matrix
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-white border border-gray-100 flex items-center justify-between">
                        <div>
                            <p className="font-bold text-gray-800">OTP ON / Google ON</p>
                            <p className="text-[10px] text-gray-500">Both channels visible</p>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-gray-100 flex items-center justify-between">
                        <div>
                            <p className="font-bold text-gray-800">OTP ON / Google OFF</p>
                            <p className="text-[10px] text-gray-500">Phone OTP only</p>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-gray-100 flex items-center justify-between">
                        <div>
                            <p className="font-bold text-gray-800">OTP OFF / Google ON</p>
                            <p className="text-[10px] text-gray-500">Google only</p>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    </div>
                    <div className="p-2.5 rounded-lg bg-red-50/60 border border-red-200/60 flex items-center justify-between">
                        <div>
                            <p className="font-bold text-red-800">OTP OFF / Google OFF</p>
                            <p className="text-[10px] text-red-600 font-semibold">Strictly Blocked</p>
                        </div>
                        <ShieldAlert className="w-4 h-4 text-red-500 shrink-0" />
                    </div>
                </div>
            </div>

            {/* ── Configuration Audit Trail ─────────────────────────────────── */}
            <div className="p-5 rounded-2xl bg-white border border-gray-100 shadow-sm" data-testid="auth-audit-trail">
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                        <History className="w-4 h-4 text-gray-400" />
                        <h3 className="text-sm font-bold text-gray-900">
                            Authentication Audit Trail
                        </h3>
                    </div>
                    <span className="text-[11px] text-gray-400">
                        Past 10 Modifications
                    </span>
                </div>

                {auditLoading ? (
                    <div className="py-6 text-center text-xs text-gray-400">
                        <RefreshCw className="w-4 h-4 animate-spin inline-block mr-1" />
                        Loading audit events…
                    </div>
                ) : auditLogs.length === 0 ? (
                    <div className="py-6 text-center text-xs text-gray-400">
                        No previous configuration modifications recorded.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-gray-100 text-gray-400 font-semibold uppercase text-[10px]">
                                    <th className="pb-2">Timestamp</th>
                                    <th className="pb-2">Operator</th>
                                    <th className="pb-2">Previous State</th>
                                    <th className="pb-2">New State</th>
                                    <th className="pb-2">Reason / Note</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {auditLogs.map((log) => (
                                    <tr key={log.id} className="hover:bg-gray-50/50">
                                        <td className="py-2.5 font-medium text-gray-600 whitespace-nowrap">
                                            {formatDate(log.created_at, { hour: '2-digit', minute: '2-digit' })}
                                        </td>
                                        <td className="py-2.5">
                                            <span className="font-semibold text-gray-800">{log.operator_email || 'Administrator'}</span>
                                            {log.operator_role && (
                                                <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-gray-100 text-gray-500">
                                                    {log.operator_role}
                                                </span>
                                            )}
                                        </td>
                                        <td className="py-2.5 text-gray-500">
                                            OTP: <span className={log.prev_otp_enabled ? 'text-emerald-600 font-semibold' : 'text-gray-400'}>{log.prev_otp_enabled ? 'ON' : 'OFF'}</span> | Google: <span className={log.prev_google_enabled ? 'text-blue-600 font-semibold' : 'text-gray-400'}>{log.prev_google_enabled ? 'ON' : 'OFF'}</span>
                                        </td>
                                        <td className="py-2.5 text-gray-800 font-medium">
                                            OTP: <span className={log.new_otp_enabled ? 'text-emerald-600 font-bold' : 'text-gray-400 font-semibold'}>{log.new_otp_enabled ? 'ON' : 'OFF'}</span> | Google: <span className={log.new_google_enabled ? 'text-blue-600 font-bold' : 'text-gray-400 font-semibold'}>{log.new_google_enabled ? 'ON' : 'OFF'}</span>
                                        </td>
                                        <td className="py-2.5 text-gray-500 italic max-w-[200px] truncate" title={log.reason}>
                                            {log.reason || '—'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

