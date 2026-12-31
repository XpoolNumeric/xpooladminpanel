import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
    Bell, Send, Users, AlertCircle, CheckCircle2, Info, Sparkles,
    Smartphone, Loader2, TrendingUp, Clock, Shield, Gift, Zap,
    Trash2, RefreshCw, CheckCheck, AlertTriangle, Check,
    ImagePlus, UploadCloud, X, Calendar, History, Eye, Tag, Link2, Ban
} from 'lucide-react';
import { supabase, getSupabaseConfigError } from '../supabaseClient';
import {
    BroadcastClientError,
    diagnoseBroadcastError,
    logSanitizedBroadcastError,
} from '../utils/broadcastDiagnostics';
import toast from 'react-hot-toast';
import PageLayout from './shared/PageLayout';
import { motion, AnimatePresence } from 'framer-motion';
import XpoolBrand from './shared/XpoolBrand';
import { useStaffAuth } from '../context/StaffAuthContext';
import {
    uploadNotificationImage,
    cleanupUnusedNotificationImage,
    formatBytes,
    UploadedNotificationMedia,
} from '../utils/notificationImageHelper';
import { generatePushCopyWithOpenRouter } from '../utils/adminAiService';
import {
    parseIstDateTimeInputToUtcIso,
    getIstDateTimeInputValue,
    formatIstTimestamp,
    formatScheduleCountdown,
    formatDurationMs,
} from '../utils/istTime';

// ─── Types ───────────────────────────────────────────────────────────────────
type NotificationType = 'info' | 'success' | 'alert';
type NotificationCategory = 'offers' | 'updates' | 'safety';
type TargetAudience = 'all' | 'drivers' | 'passengers';
type AITone = 'casual' | 'urgent' | 'professional' | 'inspirational';
type ConsoleTab = 'compose' | 'history';

interface BroadcastRecord {
    id: string;
    title: string;
    message: string;
    type: NotificationType;
    category: NotificationCategory;
    target_audience: TargetAudience;
    image_url: string | null;
    image_path: string | null;
    deep_link: string | null;
    scheduled_for: string | null;
    status: 'draft' | 'scheduled' | 'processing' | 'sending' | 'sent' | 'partial' | 'failed' | 'cancelled' | 'expired';
    total_recipients: number;
    total_tokens: number;
    delivered_count: number;
    failed_count: number;
    permanent_failed_count?: number;
    retryable_failed_count?: number;
    invalidated_tokens_count?: number;
    pending_count?: number;
    error_summary: string | null;
    last_error?: string | null;
    started_at?: string | null;
    completed_at?: string | null;
    last_attempt_at?: string | null;
    attempt_count?: number;
    max_attempts?: number;
    next_retry_at?: string | null;
    sent_at: string | null;
    created_at: string;
    expires_at?: string | null;
    content_deleted_at?: string | null;
    image_deleted_at?: string | null;
    cleanup_status?: 'pending' | 'in_progress' | 'completed' | 'partial_failed' | 'failed' | 'skipped' | null;
    cleanup_attempts?: number;
    last_cleanup_error?: string | null;
}

const EXPIRED_TITLE = 'Expired Notification';
const EXPIRED_BODY = 'This notification has expired and its content has been automatically removed.';

function isBroadcastExpired(record: Pick<BroadcastRecord, 'status' | 'expires_at' | 'content_deleted_at'>, nowMs = Date.now()): boolean {
    if (record.status === 'expired' || Boolean(record.content_deleted_at)) return true;
    if (record.expires_at && ['sent', 'partial'].includes(record.status)) {
        const expMs = new Date(record.expires_at).getTime();
        return Number.isFinite(expMs) && expMs <= nowMs;
    }
    return false;
}

function getEffectiveBroadcastDisplay(record: BroadcastRecord, nowMs = Date.now()) {
    const expired = isBroadcastExpired(record, nowMs);
    if (expired) {
        return {
            isExpired: true,
            title: EXPIRED_TITLE,
            message: EXPIRED_BODY,
            imageUrl: null,
            hadImage: Boolean(record.image_url || record.image_path || record.image_deleted_at),
        };
    }
    return {
        isExpired: false,
        title: record.title,
        message: record.message,
        imageUrl: record.image_url,
        hadImage: Boolean(record.image_url || record.image_path),
    };
}

