import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../supabaseClient';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Smartphone, ShieldAlert, CheckCircle2, AlertTriangle, RefreshCw,
    Save, History, BarChart3, Users, Clock, ExternalLink, Lock,
    ArrowRight, Info, Sparkles, X, Check
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useStaffAuth } from '../context/StaffAuthContext';
import { formatDate } from '../lib/utils';

const DEFAULT_CONFIG_BY_PLATFORM = {
    android: {
        platform: 'android',
        latest_version: '1.4.7',
        latest_version_code: 147,
        minimum_supported_version: '1.4.7',
        minimum_supported_version_code: 147,
        update_mode: 'disabled',
        update_title: 'Update Required',
        update_message:
            "You're using an older version of XPOOL. Please update to the latest version to continue enjoying our services.",
        store_url: 'https://play.google.com/store/apps/details?id=com.xpool.app',
        is_active: true,
        updated_at: null,
        updated_by_name: 'System Default',
        updated_by_email: null,
    },
    ios: {
        platform: 'ios',
        latest_version: '1.0.0',
        latest_version_code: 100,
        minimum_supported_version: '1.0.0',
        minimum_supported_version_code: 100,
        update_mode: 'disabled',
        update_title: 'Update Required',
        update_message:
            "You're using an older version of XPOOL. Please update to the latest version to continue enjoying our services.",
        store_url: 'https://apps.apple.com/',
        is_active: false,
        updated_at: null,
        updated_by_name: 'Not configured',
        updated_by_email: null,
    },
};

const VERSION_PATTERN = /^[0-9]+(\.[0-9]+){0,3}$/;
const STORE_URL_PATTERN = /^https:\/\/(play\.google\.com|apps\.apple\.com)\//i;

const UPDATE_MODE_META = {
    mandatory: {
        label: 'Mandatory Update',
        short: 'Mandatory',
        badgeClass: 'bg-red-50 text-red-700 border-red-200',
        dotClass: 'bg-red-500',
        desc: 'Blocks users below minimum supported versionCode until they update.',
    },
    optional: {
        label: 'Optional Update',
        short: 'Optional',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        dotClass: 'bg-amber-500',
        desc: 'Displays a dismissible update banner to users on older versions.',
    },
    disabled: {
        label: 'Disabled',
        short: 'Disabled',
        badgeClass: 'bg-gray-100 text-gray-600 border-gray-200',
        dotClass: 'bg-gray-400',
        desc: 'Allows all installed app versions without update prompts.',
    },
};

export function validateVersionControlForm(form) {
    const errors = [];
    const latestVer = String(form.latest_version || '').trim();
    const minVer = String(form.minimum_supported_version || '').trim();
    const latestCode = Number(form.latest_version_code);
    const minCode = Number(form.minimum_supported_version_code);
    const message = String(form.update_message || '').trim();
    const storeUrl = String(form.store_url || '').trim();

    if (!VERSION_PATTERN.test(latestVer)) {
        errors.push('Latest Version must follow numeric format (e.g. 1.4.7).');
    }
    if (!VERSION_PATTERN.test(minVer)) {
        errors.push('Minimum Supported Version must follow numeric format (e.g. 1.4.7).');
    }
    if (!Number.isInteger(latestCode) || latestCode <= 0) {
        errors.push('Latest Version Code must be a positive integer (e.g. 147).');
    }
    if (!Number.isInteger(minCode) || minCode <= 0) {
        errors.push('Minimum Supported Version Code must be a positive integer (e.g. 147).');
    }
    if (Number.isInteger(latestCode) && Number.isInteger(minCode) && minCode > latestCode) {
        errors.push('Minimum Supported Version Code cannot exceed Latest Version Code.');
    }
    if (!['optional', 'mandatory', 'disabled'].includes(form.update_mode)) {
        errors.push('Please select a valid Update Mode.');
    }
    if (!message) {
        errors.push('Update Message cannot be empty.');
    }
    if (!STORE_URL_PATTERN.test(storeUrl)) {
        errors.push('Store URL must be a valid HTTPS Google Play or App Store URL.');
    }
    return errors;
}

export default function AppVersionControlSection() {
    const { staff, hasPermission } = useStaffAuth();
    const canManage = hasPermission('settings.manage') || staff?.is_super_admin;

    const [platform, setPlatform] = useState('android');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [migrationMissing, setMigrationMissing] = useState(false);

    const [savedConfig, setSavedConfig] = useState(DEFAULT_CONFIG_BY_PLATFORM.android);
    const [form, setForm] = useState(DEFAULT_CONFIG_BY_PLATFORM.android);
    const [reason, setReason] = useState('');

    const [analytics, setAnalytics] = useState({
        total_users: 0,
        latest_version_users: 0,
        below_minimum_users: 0,
        older_version_users: 0,
        distribution: [],
        has_telemetry: false,
    });
    const [auditLogs, setAuditLogs] = useState([]);

    const loadAll = useCallback(async (targetPlatform = platform) => {
        setMigrationMissing(false);
        try {
            // 1. Load version configuration
            let loadedConfig = null;
            const rpcRes = await supabase.rpc('admin_get_app_version_control', {
                p_platform: targetPlatform,
            });
            if (!rpcRes.error && rpcRes.data) {
                loadedConfig = rpcRes.data;
            } else if (rpcRes.error) {
                const msg = String(rpcRes.error.message || '');
                if (msg.includes('does not exist') || msg.includes('Could not find the function')) {
                    setMigrationMissing(true);
                } else {
                    // Fallback read via table if RPC unavailable
                    const tableRes = await supabase
                        .from('app_version_control')
                        .select('*')
                        .eq('platform', targetPlatform)
                        .maybeSingle();
                    if (!tableRes.error && tableRes.data) {
                        loadedConfig = tableRes.data;
                    } else if (tableRes.error?.message?.includes('does not exist')) {
                        setMigrationMissing(true);
                    }
                }
            }

            const base = loadedConfig
                ? { ...DEFAULT_CONFIG_BY_PLATFORM[targetPlatform], ...loadedConfig }
                : DEFAULT_CONFIG_BY_PLATFORM[targetPlatform];
            setSavedConfig(base);
            setForm(base);

            // 2. Load real version analytics (never fabricated)
            const analyticsRes = await supabase.rpc('admin_get_app_version_analytics', {
                p_platform: targetPlatform,
            });
            if (!analyticsRes.error && analyticsRes.data) {
                setAnalytics({
                    total_users: Number(analyticsRes.data.total_users || 0),
                    latest_version_users: Number(analyticsRes.data.latest_version_users || 0),
                    below_minimum_users: Number(analyticsRes.data.below_minimum_users || 0),
                    older_version_users: Number(analyticsRes.data.older_version_users || 0),
                    distribution: Array.isArray(analyticsRes.data.distribution)
                        ? analyticsRes.data.distribution
                        : [],
                    has_telemetry: Boolean(analyticsRes.data.has_telemetry),
                });
            } else {
                setAnalytics({
                    total_users: 0,
                    latest_version_users: 0,
                    below_minimum_users: 0,
                    older_version_users: 0,
                    distribution: [],
                    has_telemetry: false,
                });
            }

            // 3. Load immutable audit trail
            const auditRes = await supabase
                .from('app_version_control_audit')
                .select('*')
                .eq('platform', targetPlatform)
                .order('created_at', { ascending: false })
                .limit(15);

            if (!auditRes.error && Array.isArray(auditRes.data)) {
                setAuditLogs(auditRes.data);
            } else {
                setAuditLogs([]);
            }
        } catch (err) {
            console.error('[AppVersionControl] Load error:', err);
            toast.error('Failed to load app version configuration.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [platform]);

    useEffect(() => {
        setLoading(true);
        loadAll(platform);
    }, [platform, loadAll]);

    const hasUnsavedChanges = useMemo(() => {
        const fields = [
            'latest_version',
            'latest_version_code',
            'minimum_supported_version',
            'minimum_supported_version_code',
            'update_mode',
            'update_title',
            'update_message',
            'store_url',
            'is_active',
        ];
        return fields.some((k) => String(form[k] ?? '') !== String(savedConfig[k] ?? ''));
    }, [form, savedConfig]);

    const validationErrors = useMemo(() => validateVersionControlForm(form), [form]);

    const effectiveStatusMeta = useMemo(() => {
        if (!savedConfig.is_active) return UPDATE_MODE_META.disabled;
        return UPDATE_MODE_META[savedConfig.update_mode] || UPDATE_MODE_META.disabled;
    }, [savedConfig]);

    const handleField = (field, value) => {
        setForm((prev) => ({ ...prev, [field]: value }));
    };

    const handleRequestSave = () => {
        if (!canManage) {
            toast.error('Access Denied: settings.manage permission is required.');
            return;
        }
        if (validationErrors.length > 0) {
            toast.error(validationErrors[0]);
            return;
        }
        setConfirmOpen(true);
    };

    const handleConfirmSave = async () => {
        setConfirmOpen(false);
        setSaving(true);
        try {
            const { data, error } = await supabase.rpc('admin_update_app_version_control', {
                p_platform: platform,
                p_latest_version: String(form.latest_version).trim(),
                p_latest_version_code: Number(form.latest_version_code),
                p_minimum_supported_version: String(form.minimum_supported_version).trim(),
                p_minimum_supported_version_code: Number(form.minimum_supported_version_code),
                p_update_mode: form.update_mode,
                p_update_title: String(form.update_title || 'Update Required').trim(),
                p_update_message: String(form.update_message).trim(),
                p_store_url: String(form.store_url).trim(),
                p_is_active: Boolean(form.is_active),
                p_reason: reason.trim() || `Updated ${platform} version control (${form.update_mode})`,
            });

            if (error) throw error;

            toast.success(
                `App version configuration saved for ${platform === 'android' ? 'Android' : 'iOS'}!`
            );
            setReason('');
            await loadAll(platform);
            if (data?.config) {
                setSavedConfig((prev) => ({ ...prev, ...data.config }));
            }
        } catch (err) {
            console.error('[AppVersionControl] Save error:', err);
            toast.error(err.message || 'Failed to save version configuration.');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-gray-400">
                <RefreshCw className="w-8 h-8 animate-spin mb-3 text-amber-500" />
                <p className="text-sm font-medium">Loading version control center…</p>
            </div>
        );
    }

    return (
        <div className="space-y-6" data-testid="app-version-control-section">
            {/* ── Header ──────────────────────────────────────────────────── */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-gray-100 shadow-sm">
                <div>
                    <div className="flex items-center gap-2.5 mb-1">
                        <span className="p-2 rounded-xl bg-amber-50 text-amber-600">
                            <Smartphone className="w-5 h-5" />
                        </span>
                        <div>
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
                                Settings → App Management → Version Control
                            </div>
                            <h2 className="text-lg font-extrabold text-gray-900 tracking-tight">
                                App Version Control Center
                            </h2>
                        </div>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                        Control minimum supported Android versions, enforce mandatory updates, and monitor real version adoption without releasing a new APK.
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
                        <button
                            type="button"
                            onClick={() => setPlatform('android')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                platform === 'android'
                                    ? 'bg-gray-900 text-amber-400 shadow-sm'
                                    : 'text-gray-600 hover:text-gray-900'
                            }`}
                            data-testid="platform-android-btn"
                        >
                            Android
                        </button>
                        <button
                            type="button"
                            onClick={() => setPlatform('ios')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                platform === 'ios'
                                    ? 'bg-gray-900 text-amber-400 shadow-sm'
                                    : 'text-gray-600 hover:text-gray-900'
                            }`}
                            data-testid="platform-ios-btn"
                        >
                            iOS (Future)
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => { setRefreshing(true); loadAll(platform); }}
                        disabled={refreshing || saving}
                        className="px-3 py-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 text-xs font-semibold flex items-center gap-1.5 transition-all"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                </div>
            </div>

            {migrationMissing && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-bold">Database migration not applied yet</p>
                        <p className="text-amber-800 mt-0.5">
                            Apply <code>supabase/migrations/20261223200000_app_version_control_system.sql</code> after explicit approval to enable persistent saving, real telemetry analytics, and audit logging.
                        </p>
                    </div>
                </div>
            )}

            {!canManage && (
                <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 flex items-center gap-2.5 text-xs font-semibold text-gray-600">
                    <Lock className="w-4 h-4 text-gray-500" />
                    Read-only view — modifying version policies requires <code>settings.manage</code> permission.
                </div>
            )}

            {/* ── Summary KPI Cards ───────────────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Latest Available
                    </p>
                    <p className="text-2xl font-black text-gray-900 mt-1" data-testid="kpi-latest-version">
                        v{savedConfig.latest_version}
                    </p>
                    <p className="text-[11px] text-gray-500 font-semibold">
                        Code: {savedConfig.latest_version_code}
                    </p>
                </div>

                <div className="bg-white rounded-2xl border border-amber-200/80 shadow-sm p-4 bg-gradient-to-br from-amber-50/40 to-white">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                        Minimum Supported
                    </p>
                    <p className="text-2xl font-black text-gray-900 mt-1" data-testid="kpi-min-version">
                        v{savedConfig.minimum_supported_version}
                    </p>
                    <p className="text-[11px] text-amber-700 font-semibold">
                        Code: {savedConfig.minimum_supported_version_code}
                    </p>
                </div>

                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Update Enforcement
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${effectiveStatusMeta.badgeClass}`}
                            data-testid="kpi-update-status"
                        >
                            <span className={`w-1.5 h-1.5 rounded-full ${effectiveStatusMeta.dotClass}`} />
                            {effectiveStatusMeta.short}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${savedConfig.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                            {savedConfig.is_active ? 'Active' : 'Inactive'}
                        </span>
                    </div>
                </div>

                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Outdated Users
                    </p>
                    <p className="text-2xl font-black text-gray-900 mt-1" data-testid="kpi-outdated-users">
                        {analytics.has_telemetry ? analytics.below_minimum_users.toLocaleString() : '—'}
                    </p>
                    <p className="text-[11px] text-gray-500 font-medium">
                        {analytics.has_telemetry
                            ? `Below v${savedConfig.minimum_supported_version} (of ${analytics.total_users})`
                            : 'No telemetry yet'}
                    </p>
                </div>

                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Last Updated
                    </p>
                    <p className="text-xs font-bold text-gray-900 mt-2">
                        {savedConfig.updated_at ? formatDate(savedConfig.updated_at) : 'Default Seed'}
                    </p>
                    <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        {savedConfig.updated_by_email || savedConfig.updated_by_name || 'System'}
                    </p>
                </div>
            </div>

            {/* ── Main Grid: Configuration Form + Live Preview ────────────── */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* Configuration Form */}
                <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="text-sm font-extrabold text-gray-900">
                                {platform === 'android' ? 'Android' : 'iOS'} Version Policy Configuration
                            </h3>
                            <p className="text-[11px] text-gray-500">
                                Comparisons strictly use integer versionCode (never string versionName).
                            </p>
                        </div>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <span className="text-xs font-bold text-gray-700">
                                {form.is_active ? 'Active' : 'Inactive'}
                            </span>
                            <input
                                type="checkbox"
                                className="sr-only peer"
                                disabled={!canManage || saving}
                                checked={Boolean(form.is_active)}
                                onChange={(e) => handleField('is_active', e.target.checked)}
                                data-testid="toggle-config-active"
                            />
                            <div className="w-11 h-6 bg-gray-200 rounded-full relative peer peer-checked:bg-emerald-500 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                        </label>
                    </div>

                    {/* Version inputs */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Latest Version
                            </label>
                            <input
                                type="text"
                                value={form.latest_version}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('latest_version', e.target.value)}
                                placeholder="1.4.7"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-400/20 outline-none disabled:opacity-60"
                                data-testid="input-latest-version"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Latest Version Code
                            </label>
                            <input
                                type="number"
                                min="1"
                                step="1"
                                value={form.latest_version_code}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('latest_version_code', e.target.value)}
                                placeholder="147"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-400/20 outline-none disabled:opacity-60"
                                data-testid="input-latest-version-code"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Minimum Supported Version
                            </label>
                            <input
                                type="text"
                                value={form.minimum_supported_version}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('minimum_supported_version', e.target.value)}
                                placeholder="1.4.7"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-400/20 outline-none disabled:opacity-60"
                                data-testid="input-min-version"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Minimum Supported Version Code
                            </label>
                            <input
                                type="number"
                                min="1"
                                step="1"
                                value={form.minimum_supported_version_code}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('minimum_supported_version_code', e.target.value)}
                                placeholder="147"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-400/20 outline-none disabled:opacity-60"
                                data-testid="input-min-version-code"
                            />
                        </div>
                    </div>

                    {/* Update Mode selector */}
                    <div>
                        <label className="text-[11px] font-bold text-gray-600 block mb-2">
                            Update Mode
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {['optional', 'mandatory', 'disabled'].map((mode) => {
                                const meta = UPDATE_MODE_META[mode];
                                const selected = form.update_mode === mode;
                                return (
                                    <button
                                        key={mode}
                                        type="button"
                                        disabled={!canManage || saving}
                                        onClick={() => handleField('update_mode', mode)}
                                        className={`text-left p-3 rounded-xl border-2 transition-all ${
                                            selected
                                                ? mode === 'mandatory'
                                                    ? 'border-red-500 bg-red-50/60'
                                                    : mode === 'optional'
                                                        ? 'border-amber-500 bg-amber-50/60'
                                                        : 'border-gray-900 bg-gray-50'
                                                : 'border-gray-200 bg-white hover:border-gray-300'
                                        } disabled:opacity-60`}
                                        data-testid={`mode-${mode}-btn`}
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="text-xs font-extrabold text-gray-900">
                                                {meta.label}
                                            </span>
                                            {selected && <Check className="w-3.5 h-3.5 text-gray-900" />}
                                        </div>
                                        <p className="text-[10.5px] leading-snug text-gray-500">
                                            {meta.desc}
                                        </p>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Title & Message */}
                    <div className="space-y-3">
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Update Heading
                            </label>
                            <input
                                type="text"
                                value={form.update_title}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('update_title', e.target.value)}
                                placeholder="Update Required"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm font-semibold text-gray-900 focus:bg-white focus:border-amber-500 outline-none disabled:opacity-60"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Update Message
                            </label>
                            <textarea
                                rows={3}
                                value={form.update_message}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('update_message', e.target.value)}
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm text-gray-900 focus:bg-white focus:border-amber-500 outline-none resize-none disabled:opacity-60"
                                data-testid="input-update-message"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Play Store Update URL
                            </label>
                            <input
                                type="url"
                                value={form.store_url}
                                disabled={!canManage || saving}
                                onChange={(e) => handleField('store_url', e.target.value)}
                                placeholder="https://play.google.com/store/apps/details?id=com.xpool.app"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-800 focus:bg-white focus:border-amber-500 outline-none disabled:opacity-60"
                                data-testid="input-store-url"
                            />
                        </div>
                        <div>
                            <label className="text-[11px] font-bold text-gray-600 block mb-1">
                                Audit Change Reason (Optional)
                            </label>
                            <input
                                type="text"
                                value={reason}
                                disabled={!canManage || saving}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="e.g. Enforce critical payment & safety update 1.4.7"
                                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 focus:border-amber-500 outline-none disabled:opacity-60"
                            />
                        </div>
                    </div>

                    {/* Validation Errors */}
                    {validationErrors.length > 0 && (
                        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-1">
                            {validationErrors.map((err, idx) => (
                                <div key={idx} className="flex items-center gap-1.5 font-semibold">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    <span>{err}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
                        <div className="text-[11px] text-gray-500 flex items-center gap-1.5">
                            <Info className="w-3.5 h-3.5 text-amber-500" />
                            Changes take effect automatically on next app start, resume, or login.
                        </div>
                        <div className="flex items-center gap-2">
                            {hasUnsavedChanges && (
                                <button
                                    type="button"
                                    onClick={() => setForm(savedConfig)}
                                    disabled={saving}
                                    className="px-3.5 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold"
                                >
                                    Discard
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleRequestSave}
                                disabled={!canManage || saving || validationErrors.length > 0}
                                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs font-extrabold flex items-center gap-2 shadow-md shadow-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
                                data-testid="save-version-config-btn"
                            >
                                <Save className="w-4 h-4" />
                                {saving ? 'Saving…' : 'Save Configuration'}
                            </button>
                        </div>
                    </div>
                </div>

                {/* Live Mobile Screen Preview */}
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 flex flex-col">
                    <div className="flex items-center gap-2 mb-3">
                        <Sparkles className="w-4 h-4 text-amber-500" />
                        <h3 className="text-sm font-extrabold text-gray-900">User Screen Preview</h3>
                    </div>

                    <div className="flex-1 rounded-3xl border-[6px] border-gray-900 bg-white p-5 flex flex-col items-center justify-center text-center shadow-inner relative overflow-hidden">
                        <div className="absolute -top-12 left-1/2 -translate-x-1/2 w-48 h-28 rounded-full bg-amber-300/30 blur-2xl pointer-events-none" />
                        <span className="inline-flex items-center px-3 py-1 rounded-full bg-gray-900 text-amber-400 text-[10px] font-black tracking-widest mb-4">
                            XPOOL
                        </span>
                        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-500 text-gray-900 flex items-center justify-center shadow-lg shadow-amber-400/30 mb-3">
                            <ShieldAlert className="w-7 h-7" />
                        </div>
                        <h4 className="text-base font-black text-gray-900 mb-1.5">
                            {form.update_title || 'Update Required'}
                        </h4>
                        <p className="text-[11px] text-gray-500 leading-relaxed mb-4">
                            {form.update_message || 'Please update to the latest version of XPOOL.'}
                        </p>
                        <div className="w-full flex items-center justify-center gap-2 bg-gray-50 border border-gray-200 rounded-xl p-2 mb-4">
                            <div className="flex-1 bg-white rounded-lg border border-gray-200 py-1.5 px-2">
                                <div className="text-[8px] font-bold uppercase text-gray-400">Current</div>
                                <div className="text-xs font-black text-gray-500">1.2.2</div>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <div className="flex-1 bg-amber-50 rounded-lg border border-amber-300 py-1.5 px-2">
                                <div className="text-[8px] font-bold uppercase text-amber-700">Required</div>
                                <div className="text-xs font-black text-gray-900">
                                    {form.update_mode === 'optional' ? form.latest_version : form.minimum_supported_version}
                                </div>
                            </div>
                        </div>
                        <div className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 text-gray-900 font-black text-xs tracking-wide flex items-center justify-center gap-1.5 shadow-md shadow-amber-400/30">
                            <ExternalLink className="w-3.5 h-3.5" />
                            UPDATE NOW
                        </div>
                        {form.update_mode === 'optional' && (
                            <span className="mt-2.5 text-[10px] font-bold text-gray-400">
                                Dismissible in Optional mode
                            </span>
                        )}
                        {form.update_mode === 'mandatory' && (
                            <span className="mt-2.5 text-[10px] font-bold text-red-600">
                                No Skip button — hard block enabled
                            </span>
                        )}
                        {form.update_mode === 'disabled' && (
                            <span className="mt-2.5 text-[10px] font-bold text-gray-400">
                                Prompt hidden while Disabled
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {/* ── Real Version Analytics ──────────────────────────────────── */}
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                        <BarChart3 className="w-4.5 h-4.5 text-amber-500" />
                        <h3 className="text-sm font-extrabold text-gray-900">
                            Version Distribution &amp; Telemetry
                        </h3>
                    </div>
                    <span className="text-[11px] font-semibold text-gray-500 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {analytics.total_users.toLocaleString()} tracked users
                    </span>
                </div>

                {!analytics.has_telemetry ? (
                    <div className="p-8 text-center rounded-xl bg-gray-50 border border-dashed border-gray-200">
                        <Smartphone className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                        <p className="text-sm font-bold text-gray-700">No version telemetry collected yet</p>
                        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
                            Counts are never fabricated. Real version adoption populates automatically once authenticated users open the updated Android APK.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                                <p className="text-[10px] font-bold uppercase text-emerald-700">On Latest Version</p>
                                <p className="text-xl font-black text-emerald-900 mt-0.5">
                                    {analytics.latest_version_users.toLocaleString()}
                                </p>
                            </div>
                            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200">
                                <p className="text-[10px] font-bold uppercase text-red-700">Below Minimum</p>
                                <p className="text-xl font-black text-red-900 mt-0.5">
                                    {analytics.below_minimum_users.toLocaleString()}
                                </p>
                            </div>
                            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                                <p className="text-[10px] font-bold uppercase text-amber-700">Older Versions (Total)</p>
                                <p className="text-xl font-black text-amber-900 mt-0.5">
                                    {analytics.older_version_users.toLocaleString()}
                                </p>
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                                        <th className="py-2 pr-4">Version</th>
                                        <th className="py-2 pr-4">Code</th>
                                        <th className="py-2 pr-4">Status</th>
                                        <th className="py-2 pr-4">Users</th>
                                        <th className="py-2 w-1/3">Share</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50 text-xs">
                                    {analytics.distribution.map((row) => (
                                        <tr key={`${row.app_version}-${row.app_version_code}`}>
                                            <td className="py-2.5 pr-4 font-bold text-gray-900">
                                                v{row.app_version}
                                            </td>
                                            <td className="py-2.5 pr-4 font-mono text-gray-600">
                                                {row.app_version_code}
                                            </td>
                                            <td className="py-2.5 pr-4">
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                    row.status === 'below_minimum'
                                                        ? 'bg-red-50 text-red-700'
                                                        : row.status === 'outdated_optional'
                                                            ? 'bg-amber-50 text-amber-700'
                                                            : 'bg-emerald-50 text-emerald-700'
                                                }`}>
                                                    {row.status === 'below_minimum'
                                                        ? 'Below Minimum'
                                                        : row.status === 'outdated_optional'
                                                            ? 'Outdated'
                                                            : 'Latest'}
                                                </span>
                                            </td>
                                            <td className="py-2.5 pr-4 font-bold text-gray-800">
                                                {Number(row.user_count).toLocaleString()}
                                            </td>
                                            <td className="py-2.5">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                                                        <div
                                                            className={`h-full rounded-full ${
                                                                row.status === 'below_minimum'
                                                                    ? 'bg-red-500'
                                                                    : row.status === 'outdated_optional'
                                                                        ? 'bg-amber-500'
                                                                        : 'bg-emerald-500'
                                                            }`}
                                                            style={{ width: `${Math.min(100, Number(row.percentage || 0))}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-[11px] font-semibold text-gray-500 w-11 text-right">
                                                        {row.percentage}%
                                                    </span>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* ── Immutable Audit Log ─────────────────────────────────────── */}
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center gap-2 mb-4">
                    <History className="w-4.5 h-4.5 text-amber-500" />
                    <h3 className="text-sm font-extrabold text-gray-900">
                        Configuration Audit History
                    </h3>
                </div>

                {auditLogs.length === 0 ? (
                    <p className="text-xs text-gray-500 py-4 text-center">
                        No configuration changes recorded yet for {platform}.
                    </p>
                ) : (
                    <div className="space-y-2.5">
                        {auditLogs.map((log) => (
                            <div
                                key={log.id}
                                className="p-3.5 rounded-xl bg-gray-50 border border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                                <div className="space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-bold text-gray-900">
                                            {log.operator_email || 'System'}
                                        </span>
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-200 text-gray-700 capitalize">
                                            {log.operator_role || 'admin'}
                                        </span>
                                        <span className="text-gray-500">
                                            min code: <strong>{log.previous_config?.minimum_supported_version_code ?? '—'}</strong>
                                            {' → '}
                                            <strong className="text-gray-900">{log.new_config?.minimum_supported_version_code ?? '—'}</strong>
                                            {' · '}
                                            mode: <strong className="capitalize">{log.new_config?.update_mode ?? '—'}</strong>
                                        </span>
                                    </div>
                                    {log.reason && (
                                        <p className="text-[11px] text-gray-500">{log.reason}</p>
                                    )}
                                </div>
                                <div className="text-[11px] text-gray-400 flex items-center gap-1 shrink-0">
                                    <Clock className="w-3 h-3" />
                                    {formatDate(log.created_at)}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Confirmation Modal ──────────────────────────────────────── */}
            <AnimatePresence>
                {confirmOpen && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4"
                        data-testid="version-save-confirm-modal"
                    >
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.95, opacity: 0 }}
                            className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-6 border border-gray-100"
                        >
                            <div className="flex items-start justify-between gap-3 mb-4">
                                <div className="flex items-center gap-3">
                                    <div className={`p-2.5 rounded-2xl ${form.update_mode === 'mandatory' && form.is_active ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
                                        {form.update_mode === 'mandatory' && form.is_active ? (
                                            <ShieldAlert className="w-6 h-6" />
                                        ) : (
                                            <CheckCircle2 className="w-6 h-6" />
                                        )}
                                    </div>
                                    <div>
                                        <h3 className="text-base font-black text-gray-900">
                                            Confirm Configuration Update
                                        </h3>
                                        <p className="text-xs text-gray-500">
                                            Platform: <strong className="capitalize">{platform}</strong>
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setConfirmOpen(false)}
                                    className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>

                            {form.update_mode === 'mandatory' && form.is_active && (
                                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold mb-4">
                                    Users below <strong>v{form.minimum_supported_version} (code {form.minimum_supported_version_code})</strong> will be blocked until they update via Google Play.
                                </div>
                            )}

                            <div className="bg-gray-50 rounded-2xl p-4 space-y-2 text-xs mb-5 border border-gray-100">
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Latest Version</span>
                                    <span className="font-bold text-gray-900">v{form.latest_version} ({form.latest_version_code})</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Minimum Supported</span>
                                    <span className="font-bold text-gray-900">v{form.minimum_supported_version} ({form.minimum_supported_version_code})</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Update Mode</span>
                                    <span className="font-bold capitalize text-gray-900">{form.update_mode}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-500">Status</span>
                                    <span className="font-bold text-gray-900">{form.is_active ? 'Active' : 'Inactive'}</span>
                                </div>
                            </div>

                            <div className="flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setConfirmOpen(false)}
                                    className="px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleConfirmSave}
                                    className={`px-5 py-2.5 rounded-xl text-white text-xs font-extrabold shadow-md ${
                                        form.update_mode === 'mandatory' && form.is_active
                                            ? 'bg-red-600 hover:bg-red-700'
                                            : 'bg-amber-500 hover:bg-amber-600'
                                    }`}
                                    data-testid="confirm-save-version-btn"
                                >
                                    Apply Changes
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