function formatValiditySummary(record: BroadcastRecord, nowMs = Date.now()): {
    label: string;
    subLabel: string | null;
    toneClass: string;
} {
    if (record.status === 'scheduled' || record.status === 'draft' || record.status === 'processing' || record.status === 'sending') {
        return {
            label: 'Starts on send',
            subLabel: '7-day validity',
            toneClass: 'text-gray-400',
        };
    }
    if (record.status === 'cancelled' || (record.status === 'failed' && !record.sent_at)) {
        return { label: '—', subLabel: null, toneClass: 'text-gray-400' };
    }

    const effectiveExpiresAt =
        record.expires_at ||
        (record.sent_at ? new Date(new Date(record.sent_at).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString() : null);

    if (!effectiveExpiresAt) {
        return { label: '—', subLabel: null, toneClass: 'text-gray-400' };
    }

    const expMs = new Date(effectiveExpiresAt).getTime();
    const expired = isBroadcastExpired(record, nowMs);

    if (expired) {
        const cleanupLabel =
            record.cleanup_status === 'completed'
                ? 'Auto-cleaned'
                : record.cleanup_status === 'partial_failed'
                    ? 'Media retry queued'
                    : record.cleanup_status === 'in_progress'
                        ? 'Cleaning now…'
                        : record.cleanup_status === 'failed'
                            ? 'Cleanup retry queued'
                            : 'Cleanup pending';
        return {
            label: 'Expired',
            subLabel: cleanupLabel,
            toneClass: 'text-slate-600',
        };
    }

    const remainingMs = Math.max(0, expMs - nowMs);
    const totalHours = Math.floor(remainingMs / (60 * 60 * 1000));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;

    const label =
        days >= 2
            ? `${days} days remaining`
            : days === 1
                ? `1 day ${hours}h left`
                : totalHours >= 1
                    ? `${totalHours}h remaining`
                    : 'Expires soon';

    return {
        label,
        subLabel: `Exp: ${formatIstTimestamp(effectiveExpiresAt)}`,
        toneClass: days < 1 ? 'text-amber-600' : 'text-emerald-600',
    };
}

function formatHumanDeliveryError(record: Pick<BroadcastRecord, 'last_error' | 'error_summary' | 'failed_count' | 'invalidated_tokens_count'>): string | null {
    const raw = (record.last_error || record.error_summary || '').trim();
    if (!raw) return null;

    // Never show raw JSON walls from Firebase API responses
    if (raw.startsWith('{') || raw.includes('type.googleapis.com/google.firebase.fcm') || raw.includes('"errorCode"')) {
        const upper = raw.toUpperCase();
        const count = record.invalidated_tokens_count || record.failed_count || 1;
        const noun = count === 1 ? 'device skipped' : 'devices skipped';
        if (upper.includes('UNREGISTER') || upper.includes('NOT_FOUND')) {
            return `${count} ${noun} — FCM registration expired or unregistered (auto-deactivated).`;
        }
        if (upper.includes('QUOTA_EXCEEDED')) {
            return 'Firebase delivery quota reached — eligible retries scheduled automatically.';
        }
        if (upper.includes('THIRD_PARTY_AUTH') || upper.includes('PERMISSION_DENIED') || upper.includes('UNAUTHENTICATED')) {
            return 'Firebase authentication or IAM permission error — check server credentials.';
        }
        if (upper.includes('INVALID_ARGUMENT')) {
            return `${count} ${noun} — invalid FCM payload or token format.`;
        }
        return `${count} ${noun} — Firebase rejected delivery.`;
    }
    return raw;
}

interface SchedulerRunRecord {
    id: string;
    trigger_source: string;
    started_at: string;
    completed_at: string | null;
    duration_ms: number | null;
    status: string;
    recovered_stale_count: number;
    due_found_count: number;
    dispatched_count: number;
    failed_count: number;
    error_message: string | null;
}

interface SchedulerHealthState {
    health_status: 'active' | 'delayed' | 'failed';
    reason: string;
    cron_active: boolean;
    cron_schedule: string;
    last_worker_run_at: string | null;
    last_worker_status: string | null;
    last_worker_duration_ms: number | null;
    last_worker_error: string | null;
    overdue_count: number;
    stuck_count: number;
    retry_pending_count: number;
    recent_runs: SchedulerRunRecord[];
}

interface CampaignExecutionLog {
    id: string;
    attempt_number: number;
    trigger_source: string;
    status: string;
    started_at: string;
    completed_at: string | null;
    duration_ms: number | null;
    total_recipients: number;
    total_tokens: number;
    delivered_count: number;
    failed_count: number;
    purged_count: number;
    error_details: string | null;
    next_retry_at: string | null;
}

interface QuickTemplate {
    id: string;
    name: string;
    title: string;
    message: string;
    type: NotificationType;
    category: NotificationCategory;
    audience: TargetAudience;
    icon: React.ReactNode;
}

// ─── Constants ───────────────────────────────────────────────────────────────
const TITLE_MAX = 48;
const MESSAGE_MAX = 160;

const AUDIENCE_OPTIONS: { id: TargetAudience; label: string; icon: React.ReactNode }[] = [
    { id: 'all', label: 'Everyone', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'drivers', label: 'Drivers', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'passengers', label: 'Passengers', icon: <Clock className="w-3.5 h-3.5" /> },
];

const CATEGORY_OPTIONS: { id: NotificationCategory; label: string; badge: string }[] = [
    { id: 'offers', label: 'Offers & Promos', badge: 'bg-amber-100 text-amber-800' },
    { id: 'updates', label: 'Platform Updates', badge: 'bg-emerald-100 text-emerald-800' },
    { id: 'safety', label: 'Safety Alerts', badge: 'bg-blue-100 text-blue-800' },
];

const DEEP_LINK_OPTIONS: { value: string; label: string }[] = [
    { value: 'notifications', label: 'Notifications Inbox (Default)' },
    { value: 'home', label: 'Home / Book a Ride' },
    { value: 'bookings', label: 'My Bookings' },
    { value: 'wallet', label: 'Wallet & Offers' },
    { value: 'support', label: 'Help & Support' },
];

const TONE_OPTIONS: { value: AITone; label: string }[] = [
    { value: 'casual', label: '😊 Casual' },
    { value: 'urgent', label: '⚡ Urgent' },
    { value: 'professional', label: '💼 Professional' },
    { value: 'inspirational', label: '✨ Inspirational' },
];

const TYPE_CONFIG = {
    info: { icon: Info, color: 'text-blue-500', bg: 'bg-blue-50', activeBg: 'bg-blue-100', ring: 'ring-blue-200' },
    success: { icon: CheckCircle2, color: 'text-emerald-500', bg: 'bg-emerald-50', activeBg: 'bg-emerald-100', ring: 'ring-emerald-200' },
    alert: { icon: AlertCircle, color: 'text-red-500', bg: 'bg-red-50', activeBg: 'bg-red-100', ring: 'ring-red-200' },
} as const;

const STATUS_STYLE: Record<string, string> = {
    sent: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    partial: 'bg-amber-100 text-amber-800 border-amber-200',
    scheduled: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    processing: 'bg-sky-100 text-sky-800 border-sky-200 animate-pulse',
    sending: 'bg-sky-100 text-sky-800 border-sky-200 animate-pulse',
    failed: 'bg-red-100 text-red-700 border-red-200',
    cancelled: 'bg-gray-100 text-gray-500 border-gray-200',
    expired: 'bg-slate-100 text-slate-600 border-slate-300',
    draft: 'bg-gray-100 text-gray-700 border-gray-200',
};

const QUICK_TEMPLATES: QuickTemplate[] = [
    { id: 'promo', name: 'Promo', title: '🎉 Special Offer Inside!', message: 'Enjoy 20% off your next 3 rides! Use code: XP2025', type: 'success', category: 'offers', audience: 'all', icon: <Gift className="w-3.5 h-3.5" /> },
    { id: 'safety', name: 'Safety', title: '🛡️ Safety First', message: 'Share your live trip link with loved ones for added security.', type: 'alert', category: 'safety', audience: 'all', icon: <Shield className="w-3.5 h-3.5" /> },
    { id: 'driver', name: 'Bonus', title: '💰 Driver Bonus Active', message: 'Complete 10 rides today & earn an extra ₹250 bonus! Limited time.', type: 'success', category: 'offers', audience: 'drivers', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'passenger', name: 'Update', title: '✨ Faster Ride Matching', message: 'New nearby scheduled rides now match you with verified drivers faster.', type: 'info', category: 'updates', audience: 'passengers', icon: <Clock className="w-3.5 h-3.5" /> },
    { id: 'urgent', name: 'Alert', title: '⚠️ Weather Advisory', message: 'Heavy rain expected in parts of the city. Plan pickups early and travel safe!', type: 'alert', category: 'safety', audience: 'all', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
];

// ─── Component ───────────────────────────────────────────────────────────────
const PushNotifications = () => {
    const { hasPermission } = useStaffAuth();
    const canManage = hasPermission('notifications.manage');

    const [activeTab, setActiveTab] = useState<ConsoleTab>('compose');

    // Form state
    const [title, setTitle] = useState('');
    const [message, setMessage] = useState('');
    const [type, setType] = useState<NotificationType>('info');
    const [category, setCategory] = useState<NotificationCategory>('updates');
    const [target, setTarget] = useState<TargetAudience>('all');
    const [deepLink, setDeepLink] = useState('notifications');
    const [aiTone, setAiTone] = useState<AITone>('professional');

    // Scheduling
    const [sendMode, setSendMode] = useState<'now' | 'schedule'>('now');
    const [scheduledFor, setScheduledFor] = useState('');

    // Image state
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [uploadedMedia, setUploadedMedia] = useState<UploadedNotificationMedia | null>(null);
    const [uploadProgress, setUploadProgress] = useState<number>(0);
    const [isUploadingImage, setIsUploadingImage] = useState(false);
    const [imageError, setImageError] = useState<string | null>(null);
    const [isDraggingImage, setIsDraggingImage] = useState(false);

    // UI state
    const [isSending, setIsSending] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [audienceCount, setAudienceCount] = useState<number | null>(null);
    const [isLoadingCount, setIsLoadingCount] = useState(false);
    const [keepAfterSend, setKeepAfterSend] = useState(false);
    const [showConfirmModal, setShowConfirmModal] = useState(false);
    const [lastSentCount, setLastSentCount] = useState<number | null>(null);
    const [sendError, setSendError] = useState<string | null>(null);
    const [lastBroadcastTelemetry, setLastBroadcastTelemetry] = useState<{
        status: string;
        totalRecipients: number;
        totalTokens: number;
        deliveredCount: number;
        failedCount: number;
        purgedCount: number;
    } | null>(null);
    const idempotencyKeyRef = useRef<string | null>(null);

    // History & scheduler telemetry state
    const [history, setHistory] = useState<BroadcastRecord[]>([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historySearch, setHistorySearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [previewBroadcast, setPreviewBroadcast] = useState<BroadcastRecord | null>(null);
    const [previewLogs, setPreviewLogs] = useState<CampaignExecutionLog[]>([]);
    const [deleteTarget, setDeleteTarget] = useState<BroadcastRecord | null>(null);
    const [deleteInAppCopies, setDeleteInAppCopies] = useState(true);
    const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
    const [processingActionId, setProcessingActionId] = useState<string | null>(null);
    const [schedulerHealth, setSchedulerHealth] = useState<SchedulerHealthState | null>(null);
    const [showSchedulerLogs, setShowSchedulerLogs] = useState(false);
    const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

    const isTitleValid = title.length <= TITLE_MAX;
    const isMessageValid = message.length <= MESSAGE_MAX;
    const isScheduleValid = sendMode === 'now' || Boolean(scheduledFor);
    const isFormValid = Boolean(
        canManage &&
        title.trim() &&
        message.trim() &&
        isTitleValid &&
        isMessageValid &&
        isScheduleValid &&
        !isUploadingImage
    );
    const currentTypeConfig = TYPE_CONFIG[type];

    // ─── Data Fetching ─────────────────────────────────────────────────
    const fetchAudienceCount = useCallback(async () => {
        setIsLoadingCount(true);
        try {
            let query = supabase.from('profiles').select('id', { count: 'exact', head: true });
            if (target === 'drivers') query = query.eq('user_role', 'driver');
            else if (target === 'passengers') query = query.eq('user_role', 'passenger');

            const { count, error } = await query;
            if (error) throw error;
            setAudienceCount(count || 0);
        } catch (error) {
            console.error('Error fetching audience count:', error);
            setAudienceCount(null);
        } finally {
            setIsLoadingCount(false);
        }
    }, [target]);

    const fetchSchedulerHealth = useCallback(async () => {
        try {
            const { data, error } = await supabase.rpc('get_broadcast_scheduler_health');
            if (!error && data) {
                setSchedulerHealth(data as SchedulerHealthState);
            }
        } catch {
            // Non-blocking telemetry
        }
    }, []);

    const fetchBroadcastHistory = useCallback(async () => {
        setHistoryLoading(true);
        try {
            const { data, error } = await supabase
                .from('notification_broadcasts')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(60);

            if (error) throw error;
            setHistory((data as BroadcastRecord[]) || []);
        } catch (error) {
            console.error('Error loading broadcast history:', error);
        } finally {
            setHistoryLoading(false);
        }
        await fetchSchedulerHealth();
    }, [fetchSchedulerHealth]);

    useEffect(() => {
        fetchAudienceCount();
    }, [fetchAudienceCount]);

    useEffect(() => {
        fetchBroadcastHistory();
    }, [fetchBroadcastHistory]);

    useEffect(() => {
        if (activeTab !== 'history') return undefined;
        const clockTimer = setInterval(() => setNowTickMs(Date.now()), 10_000);
        const pollTimer = setInterval(() => {
            fetchBroadcastHistory();
        }, 25_000);
        return () => {
            clearInterval(clockTimer);
            clearInterval(pollTimer);
        };
    }, [activeTab, fetchBroadcastHistory]);

    useEffect(() => {
        if (!previewBroadcast?.id) {
            setPreviewLogs([]);
            return;
        }
        let cancelled = false;
        (async () => {
            const { data, error } = await supabase
                .from('broadcast_execution_logs')
                .select('*')
                .eq('broadcast_id', previewBroadcast.id)
                .order('attempt_number', { ascending: false })
                .limit(10);
            if (!cancelled && !error && data) {
                setPreviewLogs(data as CampaignExecutionLog[]);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [previewBroadcast?.id]);

    // ─── Image Upload Handlers ─────────────────────────────────────────
    const handleImageSelection = useCallback(async (file: File | undefined | null) => {
        if (!file || !canManage) return;
        setImageError(null);
        setIsUploadingImage(true);
        setUploadProgress(5);

        const previousPath = uploadedMedia?.imagePath;

        try {
            const result = await uploadNotificationImage(file, supabase, {
                onProgress: (pct) => setUploadProgress(pct),
            });

            setUploadedMedia(result);
            toast.success(
                `Image optimized (${formatBytes(result.originalSize)} → ${formatBytes(result.optimizedSize)})`
            );

            if (previousPath && previousPath !== result.imagePath) {
                await cleanupUnusedNotificationImage(previousPath, supabase);
            }
        } catch (err: any) {
            const msg = err?.message || 'Image upload failed.';
            setImageError(msg);
            toast.error(msg);
        } finally {
            setIsUploadingImage(false);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
        }
    }, [canManage, uploadedMedia?.imagePath]);

    const handleRemoveImage = useCallback(async () => {
        const prevPath = uploadedMedia?.imagePath;
        setUploadedMedia(null);
        setUploadProgress(0);
        setImageError(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
        if (prevPath) {
            await cleanupUnusedNotificationImage(prevPath, supabase);
            toast.success('Notification image removed');
        }
    }, [uploadedMedia?.imagePath]);

    const handleResetForm = async () => {
        if (uploadedMedia?.imagePath) {
            await cleanupUnusedNotificationImage(uploadedMedia.imagePath, supabase);
        }
        setTitle('');
        setMessage('');
        setType('info');
        setCategory('updates');
        setTarget('all');
        setDeepLink('notifications');
        setSendMode('now');
        setScheduledFor('');
        setUploadedMedia(null);
        setUploadProgress(0);
        setImageError(null);
        toast.success('Form reset');
    };

    // ─── AI Generation (OpenRouter via Admin Edge Function) ─────────────
    const generateContent = useCallback(async () => {
        if (!canManage) {
            toast.error('Missing permission: notifications.manage');
            return;
        }

        setIsGenerating(true);
        const loadingToast = toast.loading('AI is crafting your message… ✨');

        try {
            const generated = await generatePushCopyWithOpenRouter({
                targetAudience: target,
                category,
                tone: aiTone,
                contextTitle: title,
                contextMessage: message,
            });

            if (generated.title) setTitle(generated.title.slice(0, TITLE_MAX));
            if (generated.message) setMessage(generated.message.slice(0, MESSAGE_MAX));
            toast.success('AI Content Generated! ✨', { id: loadingToast });
        } catch (error) {
            console.error('AI Generation Error:', error);
            toast.error('AI failed: ' + (error as Error).message, { id: loadingToast });
        } finally {
            setIsGenerating(false);
        }
    }, [canManage, target, category, title, message, aiTone]);

    // ─── Template Application ──────────────────────────────────────────
    const applyTemplate = (template: QuickTemplate) => {
        setTitle(template.title.slice(0, TITLE_MAX));
        setMessage(template.message.slice(0, MESSAGE_MAX));
        setType(template.type);
        setCategory(template.category);
        setTarget(template.audience);
        toast.success(`"${template.name}" applied`);
    };

    // Reset idempotency key whenever message composition changes so distinct broadcasts always get a fresh key
    useEffect(() => {
        idempotencyKeyRef.current = null;
        setSendError(null);
    }, [title, message, type, category, target, deepLink, sendMode, scheduledFor, uploadedMedia?.imageUrl]);

    const extractFunctionErrorMessage = useCallback(async (error: any, data: any, fallback: string) => {
        const diag = await diagnoseBroadcastError(error, data, { fallback });
        return diag.userMessage;
    }, []);

    const invokeBroadcastFunction = useCallback(async (
        body: Record<string, unknown>,
        options: { fallback: string; timeoutMs?: number; allowTransientRetry?: boolean }
    ) => {
        const actionName = String(body.action || 'send');
        const timeoutMs = options.timeoutMs ?? (actionName === 'send' || actionName === 'process_scheduled' ? 60_000 : 30_000);
        const allowRetry = Boolean(options.allowTransientRetry && (body.idempotencyKey || body.broadcastId));

        const configIssue = getSupabaseConfigError();
        if (configIssue) {
            const diag = await diagnoseBroadcastError(
                { name: 'ConfigError', message: configIssue },
                { error: 'CONFIG_MISSING', message: configIssue },
                { fallback: options.fallback }
            );
            logSanitizedBroadcastError(actionName, diag, { attempt: 1, hasIdempotencyKey: Boolean(body.idempotencyKey) });
            throw new BroadcastClientError(diag);
        }

        // Ensure a valid, fresh session JWT is attached (never bypass authentication)
        let accessToken: string | null = null;
        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        let session = sessionData?.session ?? null;

        const isExpiringSoon =
            Boolean(session?.expires_at) && (Number(session!.expires_at) * 1000 - Date.now() < 60_000);

        if ((!session?.access_token || isExpiringSoon) && typeof supabase.auth.refreshSession === 'function') {
            const { data: refreshed } = await supabase.auth.refreshSession();
            if (refreshed?.session?.access_token) {
                session = refreshed.session;
            }
        }

        accessToken = session?.access_token || null;
        if (sessionErr || !accessToken) {
            const diag = await diagnoseBroadcastError(
                { name: 'AuthError', message: 'Your admin session has expired. Please sign in again.' },
                { error: 'SESSION_EXPIRED', message: 'Your admin session has expired. Please sign in again.' },
                { fallback: options.fallback }
            );
            logSanitizedBroadcastError(actionName, diag, { attempt: 1, hasIdempotencyKey: Boolean(body.idempotencyKey) });
            throw new BroadcastClientError(diag);
        }

        const maxAttempts = allowRetry ? 2 : 1;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const startedMs = Date.now();
            const { data, error } = await supabase.functions.invoke('broadcast-notification', {
                body,
                headers: { Authorization: `Bearer ${accessToken}` },
                timeout: timeoutMs,
            });

            if (!error && data?.success) {
                return data;
            }

            const diag = await diagnoseBroadcastError(error, data, { fallback: options.fallback });
            logSanitizedBroadcastError(actionName, diag, {
                attempt,
                hasIdempotencyKey: Boolean(body.idempotencyKey),
                durationMs: Date.now() - startedMs,
            });

            const canRetryThis =
                attempt < maxAttempts &&
                diag.retryable &&
                diag.category === 'FUNCTION_UNAVAILABLE';

            if (canRetryThis) {
                await new Promise((resolve) => setTimeout(resolve, 900));
                continue;
            }

            throw new BroadcastClientError(diag);
        }

        throw new Error(options.fallback);
    }, []);

    // ─── Send / Schedule Broadcast ─────────────────────────────────────
    const handleSend = async () => {
        if (isSending) return;
        if (!canManage) { toast.error('Missing permission: notifications.manage'); return; }
        if (!title.trim() || !message.trim()) { toast.error('Please enter both title and message'); return; }
        if (title.length > TITLE_MAX) { toast.error(`Title must be ${TITLE_MAX} characters or less`); return; }
        if (message.length > MESSAGE_MAX) { toast.error(`Message must be ${MESSAGE_MAX} characters or less`); return; }

        let scheduledUtcIso: string | null = null;
        if (sendMode === 'schedule') {
            scheduledUtcIso = parseIstDateTimeInputToUtcIso(scheduledFor);
            const parsedMs = scheduledUtcIso ? new Date(scheduledUtcIso).getTime() : NaN;
            if (!scheduledUtcIso || Number.isNaN(parsedMs) || parsedMs <= Date.now() + 45_000) {
                toast.error('Please select a future IST schedule time at least 1 minute ahead.');
                return;
            }
        }

        if (!idempotencyKeyRef.current) {
            idempotencyKeyRef.current =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? `bc_${crypto.randomUUID()}`
                    : `bc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        }

        setShowConfirmModal(false);
        setSendError(null);
        setIsSending(true);
        const loadingToast = toast.loading(
            sendMode === 'schedule'
                ? 'Scheduling rich broadcast…'
                : `Broadcasting to ${audienceCount || 'users'}…`
        );

        try {
            const data = await invokeBroadcastFunction(
                {
                    action: sendMode === 'schedule' ? 'schedule' : 'send',
                    idempotencyKey: idempotencyKeyRef.current,
                    title: title.trim(),
                    message: message.trim(),
                    type,
                    category,
                    targetAudience: target,
                    imageUrl: uploadedMedia?.imageUrl || null,
                    imagePath: uploadedMedia?.imagePath || null,
                    deepLink: deepLink || 'notifications',
                    scheduledFor: sendMode === 'schedule' ? scheduledUtcIso : null,
                },
                {
                    fallback: 'Broadcast dispatch failed',
                    timeoutMs: sendMode === 'schedule' ? 30_000 : 60_000,
                    allowTransientRetry: true,
                }
            );

            if (sendMode === 'schedule') {
                toast.success('Broadcast scheduled successfully!', { id: loadingToast, duration: 4000 });
            } else {
                const telemetry = {
                    status: data.status || 'sent',
                    totalRecipients: Number(data.totalRecipients ?? audienceCount ?? 0),
                    totalTokens: Number(data.totalTokens ?? 0),
                    deliveredCount: Number(data.deliveredCount ?? 0),
                    failedCount: Number(data.failedCount ?? 0),
                    purgedCount: Number(data.purgedCount ?? 0),
                };
                setLastBroadcastTelemetry(telemetry);
                setLastSentCount(telemetry.totalRecipients);
                toast.success(
                    <div className="flex items-center gap-2">
                        <CheckCheck className="w-5 h-5" />
                        <span>
                            {telemetry.totalRecipients} recipients • {telemetry.deliveredCount} FCM sent
                            {telemetry.failedCount > 0 ? ` • ${telemetry.failedCount} failed` : ''}
                        </span>
                    </div>,
                    { id: loadingToast, duration: 5000 }
                );
            }

            idempotencyKeyRef.current = null;
            await fetchBroadcastHistory();

            if (!keepAfterSend) {
                setTitle('');
                setMessage('');
                setUploadedMedia(null);
                setUploadProgress(0);
                setSendMode('now');
                setScheduledFor('');
            }
        } catch (error) {
            const errMsg = (error as Error).message || 'Failed to send broadcast';
            console.error('Error sending push notification:', errMsg);
            setSendError(errMsg);
            toast.error(errMsg, { id: loadingToast, duration: 6000 });
        } finally {
            setIsSending(false);
        }
    };

    const handleSendScheduledNow = async (broadcastId: string) => {
        if (!canManage) return;
        setProcessingActionId(broadcastId);
        const tid = toast.loading('Dispatching scheduled broadcast…');
        try {
            const data = await invokeBroadcastFunction(
                { action: 'send', broadcastId },
                { fallback: 'Dispatch failed', timeoutMs: 60_000, allowTransientRetry: true }
            );
            toast.success(`Dispatched (${data.deliveredCount ?? 0} FCM delivered)`, { id: tid });
            await fetchBroadcastHistory();
        } catch (err: any) {
            toast.error(err?.message || 'Failed to send scheduled broadcast', { id: tid });
        } finally {
            setProcessingActionId(null);
        }
    };

    const handleCancelScheduled = async (broadcastId: string) => {
        if (!canManage) return;
        setProcessingActionId(broadcastId);
        const tid = toast.loading('Cancelling scheduled broadcast…');
        try {
            const data = await invokeBroadcastFunction(
                { action: 'cancel', broadcastId },
                { fallback: 'Cancel failed', timeoutMs: 30_000 }
            );
            toast.success(data.mediaCleaned ? 'Cancelled & unused media cleaned up' : 'Broadcast cancelled', { id: tid });
            await fetchBroadcastHistory();
        } catch (err: any) {
            toast.error(err?.message || 'Failed to cancel broadcast', { id: tid });
        } finally {
            setProcessingActionId(null);
        }
    };

    const handleConfirmDeleteBroadcast = async () => {
        if (!canManage || !deleteTarget || isDeletingId) return;
        const targetRecord = deleteTarget;
        setIsDeletingId(targetRecord.id);
        const tid = toast.loading('Deleting notification campaign…');
        try {
            const data = await invokeBroadcastFunction(
                {
                    action: 'delete',
                    broadcastId: targetRecord.id,
                    removeInAppCopies: deleteInAppCopies,
                },
                { fallback: 'Delete failed', timeoutMs: 30_000 }
            );
            setHistory((prev) => prev.filter((item) => item.id !== targetRecord.id));
            if (previewBroadcast?.id === targetRecord.id) {
                setPreviewBroadcast(null);
            }
            setDeleteTarget(null);
            const parts = ['Notification deleted'];
            if (data.notificationsRemoved > 0) parts.push(`${data.notificationsRemoved} inbox copy(s) removed`);
            if (data.mediaCleaned > 0) parts.push(`${data.mediaCleaned} image cleaned`);
            toast.success(parts.join(' • '), { id: tid });
            await fetchBroadcastHistory();
        } catch (err: any) {
            toast.error(err?.message || 'Failed to delete notification', { id: tid });
        } finally {
            setIsDeletingId(null);
        }
    };

    const handleProcessDueScheduled = async () => {
        if (!canManage) return;
        setHistoryLoading(true);
        const tid = toast.loading('Checking due scheduled broadcasts…');
        try {
            const data = await invokeBroadcastFunction(
                { action: 'process_scheduled' },
                { fallback: 'Check failed', timeoutMs: 60_000 }
            );
            toast.success(
                data.processedCount > 0
                    ? `Dispatched ${data.processedCount} due broadcast(s)`
                    : 'No overdue scheduled broadcasts found',
                { id: tid }
            );
            await fetchBroadcastHistory();
        } catch (err: any) {
            toast.error(err?.message || 'Failed processing due broadcasts', { id: tid });
        } finally {
            setHistoryLoading(false);
        }
    };

    // ─── Derived Analytics (exclude expired notifications immediately) ───
    const activeHistory = useMemo(
        () => history.filter((item) => !isBroadcastExpired(item, nowTickMs)),
        [history, nowTickMs]
    );

    const analytics = useMemo(() => {
        const total = activeHistory.length;
        const scheduled = activeHistory.filter((h) => h.status === 'scheduled').length;
        const retryPending = activeHistory.filter((h) => h.status === 'failed' && Boolean(h.next_retry_at)).length;
        const delivered = activeHistory.reduce((acc, h) => acc + (h.delivered_count || 0), 0);
        const withImages = activeHistory.filter((h) => Boolean(h.image_url)).length;
        return { total, scheduled, retryPending, delivered, withImages };
    }, [activeHistory]);

    const filteredHistory = useMemo(() => {
        return activeHistory.filter((item) => {
            if (statusFilter !== 'all' && item.status !== statusFilter) return false;
            if (historySearch.trim()) {
                const q = historySearch.toLowerCase();
                return (
                    item.title.toLowerCase().includes(q) ||
                    item.message.toLowerCase().includes(q) ||
                    item.target_audience.toLowerCase().includes(q) ||
                    item.category.toLowerCase().includes(q)
                );
            }
            return true;
        });
    }, [activeHistory, statusFilter, historySearch]);

    const ProgressBar = ({ current, max }: { current: number; max: number }) => {
        const pct = Math.min((current / max) * 100, 100);
        const isOver = current > max;
        return (
            <div className="flex items-center gap-2">
                <div className="flex-1 h-1 bg-gray-100 rounded-full overflow-hidden" style={{ minWidth: 48 }}>
                    <motion.div
                        className={`h-full rounded-full ${isOver ? 'bg-red-500' : pct > 80 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: 0.3, ease: 'easeOut' }}
                    />
                </div>
                <span className={`text-[11px] font-bold tabular-nums ${isOver ? 'text-red-500' : 'text-gray-400'}`}>
                    {current}/{max}
                </span>
            </div>
        );
    };

    const previewCategoryBadge = CATEGORY_OPTIONS.find((c) => c.id === category);

    const formatCompactDateTime = (iso: string | null | undefined): { date: string; time: string } => {
        const full = formatIstTimestamp(iso);
        if (!full || full === '—') return { date: '—', time: '' };
        const [datePart, ...rest] = full.split(',');
        return { date: (datePart || full).trim(), time: rest.join(',').trim() };
    };

    // ─── Render ────────────────────────────────────────────────────────
    return (
        <PageLayout color="amber">
            <div className="flex flex-col h-full bg-transparent pb-6">
                <div className="w-full flex flex-col gap-3">

                    {/* ── Header Row ───────────────────────────────────── */}
                    <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-gradient-to-br from-amber-400 to-orange-500 rounded-xl shadow-lg shadow-amber-200/40">
                                <Bell className="w-6 h-6 text-white" />
                            </div>
                            <div>
                                <h1 className="text-xl font-black text-gray-900 tracking-tight">Broadcast Console</h1>
                                <p className="text-xs text-gray-500 font-medium">Craft, enrich with images & track real-time push notifications</p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2">
                            {/* Tab Switcher */}
                            <div className="flex bg-white p-1 rounded-xl border border-gray-200 shadow-sm">
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('compose')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                                        activeTab === 'compose'
                                            ? 'bg-amber-500 text-white shadow-sm'
                                            : 'text-gray-600 hover:bg-gray-50'
                                    }`}
                                >
                                    <Send className="w-3.5 h-3.5" />
                                    Composer
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('history')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                                        activeTab === 'history'
                                            ? 'bg-amber-500 text-white shadow-sm'
                                            : 'text-gray-600 hover:bg-gray-50'
                                    }`}
                                >
                                    <History className="w-3.5 h-3.5" />
                                    History ({activeHistory.length})
                                </button>
                            </div>

                            {activeTab === 'compose' && canManage && (
                                <button
                                    type="button"
                                    onClick={handleResetForm}
                                    className="px-3 py-2 rounded-xl bg-white hover:bg-gray-50 text-gray-600 text-xs font-semibold transition-all flex items-center gap-1.5 border border-gray-200 shadow-sm"
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Reset
                                </button>
                            )}
                        </div>
                    </div>

                    {!canManage && (
                        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
                            <Shield className="w-4 h-4 shrink-0" />
                            You have read-only access to Notification Broadcasts (`notifications.view`). Contact a Super Admin for `notifications.manage` access to dispatch messages.
                        </div>
                    )}

                    {sendError && (
                        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                                <span className="truncate">{sendError}</span>
                            </div>
                            <button
                                type="button"
                                onClick={handleSend}
                                disabled={isSending || !isFormValid}
                                className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold shrink-0 disabled:opacity-50"
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {lastBroadcastTelemetry && activeTab === 'compose' && !sendError && (
                        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-bold">
                                <CheckCheck className="w-4 h-4 text-emerald-600" />
                                <span>Last Broadcast ({lastBroadcastTelemetry.status.toUpperCase()}):</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
                                <span>Recipients: <strong>{lastBroadcastTelemetry.totalRecipients}</strong></span>
                                <span>Tokens: <strong>{lastBroadcastTelemetry.totalTokens}</strong></span>
                                <span className="text-emerald-700">Delivered: <strong>{lastBroadcastTelemetry.deliveredCount}</strong></span>
                                <span className={lastBroadcastTelemetry.failedCount > 0 ? 'text-red-600' : ''}>Failed: <strong>{lastBroadcastTelemetry.failedCount}</strong></span>
                                {lastBroadcastTelemetry.purgedCount > 0 && (
                                    <span className="text-amber-700">Stale Tokens Cleaned: <strong>{lastBroadcastTelemetry.purgedCount}</strong></span>
                                )}
                            </div>
                        </div>
                    )}

                    {activeTab === 'compose' ? (
                        <>
                            {/* ── Quick Templates ──────────────────────── */}
                            <div className="flex items-center gap-2 shrink-0 overflow-x-auto pb-1">
                                <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                {QUICK_TEMPLATES.map(t => (
                                    <motion.button
                                        key={t.id}
                                        type="button"
                                        whileHover={{ scale: 1.03 }}
                                        whileTap={{ scale: 0.97 }}
                                        onClick={() => applyTemplate(t)}
                                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-amber-50 rounded-lg text-xs font-semibold text-gray-600 hover:text-amber-700 transition-all border border-gray-200 hover:border-amber-300 whitespace-nowrap shadow-sm"
                                    >
                                        {t.icon}
                                        {t.name}
                                    </motion.button>
                                ))}
                            </div>

                            {/* ── Main Grid ────────────────────────────── */}
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">

                                {/* ── Left: Composer Form ──────────────── */}
                                <div className="col-span-1 lg:col-span-7 flex flex-col">
                                    <div className="bg-white rounded-2xl border border-gray-100 shadow-lg overflow-hidden">
                                        <form
                                            onSubmit={(e) => { e.preventDefault(); if (isFormValid) setShowConfirmModal(true); }}
                                            className="flex flex-col p-4 md:p-5 gap-4"
                                        >
                                            {/* Audience + AI Row */}
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div>
                                                    <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Target Audience</label>
                                                    <div className="flex gap-2">
                                                        {AUDIENCE_OPTIONS.map(opt => (
                                                            <button
                                                                key={opt.id}
                                                                type="button"
                                                                onClick={() => setTarget(opt.id)}
                                                                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs font-bold transition-all duration-200 ${
                                                                    target === opt.id
                                                                        ? 'bg-amber-50 text-amber-700 ring-2 ring-amber-300 shadow-sm'
                                                                        : 'bg-gray-50 text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                                                                }`}
                                                            >
                                                                {target === opt.id && <Check className="w-3 h-3" />}
                                                                {opt.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <div className="flex items-center justify-between mt-1.5 px-0.5">
                                                        <span className="text-[10px] text-gray-400 flex items-center gap-1">
                                                            <Users size={10} />
                                                            {isLoadingCount ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : `${audienceCount?.toLocaleString() ?? 0} recipients`}
                                                        </span>
                                                        {lastSentCount !== null && (
                                                            <span className="text-[10px] text-emerald-500 flex items-center gap-0.5 font-semibold">
                                                                <CheckCheck size={10} /> Last: {lastSentCount}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                <div>
                                                    <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">AI Assistant</label>
                                                    <div className="flex gap-2">
                                                        <select
                                                            value={aiTone}
                                                            onChange={(e) => setAiTone(e.target.value as AITone)}
                                                            className="text-xs border border-gray-200 rounded-xl px-2.5 py-2 bg-gray-50 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none flex-1 font-semibold text-gray-600"
                                                        >
                                                            {TONE_OPTIONS.map(t => (
                                                                <option key={t.value} value={t.value}>{t.label}</option>
                                                            ))}
                                                        </select>
                                                        <motion.button
                                                            type="button"
                                                            whileHover={{ scale: 1.03 }}
                                                            whileTap={{ scale: 0.97 }}
                                                            onClick={generateContent}
                                                            disabled={isGenerating}
                                                            className="bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-3.5 py-2 rounded-xl font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 shadow-md shadow-violet-200/50 text-xs"
                                                        >
                                                            {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                                                            Generate
                                                        </motion.button>
                                                    </div>
                                                    <p className="text-[10px] text-gray-400 mt-1.5 px-0.5">
                                                        AI drafts copy tailored to {target} & {category}
                                                    </p>
                                                </div>
                                            </div>

                                            {/* Category + Destination Row */}
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div>
                                                    <label className="text-xs font-bold text-gray-700 mb-1.5 flex items-center gap-1.5 uppercase tracking-wider">
                                                        <Tag className="w-3.5 h-3.5 text-amber-500" />
                                                        Notification Category
                                                    </label>
                                                    <div className="flex gap-1.5">
                                                        {CATEGORY_OPTIONS.map(cat => (
                                                            <button
                                                                key={cat.id}
                                                                type="button"
                                                                onClick={() => setCategory(cat.id)}
                                                                className={`flex-1 py-2 px-2 rounded-xl text-[11px] font-bold transition-all ${
                                                                    category === cat.id
                                                                        ? 'bg-gray-900 text-amber-400 shadow-sm'
                                                                        : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
                                                                }`}
                                                            >
                                                                {cat.label.split(' ')[0]}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>

                                                <div>
                                                    <label className="text-xs font-bold text-gray-700 mb-1.5 flex items-center gap-1.5 uppercase tracking-wider">
                                                        <Link2 className="w-3.5 h-3.5 text-amber-500" />
                                                        Tap Destination
                                                    </label>
                                                    <select
                                                        value={deepLink}
                                                        onChange={(e) => setDeepLink(e.target.value)}
                                                        className="w-full text-xs border border-gray-200 rounded-xl px-3 py-2 bg-gray-50 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none font-semibold text-gray-700"
                                                    >
                                                        {DEEP_LINK_OPTIONS.map(opt => (
                                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>

                                            <hr className="border-gray-100" />

                                            {/* Title */}
                                            <div>
                                                <div className="flex justify-between items-center mb-1.5">
                                                    <label className="text-xs font-bold text-gray-700">Notification Title</label>
                                                    <ProgressBar current={title.length} max={TITLE_MAX} />
                                                </div>
                                                <input
                                                    type="text"
                                                    value={title}
                                                    maxLength={65}
                                                    onChange={(e) => setTitle(e.target.value)}
                                                    placeholder="e.g., Weekend Promo! 🎉"
                                                    className={`w-full bg-gray-50 border text-gray-900 text-sm rounded-xl focus:ring-2 focus:ring-amber-400/30 focus:border-amber-400 focus:bg-white px-3.5 py-2.5 transition-all font-medium placeholder-gray-400 outline-none ${
                                                        !isTitleValid ? 'border-red-300 bg-red-50/50' : 'border-gray-200'
                                                    }`}
                                                />
                                            </div>

                                            {/* Message */}
                                            <div>
                                                <div className="flex justify-between items-center mb-1.5">
                                                    <label className="text-xs font-bold text-gray-700">Message Body</label>
                                                    <ProgressBar current={message.length} max={MESSAGE_MAX} />
                                                </div>
                                                <textarea
                                                    value={message}
                                                    maxLength={220}
                                                    onChange={(e) => setMessage(e.target.value)}
                                                    placeholder="Type your compelling message here…"
                                                    rows={3}
                                                    className={`w-full bg-gray-50 border text-gray-900 text-sm rounded-xl focus:ring-2 focus:ring-amber-400/30 focus:border-amber-400 focus:bg-white px-3.5 py-2.5 transition-all font-medium placeholder-gray-400 resize-none outline-none ${
                                                        !isMessageValid ? 'border-red-300 bg-red-50/50' : 'border-gray-200'
                                                    }`}
                                                />
                                            </div>

                                            {/* Image Attachment Uploader */}
                                            <div>
                                                <div className="flex items-center justify-between mb-1.5">
                                                    <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                                                        <ImagePlus className="w-3.5 h-3.5 text-amber-500" />
                                                        Rich Notification Image <span className="text-[10px] font-medium text-gray-400">(Optional • JPG, PNG, WebP)</span>
                                                    </label>
                                                    {uploadedMedia && (
                                                        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full">
                                                            {uploadedMedia.width}×{uploadedMedia.height} • {formatBytes(uploadedMedia.optimizedSize)}
                                                        </span>
                                                    )}
                                                </div>

                                                <input
                                                    ref={fileInputRef}
                                                    type="file"
                                                    accept="image/jpeg,image/png,image/webp"
                                                    className="hidden"
                                                    onChange={(e) => handleImageSelection(e.target.files?.[0])}
                                                />

                                                {uploadedMedia ? (
                                                    <div className="relative rounded-xl border border-amber-200 bg-amber-50/30 p-2.5 flex items-center gap-3">
                                                        <img
                                                            src={uploadedMedia.imageUrl}
                                                            alt="Uploaded notification banner"
                                                            className="w-24 h-16 object-cover rounded-lg border border-gray-200 shrink-0 bg-white"
                                                        />
                                                        <div className="flex-1 min-w-0">
                                                            <p className="text-xs font-bold text-gray-800 truncate">Rich Media Ready</p>
                                                            <p className="text-[11px] text-gray-500">
                                                                Optimized from {formatBytes(uploadedMedia.originalSize)} to {formatBytes(uploadedMedia.optimizedSize)}
                                                            </p>
                                                            <div className="flex items-center gap-2 mt-2">
                                                                <button
                                                                    type="button"
                                                                    disabled={!canManage || isUploadingImage}
                                                                    onClick={() => fileInputRef.current?.click()}
                                                                    className="px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-[11px] font-bold text-gray-700"
                                                                >
                                                                    Replace
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={!canManage || isUploadingImage}
                                                                    onClick={handleRemoveImage}
                                                                    className="px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-[11px] font-bold text-red-600 flex items-center gap-1"
                                                                >
                                                                    <X className="w-3 h-3" /> Remove
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div
                                                        role="button"
                                                        tabIndex={0}
                                                        onClick={() => canManage && !isUploadingImage && fileInputRef.current?.click()}
                                                        onKeyDown={(e) => {
                                                            if ((e.key === 'Enter' || e.key === ' ') && canManage && !isUploadingImage) {
                                                                e.preventDefault();
                                                                fileInputRef.current?.click();
                                                            }
                                                        }}
                                                        onDragOver={(e) => { e.preventDefault(); if (canManage) setIsDraggingImage(true); }}
                                                        onDragLeave={() => setIsDraggingImage(false)}
                                                        onDrop={(e) => {
                                                            e.preventDefault();
                                                            setIsDraggingImage(false);
                                                            handleImageSelection(e.dataTransfer.files?.[0]);
                                                        }}
                                                        className={`border-2 border-dashed rounded-xl p-3.5 transition-all text-center cursor-pointer ${
                                                            isDraggingImage
                                                                ? 'border-amber-500 bg-amber-50'
                                                                : 'border-gray-200 bg-gray-50/70 hover:border-amber-400 hover:bg-amber-50/40'
                                                        }`}
                                                    >
                                                        {isUploadingImage ? (
                                                            <div className="flex flex-col items-center gap-2 py-1">
                                                                <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
                                                                    <Loader2 className="w-4 h-4 animate-spin" />
                                                                    Optimizing & uploading ({uploadProgress}%)…
                                                                </div>
                                                                <div className="w-48 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                                                    <div
                                                                        className="h-full bg-amber-500 transition-all duration-200"
                                                                        style={{ width: `${uploadProgress}%` }}
                                                                    />
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="flex items-center justify-center gap-3 text-left">
                                                                <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                                                                    <UploadCloud className="w-5 h-5" />
                                                                </div>
                                                                <div>
                                                                    <p className="text-xs font-bold text-gray-700">Click or drop an image to attach a banner</p>
                                                                    <p className="text-[10px] text-gray-400">Supports JPG, PNG, WebP • Auto-compressed for fast delivery (16:9 recommended)</p>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}

                                                {imageError && (
                                                    <p className="mt-1.5 text-[11px] font-semibold text-red-600 flex items-center gap-1">
                                                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                                        {imageError}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Send Mode: Now vs Schedule */}
                                            <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50 p-3 rounded-xl border border-gray-100">
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSendMode('now')}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                                            sendMode === 'now'
                                                                ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200'
                                                                : 'text-gray-500 hover:text-gray-700'
                                                        }`}
                                                    >
                                                        Send Immediately
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSendMode('schedule')}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                                                            sendMode === 'schedule'
                                                                ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-indigo-200'
                                                                : 'text-gray-500 hover:text-gray-700'
                                                        }`}
                                                    >
                                                        <Calendar className="w-3.5 h-3.5" />
                                                        Schedule
                                                    </button>
                                                </div>

                                                {sendMode === 'schedule' && (
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <input
                                                            type="datetime-local"
                                                            value={scheduledFor}
                                                            min={getIstDateTimeInputValue(1)}
                                                            onChange={(e) => setScheduledFor(e.target.value)}
                                                            aria-label="Schedule date and time in IST"
                                                            className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white font-semibold text-gray-700 outline-none focus:ring-2 focus:ring-indigo-400"
                                                        />
                                                        <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-md border border-indigo-100">
                                                            IST (Asia/Kolkata)
                                                        </span>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Bottom Bar: Type + Submit */}
                                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                                <div className="flex gap-1 bg-gray-50 p-1 rounded-xl border border-gray-100">
                                                    {(['info', 'success', 'alert'] as const).map(s => {
                                                        const cfg = TYPE_CONFIG[s];
                                                        return (
                                                            <label
                                                                key={s}
                                                                className={`flex items-center gap-1.5 cursor-pointer px-3 py-1.5 rounded-lg transition-all duration-200 text-xs font-bold capitalize ${
                                                                    type === s
                                                                        ? `${cfg.activeBg} ${cfg.color} ring-1 ${cfg.ring}`
                                                                        : 'text-gray-500 hover:bg-white'
                                                                }`}
                                                            >
                                                                <input type="radio" checked={type === s} onChange={() => setType(s)} className="sr-only" />
                                                                <cfg.icon size={13} />
                                                                {s}
                                                            </label>
                                                        );
                                                    })}
                                                </div>

                                                <div className="flex items-center gap-3">
                                                    <label className="hidden sm:flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                                                        <input
                                                            type="checkbox"
                                                            checked={keepAfterSend}
                                                            onChange={(e) => setKeepAfterSend(e.target.checked)}
                                                            className="rounded border-gray-300 text-amber-500 focus:ring-amber-500 w-3.5 h-3.5"
                                                        />
                                                        Keep after send
                                                    </label>

                                                    <motion.button
                                                        type="submit"
                                                        disabled={isSending || !isFormValid}
                                                        whileHover={isFormValid ? { scale: 1.02 } : {}}
                                                        whileTap={isFormValid ? { scale: 0.97 } : {}}
                                                        className={`font-bold py-2.5 px-6 rounded-xl transition-all flex items-center gap-2 text-sm shadow-md ${
                                                            isFormValid
                                                                ? 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white shadow-amber-200/50'
                                                                : 'bg-gray-100 text-gray-400 shadow-none cursor-not-allowed'
                                                        }`}
                                                    >
                                                        {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : sendMode === 'schedule' ? <Calendar size={15} /> : <Send size={15} />}
                                                        {isSending ? 'Dispatching…' : sendMode === 'schedule' ? 'Schedule' : 'Broadcast'}
                                                    </motion.button>
                                                </div>
                                            </div>
                                        </form>
                                    </div>
                                </div>

                                {/* ── Right: Rich Phone Preview ────────── */}
                                <div className="col-span-1 lg:col-span-5 hidden lg:flex justify-center items-start">
                                    <div className="w-[300px] bg-gradient-to-br from-gray-900 via-gray-850 to-gray-800 rounded-[34px] border-[3px] border-gray-700 shadow-2xl shadow-black/20 relative overflow-hidden flex flex-col items-center min-h-[560px]">
                                        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[90px] h-[28px] bg-black rounded-b-2xl z-20 flex justify-center items-end pb-1">
                                            <div className="w-8 h-[4px] bg-gray-700 rounded-full" />
                                        </div>

                                        <div className="absolute inset-0 bg-gradient-to-b from-indigo-900/15 via-transparent to-amber-900/10" />

                                        <div className="w-full px-5 pt-2 pb-0.5 flex justify-between items-center z-10 text-[10px] font-bold text-white/70">
                                            <span>9:41</span>
                                            <div className="flex gap-1 items-center">
                                                <div className="w-3 h-2 bg-white/50 rounded-[1px]" />
                                                <div className="w-3.5 h-2 bg-white/50 rounded-[1px]" />
                                            </div>
                                        </div>

                                        <div className="w-full px-4 pt-1 pb-2 z-10 flex justify-between items-center">
                                            <div className="flex items-center gap-1.5">
                                                <div className="w-6 h-6 bg-amber-500 rounded-lg flex items-center justify-center shadow-lg shadow-amber-500/30">
                                                    <Bell className="w-3 h-3 text-white" />
                                                </div>
                                                <XpoolBrand variant="compact" surface="dark" iconSize={14} />
                                            </div>
                                            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-amber-300">
                                                {uploadedMedia ? 'Rich Push' : 'Text Push'}
                                            </span>
                                        </div>

                                        <div className="flex-1 w-full z-10 px-3 py-2 flex flex-col gap-3 overflow-y-auto">
                                            <h3 className="text-[9px] font-black text-center text-white/30 uppercase tracking-[0.2em]">Android BigPicture Preview</h3>

                                            <AnimatePresence mode="wait">
                                                {(title || message || uploadedMedia) ? (
                                                    <motion.div
                                                        key="preview"
                                                        initial={{ y: -15, opacity: 0, scale: 0.95 }}
                                                        animate={{ y: 0, opacity: 1, scale: 1 }}
                                                        exit={{ y: 15, opacity: 0 }}
                                                        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                                                        className={`${currentTypeConfig.bg} backdrop-blur-xl p-3 rounded-2xl shadow-xl border border-white/20`}
                                                    >
                                                        <div className="flex items-center justify-between mb-2">
                                                            <div className="flex items-center gap-1.5">
                                                                <div className={`w-5 h-5 ${currentTypeConfig.bg} rounded-md flex items-center justify-center`}>
                                                                    <currentTypeConfig.icon className={`w-3 h-3 ${currentTypeConfig.color}`} />
                                                                </div>
                                                                <XpoolBrand variant="compact" iconSize={12} />
                                                                <span className="text-[8px] text-gray-400">• Now</span>
                                                            </div>
                                                            <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded-full ${previewCategoryBadge?.badge || 'bg-gray-100 text-gray-600'}`}>
                                                                {category}
                                                            </span>
                                                        </div>

                                                        {title && (
                                                            <h4 className="text-[13px] font-bold text-gray-900 leading-snug mb-1 break-words">{title}</h4>
                                                        )}
                                                        {message && (
                                                            <p className="text-[11px] text-gray-600 leading-[1.4] break-words font-medium">{message}</p>
                                                        )}

                                                        {uploadedMedia && (
                                                            <div className="mt-2.5 rounded-xl overflow-hidden border border-black/10 bg-black/5">
                                                                <img
                                                                    src={uploadedMedia.imageUrl}
                                                                    alt="Expanded notification preview"
                                                                    className="w-full h-32 object-cover"
                                                                />
                                                            </div>
                                                        )}

                                                        <div className="mt-2 pt-1.5 border-t border-gray-200/40 flex justify-between items-center">
                                                            <span className="text-[8px] font-bold text-gray-400 uppercase">
                                                                {target === 'all' ? 'All Users' : target === 'drivers' ? 'Drivers' : 'Passengers'}
                                                            </span>
                                                            <span className="text-[8px] text-gray-400 font-medium">
                                                                {sendMode === 'schedule' && scheduledFor ? 'Scheduled' : 'Tap to open'}
                                                            </span>
                                                        </div>
                                                    </motion.div>
                                                ) : (
                                                    <motion.div
                                                        key="empty"
                                                        initial={{ opacity: 0 }}
                                                        animate={{ opacity: 1 }}
                                                        className="bg-white/8 backdrop-blur-sm border border-white/15 p-5 rounded-2xl text-center"
                                                    >
                                                        <Smartphone className="w-8 h-8 text-white/30 mx-auto mb-2" />
                                                        <p className="text-[11px] text-white/50 font-medium leading-relaxed">
                                                            Start typing or attach an image to preview your rich push notification
                                                        </p>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>

                                            <div className="mt-auto p-2.5 bg-white/5 rounded-xl border border-white/10">
                                                <p className="text-[9px] text-white/40 font-medium text-center leading-relaxed">
                                                    💡 Text-only & rich BigPicture pushes gracefully adapt across Android & Web
                                                </p>
                                            </div>
                                        </div>

                                        <div className="w-24 h-1 bg-white/25 rounded-full mb-1.5 mt-0.5 z-10" />
                                    </div>
                                </div>
                            </div>
                        </>
                    ) : (
                        /* ── Broadcast History & Delivery Analytics Tab ─── */
                        <div className="flex flex-col gap-4">
                            {/* Live Backend Scheduler Health Banner */}
                            {schedulerHealth && (
                                <div className="bg-white rounded-2xl border border-gray-100 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <span
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase border ${
                                                schedulerHealth.health_status === 'active'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : schedulerHealth.health_status === 'delayed'
                                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                                    : 'bg-red-50 text-red-700 border-red-200'
                                            }`}
                                        >
                                            <span
                                                className={`w-2 h-2 rounded-full ${
                                                    schedulerHealth.health_status === 'active'
                                                        ? 'bg-emerald-500 animate-pulse'
                                                        : schedulerHealth.health_status === 'delayed'
                                                        ? 'bg-amber-500'
                                                        : 'bg-red-500'
                                                }`}
                                            />
                                            Auto-Scheduler: {schedulerHealth.health_status}
                                        </span>
                                        <div className="text-xs text-gray-600 truncate">
                                            <span className="font-semibold text-gray-800">{schedulerHealth.reason}</span>
                                            {schedulerHealth.last_worker_run_at && (
                                                <span className="text-gray-400 ml-2">
                                                    • Last tick: {formatIstTimestamp(schedulerHealth.last_worker_run_at, { includeSeconds: true })}
                                                    {schedulerHealth.last_worker_duration_ms !== null
                                                        ? ` (${formatDurationMs(schedulerHealth.last_worker_duration_ms)})`
                                                        : ''}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowSchedulerLogs((prev) => !prev)}
                                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 shrink-0"
                                    >
                                        {showSchedulerLogs ? 'Hide Cron Logs' : `Cron Logs (${schedulerHealth.recent_runs?.length || 0})`}
                                    </button>
                                </div>
                            )}

                            {showSchedulerLogs && schedulerHealth?.recent_runs && (
                                <div className="bg-white rounded-2xl border border-gray-100 p-3 shadow-sm">
                                    <p className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider mb-2">
                                        Recent Server Cron Executions (IST)
                                    </p>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-52 overflow-y-auto">
                                        {schedulerHealth.recent_runs.map((run) => (
                                            <div
                                                key={run.id}
                                                className="text-[11px] bg-gray-50 rounded-xl px-3 py-2 border border-gray-100 flex items-center justify-between gap-2"
                                            >
                                                <div className="min-w-0">
                                                    <span className="font-bold text-gray-800">{run.trigger_source}</span>
                                                    <span className="text-gray-400 ml-1.5">
                                                        {formatIstTimestamp(run.started_at, { includeSeconds: true })}
                                                    </span>
                                                    {run.error_message && (
                                                        <p className="text-red-600 truncate mt-0.5">{run.error_message}</p>
                                                    )}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span
                                                        className={`px-1.5 py-0.5 rounded font-bold uppercase text-[9px] ${
                                                            run.status === 'ok'
                                                                ? 'bg-emerald-100 text-emerald-700'
                                                                : run.status === 'partial'
                                                                ? 'bg-amber-100 text-amber-700'
                                                                : 'bg-red-100 text-red-700'
                                                        }`}
                                                    >
                                                        {run.status}
                                                    </span>
                                                    <div className="text-[10px] text-gray-500 mt-0.5">
                                                        {run.dispatched_count}/{run.due_found_count} sent • {formatDurationMs(run.duration_ms)}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Summary Metrics */}
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
                                    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Total Broadcasts</p>
                                    <p className="text-2xl font-black text-gray-900 mt-1">{analytics.total}</p>
                                </div>
                                <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
                                    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Scheduled Queue</p>
                                    <p className="text-2xl font-black text-indigo-600 mt-1">{analytics.scheduled}</p>
                                </div>
                                <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
                                    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">FCM Delivered</p>
                                    <p className="text-2xl font-black text-emerald-600 mt-1">{analytics.delivered.toLocaleString()}</p>
                                </div>
                                <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
                                    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Rich Image Campaigns</p>
                                    <p className="text-2xl font-black text-amber-600 mt-1">{analytics.withImages}</p>
                                </div>
                            </div>

                            {/* History Table Card */}
                            <div className="bg-white rounded-2xl border border-gray-100 shadow-lg overflow-hidden">
                                <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                                        <input
                                            type="text"
                                            value={historySearch}
                                            onChange={(e) => setHistorySearch(e.target.value)}
                                            placeholder="Search broadcasts by title, audience or category…"
                                            className="text-xs border border-gray-200 rounded-xl px-3 py-2 bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-400 outline-none w-full max-w-xs"
                                        />
                                        <select
                                            value={statusFilter}
                                            onChange={(e) => setStatusFilter(e.target.value)}
                                            className="text-xs border border-gray-200 rounded-xl px-2.5 py-2 bg-gray-50 font-semibold text-gray-600 outline-none"
                                        >
                                            <option value="all">All Status</option>
                                            <option value="sent">Sent</option>
                                            <option value="scheduled">Scheduled</option>
                                            <option value="processing">Processing</option>
                                            <option value="partial">Partial</option>
                                            <option value="failed">Failed</option>
                                            <option value="cancelled">Cancelled</option>
                                        </select>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {canManage && (analytics.scheduled > 0 || analytics.retryPending > 0) && (
                                            <button
                                                type="button"
                                                onClick={handleProcessDueScheduled}
                                                className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center gap-1.5 border border-indigo-200"
                                            >
                                                <Zap className="w-3.5 h-3.5" />
                                                Run Due Scheduled
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={fetchBroadcastHistory}
                                            disabled={historyLoading}
                                            className="px-3 py-2 rounded-xl bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-bold flex items-center gap-1.5 border border-gray-200"
                                        >
                                            <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
                                            Refresh
                                        </button>
                                    </div>
                                </div>

                                <div className="overflow-x-auto">
                                    {historyLoading && history.length === 0 ? (
                                        <div className="p-10 text-center text-gray-400 text-sm flex items-center justify-center gap-2">
                                            <Loader2 className="w-4 h-4 animate-spin" /> Loading broadcast history…
                                        </div>
                                    ) : filteredHistory.length === 0 ? (
                                        <div className="p-10 text-center text-gray-400 text-sm">
                                            No broadcasts match your filters yet.
                                        </div>
                                    ) : (
                                        <table className="w-full text-left border-collapse table-auto">
                                            <thead>
                                                <tr className="bg-gray-50/70 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider border-b border-gray-100">
                                                    <th className="py-2.5 pl-3 pr-2 w-[26%]">Campaign</th>
                                                    <th className="py-2.5 px-2">Audience</th>
                                                    <th className="py-2.5 px-2">Status</th>
                                                    <th className="py-2.5 px-2">Delivery</th>
                                                    <th className="py-2.5 px-2">Validity</th>
                                                    <th className="py-2.5 px-2">Time (IST)</th>
                                                    <th className="py-2.5 pl-2 pr-3 text-right">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100 text-xs">
                                                {filteredHistory.map((item) => {
                                                    const display = getEffectiveBroadcastDisplay(item, nowTickMs);
                                                    const validity = formatValiditySummary(item, nowTickMs);
                                                    const badgeStatus = display.isExpired ? 'expired' : item.status;
                                                    const primaryTs = formatCompactDateTime(
                                                        item.status === 'scheduled' && item.scheduled_for
                                                            ? item.scheduled_for
                                                            : item.completed_at || item.sent_at || item.last_attempt_at || item.created_at
                                                    );
                                                    const canDeleteItem = canManage && item.status !== 'processing' && item.status !== 'sending';
                                                    return (
                                                    <tr key={item.id} className="hover:bg-amber-50/20 transition-colors">
                                                        <td className="py-2.5 pl-3 pr-2 max-w-[230px]">
                                                            <div className="flex items-center gap-2.5 min-w-0">
                                                                {display.isExpired && display.hadImage ? (
                                                                    <div
                                                                        className="w-10 h-9 rounded-lg bg-slate-100 text-slate-400 border border-dashed border-slate-300 flex flex-col items-center justify-center shrink-0 text-[7.5px] font-bold leading-tight text-center px-0.5"
                                                                        title="Image Expired"
                                                                    >
                                                                        <span>Image</span>
                                                                        <span>Expired</span>
                                                                    </div>
                                                                ) : display.imageUrl ? (
                                                                    <img
                                                                        src={display.imageUrl}
                                                                        alt=""
                                                                        className="w-10 h-9 rounded-lg object-cover border border-gray-200 shrink-0"
                                                                    />
                                                                ) : (
                                                                    <div className="w-10 h-9 rounded-lg bg-gray-100 text-gray-400 flex items-center justify-center shrink-0">
                                                                        <Bell className="w-3.5 h-3.5" />
                                                                    </div>
                                                                )}
                                                                <div className="min-w-0 flex-1">
                                                                    <p className={`font-bold truncate text-[12px] leading-snug ${display.isExpired ? 'text-slate-500 italic' : 'text-gray-900'}`}>
                                                                        {display.title}
                                                                    </p>
                                                                    <p className={`text-[10.5px] truncate leading-snug ${display.isExpired ? 'text-slate-400 italic' : 'text-gray-500'}`}>
                                                                        {display.message}
                                                                    </p>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap">
                                                            <div className="flex flex-col gap-0.5">
                                                                <span className="font-bold text-gray-700 capitalize text-[11px]">{item.target_audience}</span>
                                                                <span className="text-[9.5px] font-semibold text-gray-400 uppercase">{item.category}</span>
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap">
                                                            <div className="flex flex-col items-start gap-0.5">
                                                                <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase border ${STATUS_STYLE[badgeStatus] || STATUS_STYLE.draft}`}>
                                                                    {badgeStatus}
                                                                </span>
                                                                {(item.attempt_count || 0) > 0 && (
                                                                    <span className="text-[9.5px] text-gray-400 font-semibold">
                                                                        Try {item.attempt_count}/{item.max_attempts || 3}
                                                                    </span>
                                                                )}
                                                                {(item.last_error || item.error_summary) && (() => {
                                                                    const readableErr = formatHumanDeliveryError(item);
                                                                    return readableErr ? (
                                                                        <span className="text-[9.5px] text-red-500 max-w-[115px] truncate" title={readableErr}>
                                                                            {readableErr}
                                                                        </span>
                                                                    ) : null;
                                                                })()}
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap">
                                                            <div className="text-[11px] font-semibold text-gray-700">
                                                                {item.total_recipients.toLocaleString()} users
                                                            </div>
                                                            <div className="text-[9.5px] text-gray-400">
                                                                <span className="text-emerald-600 font-bold">{item.delivered_count} ok</span>
                                                                {' • '}
                                                                <span className={item.failed_count > 0 ? 'text-red-500 font-bold' : ''}>{item.failed_count} fail</span>
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap text-[10.5px]">
                                                            <div className="flex flex-col gap-0.5">
                                                                <span className={`font-bold leading-snug ${validity.toneClass}`}>
                                                                    {validity.label}
                                                                </span>
                                                                {validity.subLabel && (
                                                                    <span className="text-[9.5px] text-gray-400 leading-snug">
                                                                        {validity.subLabel.replace(/^Exp:\s*/, '').replace(/,\s*/, ' · ').replace(/\s*IST$/, '')}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap text-[10.5px] text-gray-500">
                                                            {item.status === 'scheduled' && item.scheduled_for ? (
                                                                (() => {
                                                                    const cd = formatScheduleCountdown(item.scheduled_for, nowTickMs);
                                                                    return (
                                                                        <div className="flex flex-col gap-0.5">
                                                                            <span className="font-semibold text-gray-700 leading-snug">{primaryTs.date}</span>
                                                                            <span className={`text-[9.5px] font-bold leading-snug ${cd.isOverdue ? 'text-amber-600' : cd.isDue ? 'text-indigo-600' : 'text-gray-400'}`}>
                                                                                {cd.text}
                                                                            </span>
                                                                        </div>
                                                                    );
                                                                })()
                                                            ) : item.status === 'failed' && item.next_retry_at ? (
                                                                <div className="flex flex-col gap-0.5">
                                                                    <span className="leading-snug">{formatCompactDateTime(item.last_attempt_at || item.created_at).date}</span>
                                                                    <span className="text-[9.5px] font-bold text-amber-600 leading-snug">
                                                                        Retry: {formatCompactDateTime(item.next_retry_at).time.replace(/\s*IST$/, '')}
                                                                    </span>
                                                                </div>
                                                            ) : (
                                                                <div className="flex flex-col gap-0.5">
                                                                    <span className="font-medium text-gray-700 leading-snug">{primaryTs.date}</span>
                                                                    {primaryTs.time && (
                                                                        <span className="text-[9.5px] text-gray-400 leading-snug">
                                                                            {primaryTs.time.replace(/\s*IST$/, '')}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                                                            <div className="inline-flex items-center justify-end gap-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setPreviewBroadcast(item)}
                                                                    className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 transition-colors"
                                                                    title="Inspect Broadcast"
                                                                    aria-label="Inspect Broadcast"
                                                                >
                                                                    <Eye className="w-3.5 h-3.5" />
                                                                </button>
                                                                {canManage && item.status === 'scheduled' && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            disabled={processingActionId === item.id}
                                                                            onClick={() => handleSendScheduledNow(item.id)}
                                                                            className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold"
                                                                        >
                                                                            Send
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            disabled={processingActionId === item.id}
                                                                            onClick={() => handleCancelScheduled(item.id)}
                                                                            className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 transition-colors"
                                                                            title="Cancel Scheduled"
                                                                            aria-label="Cancel Scheduled"
                                                                        >
                                                                            <Ban className="w-3.5 h-3.5" />
                                                                        </button>
                                                                    </>
                                                                )}
                                                                {canDeleteItem && (
                                                                    <button
                                                                        type="button"
                                                                        disabled={isDeletingId === item.id}
                                                                        onClick={() => {
                                                                            setDeleteInAppCopies(true);
                                                                            setDeleteTarget(item);
                                                                        }}
                                                                        className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 transition-colors disabled:opacity-50"
                                                                        title="Delete Notification"
                                                                        aria-label="Delete Notification"
                                                                    >
                                                                        <Trash2 className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* ── Confirmation Modal ──────────────────────────────────── */}
            <AnimatePresence>
                {showConfirmModal && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
                        onClick={() => setShowConfirmModal(false)}
                    >
                        <motion.div
                            initial={{ scale: 0.9, opacity: 0, y: 20 }}
                            animate={{ scale: 1, opacity: 1, y: 0 }}
                            exit={{ scale: 0.9, opacity: 0, y: 20 }}
                            transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                            className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center gap-3 mb-3">
                                <div className="p-2 bg-amber-100 rounded-xl">
                                    {sendMode === 'schedule' ? <Calendar className="w-5 h-5 text-amber-600" /> : <Send className="w-5 h-5 text-amber-600" />}
                                </div>
                                <div>
                                    <h3 className="text-lg font-bold text-gray-900">
                                        {sendMode === 'schedule' ? 'Confirm Schedule' : 'Confirm Broadcast'}
                                    </h3>
                                    <p className="text-xs text-gray-500">
                                        {sendMode === 'schedule'
                                            ? `Scheduled for ${formatIstTimestamp(parseIstDateTimeInputToUtcIso(scheduledFor))}`
                                            : 'Dispatches in-app & FCM push immediately'}
                                    </p>
                                </div>
                            </div>

                            <div className="bg-gray-50 rounded-xl p-3.5 mb-4 border border-gray-100">
                                <div className="flex items-center justify-between mb-2">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{category} • {target}</span>
                                    <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
                                        {audienceCount?.toLocaleString() || 0} recipients
                                    </span>
                                </div>
                                <p className="font-bold text-gray-900 text-sm">{title || '(No title)'}</p>
                                <p className="text-xs text-gray-600 mt-1 leading-relaxed">{message || '(No message)'}</p>
                                {uploadedMedia && (
                                    <img
                                        src={uploadedMedia.imageUrl}
                                        alt="Notification attachment preview"
                                        className="w-full h-36 object-cover rounded-lg mt-2.5 border border-gray-200"
                                    />
                                )}
                            </div>

                            <div className="flex gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setShowConfirmModal(false)}
                                    className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50 transition-colors text-sm"
                                >
                                    Cancel
                                </button>
                                <motion.button
                                    type="button"
                                    onClick={handleSend}
                                    whileHover={{ scale: 1.02 }}
                                    whileTap={{ scale: 0.97 }}
                                    className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold hover:from-amber-600 hover:to-orange-600 transition-all shadow-md shadow-amber-200/40 text-sm"
                                >
                                    {sendMode === 'schedule' ? '🗓️ Schedule' : '🚀 Send Now'}
                                </motion.button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── History Broadcast Inspector Modal ────────────────────── */}
            <AnimatePresence>
                {previewBroadcast && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center z-50 p-4"
                        onClick={() => setPreviewBroadcast(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.92, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.92, opacity: 0 }}
                            className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between mb-3">
                                <h3 className="text-base font-extrabold text-gray-900">Broadcast Analytics & Preview</h3>
                                <button
                                    type="button"
                                    onClick={() => setPreviewBroadcast(null)}
                                    className="p-1.5 rounded-full hover:bg-gray-100 text-gray-500"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>

                            {(() => {
                                const modalDisplay = getEffectiveBroadcastDisplay(previewBroadcast, nowTickMs);
                                const modalBadge = modalDisplay.isExpired ? 'expired' : previewBroadcast.status;
                                return (
                                    <div className="bg-gray-50 rounded-xl p-4 border border-gray-100 mb-4">
                                        <div className="flex items-center justify-between gap-2 mb-2">
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${STATUS_STYLE[modalBadge] || ''}`}>
                                                {modalBadge}
                                            </span>
                                            <span className="text-[11px] font-bold text-gray-500 uppercase">
                                                {previewBroadcast.category} • {previewBroadcast.target_audience}
                                            </span>
                                        </div>
                                        <h4 className={`font-extrabold text-sm ${modalDisplay.isExpired ? 'text-slate-500 italic' : 'text-gray-900'}`}>
                                            {modalDisplay.title}
                                        </h4>
                                        <p className={`text-xs mt-1 leading-relaxed ${modalDisplay.isExpired ? 'text-slate-400 italic' : 'text-gray-600'}`}>
                                            {modalDisplay.message}
                                        </p>
                                        {modalDisplay.isExpired && modalDisplay.hadImage ? (
                                            <div className="w-full h-28 rounded-xl mt-3 border border-dashed border-slate-300 bg-slate-100 text-slate-500 flex flex-col items-center justify-center gap-1 text-xs font-bold">
                                                <ImagePlus className="w-5 h-5 text-slate-400" />
                                                <span>Image Expired</span>
                                            </div>
                                        ) : modalDisplay.imageUrl ? (
                                            <img
                                                src={modalDisplay.imageUrl}
                                                alt="Broadcast media"
                                                className="w-full max-h-60 object-contain rounded-xl mt-3 border border-gray-200 bg-white"
                                            />
                                        ) : null}
                                    </div>
                                );
                            })()}

                            <div className="grid grid-cols-4 gap-2 text-center">
                                <div className="bg-gray-50 p-2.5 rounded-xl">
                                    <div className="text-[10px] text-gray-400 font-bold uppercase">Recipients</div>
                                    <div className="text-sm font-black text-gray-900">{previewBroadcast.total_recipients}</div>
                                </div>
                                <div className="bg-gray-50 p-2.5 rounded-xl">
                                    <div className="text-[10px] text-gray-400 font-bold uppercase">Active Tokens</div>
                                    <div className="text-sm font-black text-gray-900">{previewBroadcast.total_tokens}</div>
                                </div>
                                <div className="bg-emerald-50 p-2.5 rounded-xl">
                                    <div className="text-[10px] text-emerald-600 font-bold uppercase">Delivered</div>
                                    <div className="text-sm font-black text-emerald-700">{previewBroadcast.delivered_count}</div>
                                </div>
                                <div className="bg-red-50 p-2.5 rounded-xl">
                                    <div className="text-[10px] text-red-500 font-bold uppercase">Perm. Failed</div>
                                    <div className="text-sm font-black text-red-700">
                                        {previewBroadcast.permanent_failed_count ?? previewBroadcast.failed_count}
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-center mt-2">
                                <div className="bg-amber-50/70 p-2 rounded-xl border border-amber-100">
                                    <div className="text-[9px] text-amber-700 font-bold uppercase">Retryable Fail</div>
                                    <div className="text-xs font-black text-amber-800">{previewBroadcast.retryable_failed_count ?? 0}</div>
                                </div>
                                <div className="bg-gray-50 p-2 rounded-xl border border-gray-100">
                                    <div className="text-[9px] text-gray-500 font-bold uppercase">Invalidated Tokens</div>
                                    <div className="text-xs font-black text-gray-800">{previewBroadcast.invalidated_tokens_count ?? 0}</div>
                                </div>
                                <div className="bg-indigo-50/70 p-2 rounded-xl border border-indigo-100">
                                    <div className="text-[9px] text-indigo-700 font-bold uppercase">Pending</div>
                                    <div className="text-xs font-black text-indigo-800">{previewBroadcast.pending_count ?? 0}</div>
                                </div>
                            </div>

                            {(previewBroadcast.last_error || previewBroadcast.error_summary) && (
                                <p className="mt-3 text-[11px] text-red-700 bg-red-50 border border-red-100 rounded-lg p-2.5 font-medium">
                                    {formatHumanDeliveryError(previewBroadcast)}
                                </p>
                            )}

                            {(previewBroadcast.expires_at || previewBroadcast.content_deleted_at || previewBroadcast.image_deleted_at || previewBroadcast.cleanup_status) && (
                                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                    {previewBroadcast.expires_at && (
                                        <div>
                                            <span className="text-slate-400 font-bold uppercase text-[9px] block">Expires At (IST)</span>
                                            <span className="font-semibold text-slate-700">{formatIstTimestamp(previewBroadcast.expires_at)}</span>
                                        </div>
                                    )}
                                    <div>
                                        <span className="text-slate-400 font-bold uppercase text-[9px] block">Cleanup Status</span>
                                        <span className="font-bold text-slate-700 capitalize">
                                            {(previewBroadcast.cleanup_status || 'pending').replace('_', ' ')}
                                            {(previewBroadcast.cleanup_attempts || 0) > 0 ? ` (${previewBroadcast.cleanup_attempts}x)` : ''}
                                        </span>
                                    </div>
                                    {previewBroadcast.content_deleted_at && (
                                        <div>
                                            <span className="text-slate-400 font-bold uppercase text-[9px] block">Content Deleted</span>
                                            <span className="font-semibold text-slate-700">{formatIstTimestamp(previewBroadcast.content_deleted_at)}</span>
                                        </div>
                                    )}
                                    {previewBroadcast.image_deleted_at && (
                                        <div>
                                            <span className="text-slate-400 font-bold uppercase text-[9px] block">Image Deleted</span>
                                            <span className="font-semibold text-slate-700">{formatIstTimestamp(previewBroadcast.image_deleted_at)}</span>
                                        </div>
                                    )}
                                </div>
                            )}

                            {(previewBroadcast.scheduled_for || previewBroadcast.started_at || previewBroadcast.next_retry_at) && (
                                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                                    {previewBroadcast.scheduled_for && (
                                        <div>
                                            <span className="text-gray-400 font-bold uppercase text-[9px] block">Scheduled (IST)</span>
                                            <span className="font-semibold text-gray-700">{formatIstTimestamp(previewBroadcast.scheduled_for)}</span>
                                        </div>
                                    )}
                                    {(previewBroadcast.last_attempt_at || previewBroadcast.started_at) && (
                                        <div>
                                            <span className="text-gray-400 font-bold uppercase text-[9px] block">Last Attempt</span>
                                            <span className="font-semibold text-gray-700">
                                                {formatIstTimestamp(previewBroadcast.last_attempt_at || previewBroadcast.started_at, { includeSeconds: true })}
                                            </span>
                                        </div>
                                    )}
                                    {previewBroadcast.next_retry_at && (
                                        <div>
                                            <span className="text-amber-600 font-bold uppercase text-[9px] block">Next Retry</span>
                                            <span className="font-semibold text-amber-700">{formatIstTimestamp(previewBroadcast.next_retry_at, { includeSeconds: true })}</span>
                                        </div>
                                    )}
                                    <div>
                                        <span className="text-gray-400 font-bold uppercase text-[9px] block">Attempts</span>
                                        <span className="font-semibold text-gray-700">{previewBroadcast.attempt_count || 0} / {previewBroadcast.max_attempts || 3}</span>
                                    </div>
                                </div>
                            )}

                            {previewLogs.length > 0 && (
                                <div className="mt-3">
                                    <p className="text-[10px] font-extrabold text-gray-500 uppercase tracking-wider mb-1.5">
                                        Execution Logs
                                    </p>
                                    <div className="space-y-1 max-h-32 overflow-y-auto">
                                        {previewLogs.map((log) => (
                                            <div key={log.id} className="text-[10px] bg-gray-50 rounded-lg px-2.5 py-1.5 flex items-center justify-between border border-gray-100">
                                                <span>
                                                    <strong>#{log.attempt_number}</strong> ({log.trigger_source}) • {formatIstTimestamp(log.started_at, { includeSeconds: true })}
                                                </span>
                                                <span className="font-bold text-gray-700">
                                                    {log.status} • {log.delivered_count}/{log.total_tokens} • {formatDurationMs(log.duration_ms)}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {canManage && previewBroadcast.status !== 'processing' && previewBroadcast.status !== 'sending' && (
                                <div className="mt-4 pt-3 border-t border-gray-100 flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDeleteInAppCopies(true);
                                            setDeleteTarget(previewBroadcast);
                                        }}
                                        className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Delete Notification
                                    </button>
                                </div>
                            )}
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Delete Broadcast Confirmation Modal ────────────────── */}
            <AnimatePresence>
                {deleteTarget && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center z-[60] p-4"
                        onClick={() => !isDeletingId && setDeleteTarget(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.92, opacity: 0, y: 12 }}
                            animate={{ scale: 1, opacity: 1, y: 0 }}
                            exit={{ scale: 0.92, opacity: 0, y: 12 }}
                            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                            className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center gap-3 mb-3">
                                <div className="p-2 bg-red-100 rounded-xl shrink-0">
                                    <Trash2 className="w-5 h-5 text-red-600" />
                                </div>
                                <div>
                                    <h3 className="text-base font-extrabold text-gray-900">Delete Notification?</h3>
                                    <p className="text-xs text-gray-500">This permanently removes the campaign from history.</p>
                                </div>
                            </div>

                            <div className="bg-gray-50 rounded-xl p-3 border border-gray-100 mb-3">
                                <p className="text-xs font-bold text-gray-900 truncate">
                                    {getEffectiveBroadcastDisplay(deleteTarget, nowTickMs).title}
                                </p>
                                <p className="text-[11px] text-gray-500 truncate mt-0.5">
                                    {getEffectiveBroadcastDisplay(deleteTarget, nowTickMs).message}
                                </p>
                                <p className="text-[10px] text-gray-400 font-semibold mt-1.5 uppercase">
                                    {deleteTarget.status} • {deleteTarget.target_audience} • {deleteTarget.category}
                                </p>
                            </div>

                            <label className="flex items-start gap-2 text-xs text-gray-700 bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 mb-3 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={deleteInAppCopies}
                                    onChange={(e) => setDeleteInAppCopies(e.target.checked)}
                                    className="mt-0.5 rounded border-gray-300 text-red-600 focus:ring-red-500"
                                />
                                <span>
                                    Also remove this notification from users&apos; in-app inbox.
                                    <span className="block text-[10.5px] text-gray-500 mt-0.5">
                                        Note: Push notifications already delivered to phone OS notification trays cannot be recalled remotely.
                                    </span>
                                </span>
                            </label>

                            <div className="flex gap-2.5">
                                <button
                                    type="button"
                                    disabled={Boolean(isDeletingId)}
                                    onClick={() => setDeleteTarget(null)}
                                    className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50 transition-colors text-xs disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    disabled={Boolean(isDeletingId)}
                                    onClick={handleConfirmDeleteBroadcast}
                                    className="flex-1 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold transition-colors shadow-md shadow-red-200/50 text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                                >
                                    {isDeletingId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                                    {isDeletingId ? 'Deleting…' : 'Delete Permanently'}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </PageLayout>
    );
};

export default PushNotifications;
