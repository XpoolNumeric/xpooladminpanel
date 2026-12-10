import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Archive,
    AlertTriangle,
    CheckCircle2,
    Clock,
    Download,
    FileCheck2,
    FileText,
    FolderArchive,
    History,
    Loader2,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    Trash2,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
    confirmExportDownload,
    createDriverDataExport,
    deleteOriginalDriverProofs,
    downloadExportArchiveWithConfirmation,
    fetchDriverExportAuditLogs,
    fetchDriverExportHistory,
    formatBytes,
    generateExportIdempotencyKey,
    prepareDriverExportPreview,
    purgeQuarantinedDriverProofs,
} from '../../utils/driverExportService';
import { useStaffAuth } from '../../context/StaffAuthContext';

export const EXPORT_PROGRESS_STEPS = [
    { key: 'collecting', label: 'Collecting driver information' },
    { key: 'fetching', label: 'Fetching uploaded proofs' },
    { key: 'organizing', label: 'Organizing documents' },
    { key: 'text_report', label: 'Generating TEXT report' },
    { key: 'archiving', label: 'Creating ZIP archive' },
    { key: 'validating', label: 'Validating ZIP integrity' },
    { key: 'preparing', label: 'Preparing download' },
];

export const EXPORT_STATUS_STYLES = {
    GENERATING: { label: 'Generating', className: 'bg-sky-50 text-sky-700 border-sky-200' },
    READY: { label: 'Ready', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    DOWNLOAD_PENDING: { label: 'Download Pending', className: 'bg-amber-50 text-amber-800 border-amber-200' },
    DOWNLOADED: { label: 'Downloaded', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    DELETION_PENDING: { label: 'Deletion Pending', className: 'bg-orange-50 text-orange-800 border-orange-200' },
    PARTIALLY_DELETED: { label: 'Partially Deleted', className: 'bg-rose-50 text-rose-700 border-rose-200' },
    DELETED: { label: 'Proofs Deleted', className: 'bg-slate-100 text-slate-700 border-slate-300' },
    FAILED: { label: 'Failed', className: 'bg-red-50 text-red-700 border-red-200' },
};

export const DELETION_STATUS_STYLES = {
    NONE: { label: 'Originals Intact', className: 'bg-slate-50 text-slate-600 border-slate-200' },
    DELETION_PENDING: { label: 'Pending Deletion', className: 'bg-orange-50 text-orange-700 border-orange-200' },
    QUARANTINED: { label: 'Quarantined (7d Recovery)', className: 'bg-amber-50 text-amber-800 border-amber-200' },
    PARTIALLY_DELETED: { label: 'Partially Deleted', className: 'bg-rose-50 text-rose-700 border-rose-200' },
    DELETED: { label: 'Permanently Purged', className: 'bg-slate-100 text-slate-700 border-slate-300' },
    FAILED: { label: 'Deletion Failed', className: 'bg-red-50 text-red-700 border-red-200' },
};

function formatDateTime(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function StatusPill({ status, map }) {
    const cfg = map[status] || { label: status || 'UNKNOWN', className: 'bg-gray-50 text-gray-600 border-gray-200' };
    return (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${cfg.className}`}>
            {cfg.label}
        </span>
    );
}

export default function DriverDataExportPanel({
    driver,
    exportModalOpen,
    onOpenExportModal,
    onCloseExportModal,
    onProofsUpdated,
}) {
    const { hasPermission } = useStaffAuth();
    const canDeleteProofs = hasPermission('proofs.manage') || hasPermission('driver_approvals.manage');

    const [activeSubTab, setActiveSubTab] = useState('history'); // 'history' | 'audit'
    const [exportsList, setExportsList] = useState([]);
    const [auditLogs, setAuditLogs] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(true);

    // Export Modal state
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewError, setPreviewError] = useState(null);
    const [previewData, setPreviewData] = useState(null);
    const [includeCompleteDetails, setIncludeCompleteDetails] = useState(true);
    const [includeProofs, setIncludeProofs] = useState(true);
    const [includeVerification, setIncludeVerification] = useState(true);
    const [includeActivity, setIncludeActivity] = useState(true);

    const [exporting, setExporting] = useState(false);
    const [activeProgressIndex, setActiveProgressIndex] = useState(-1);
    const [exportError, setExportError] = useState(null);
    const [completedExport, setCompletedExport] = useState(null);
    const [downloadingId, setDownloadingId] = useState(null);

    // Delete & Purge modals
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
    const [deletionReason, setDeletionReason] = useState('');
    const [deletingProofs, setDeletingProofs] = useState(false);
    const [deletionResult, setDeletionResult] = useState(null);

    const [purgeTarget, setPurgeTarget] = useState(null);
    const [permanentConfirmInput, setPermanentConfirmInput] = useState('');
    const [purgeReason, setPurgeReason] = useState('');
    const [purgingProofs, setPurgingProofs] = useState(false);

    const progressTimerRef = useRef(null);
    const idempotencyKeyRef = useRef(null);

    const loadHistoryAndLogs = useCallback(async () => {
        if (!driver?.id) return;
        setLoadingHistory(true);
        try {
            const [history, logs] = await Promise.all([
                fetchDriverExportHistory(driver.id),
                fetchDriverExportAuditLogs(driver.id),
            ]);
            setExportsList(history);
            setAuditLogs(logs);
        } catch (err) {
            console.error('[DriverDataExportPanel] Failed to load export history:', err);
        } finally {
            setLoadingHistory(false);
        }
    }, [driver?.id]);

    useEffect(() => {
        loadHistoryAndLogs();
    }, [loadHistoryAndLogs]);

    // Load preview whenever export modal opens
    useEffect(() => {
        if (!exportModalOpen || !driver?.id) return;
        let cancelled = false;

        setPreviewLoading(true);
        setPreviewError(null);
        setExportError(null);
        setCompletedExport(null);
        setActiveProgressIndex(-1);
        idempotencyKeyRef.current = generateExportIdempotencyKey(driver.id);

        prepareDriverExportPreview(driver.id)
            .then((res) => {
                if (!cancelled) setPreviewData(res);
            })
            .catch((err) => {
                if (!cancelled) setPreviewError(err.message || 'Unable to inspect driver proof storage.');
            })
            .finally(() => {
                if (!cancelled) setPreviewLoading(false);
            });

        return () => {
            cancelled = true;
            if (progressTimerRef.current) {
                clearInterval(progressTimerRef.current);
                progressTimerRef.current = null;
            }
        };
    }, [exportModalOpen, driver?.id]);

    const proofFilesForDeletion = useMemo(() => {
        const files = deleteTarget?.manifest_summary?.files || [];
        return files.filter((f) => f && f.bucket && f.storagePath);
    }, [deleteTarget]);

    const handleStartExport = async () => {
        if (!driver?.id || exporting) return;
        setExporting(true);
        setExportError(null);
        setCompletedExport(null);
        setActiveProgressIndex(0);

        if (progressTimerRef.current) clearInterval(progressTimerRef.current);
        let stepCursor = 0;
        progressTimerRef.current = setInterval(() => {
            stepCursor = Math.min(stepCursor + 1, 5);
            setActiveProgressIndex(stepCursor);
        }, 650);

        try {
            const res = await createDriverDataExport({
                driverId: driver.id,
                idempotencyKey: idempotencyKeyRef.current || generateExportIdempotencyKey(driver.id),
                includeCompleteDetails,
                includeProofs,
                includeVerification,
                includeActivity,
            });

            if (progressTimerRef.current) {
                clearInterval(progressTimerRef.current);
                progressTimerRef.current = null;
            }
            setActiveProgressIndex(6);

            let finalRecord = res.exportRecord;
            try {
                const downloaded = await downloadExportArchiveWithConfirmation({
                    driverId: driver.id,
                    exportId: res.exportRecord.id,
                    signedUrl: res.downloadUrl,
                    archiveFilename: res.exportRecord.archive_filename,
                });
                finalRecord = downloaded.exportRecord || res.exportRecord;
                toast.success(`ZIP downloaded (${formatBytes(downloaded.bytesDownloaded)})`);
            } catch (dlErr) {
                setExportError(
                    `${dlErr.message} Your archive was generated safely in history—click Download ZIP below to retry.`
                );
            }

            setCompletedExport(finalRecord);
            await loadHistoryAndLogs();
        } catch (err) {
            if (progressTimerRef.current) {
                clearInterval(progressTimerRef.current);
                progressTimerRef.current = null;
            }
            idempotencyKeyRef.current = generateExportIdempotencyKey(driver.id);
            setExportError(err.message || 'Archive generation failed.');
            toast.error(err.message || 'Export failed');
            await loadHistoryAndLogs();
        } finally {
            setExporting(false);
        }
    };

    const handleRetryDownload = async (exp) => {
        if (!exp?.id || !driver?.id) return;
        setDownloadingId(exp.id);
        try {
            const result = await downloadExportArchiveWithConfirmation({
                driverId: driver.id,
                exportId: exp.id,
                archiveFilename: exp.archive_filename,
            });
            toast.success(`Downloaded ${result.archiveFilename}`);
            if (completedExport?.id === exp.id) {
                setCompletedExport(result.exportRecord);
                setExportError(null);
            }
            await loadHistoryAndLogs();
        } catch (err) {
            toast.error(err.message || 'Failed to download ZIP archive');
        } finally {
            setDownloadingId(null);
        }
    };

    const openDeleteDialog = (exp) => {
        setDeleteTarget(exp);
        setConfirmDeleteChecked(false);
        setDeletionReason('Archived & verified via XPOOL Admin Export');
        setDeletionResult(null);
    };

    const handleConfirmDeleteOriginals = async () => {
        if (!deleteTarget || !confirmDeleteChecked || deletingProofs) return;
        setDeletingProofs(true);
        try {
            const res = await deleteOriginalDriverProofs({
                driverId: driver.id,
                exportId: deleteTarget.id,
                explicitConfirm: true,
                reason: deletionReason.trim() || 'Archived & verified via XPOOL Admin Export',
            });
            setDeletionResult(res);
            toast.success(
                `Moved ${res.deletedCount} proof file(s) to recoverable 7-day quarantine and cleared proof references.`
            );
            await loadHistoryAndLogs();
            if (typeof onProofsUpdated === 'function') {
                await onProofsUpdated();
            }
        } catch (err) {
            toast.error(err.message || 'Proof deletion failed');
        } finally {
            setDeletingProofs(false);
        }
    };

    const openPurgeDialog = (exp) => {
        setPurgeTarget(exp);
        setPermanentConfirmInput('');
        setPurgeReason('Confirmed permanent removal of archived quarantine proofs');
    };

    const handleConfirmPermanentPurge = async () => {
        if (!purgeTarget || permanentConfirmInput !== 'DELETE PERMANENTLY' || purgingProofs) return;
        setPurgingProofs(true);
        try {
            const res = await purgeQuarantinedDriverProofs({
                driverId: driver.id,
                exportId: purgeTarget.id,
                permanentConfirm: 'DELETE PERMANENTLY',
                reason: purgeReason.trim() || undefined,
            });
            toast.success(`Permanently purged ${res.purgedCount} quarantined file(s).`);
            setPurgeTarget(null);
            await loadHistoryAndLogs();
        } catch (err) {
            toast.error(err.message || 'Permanent purge failed');
        } finally {
            setPurgingProofs(false);
        }
    };

    const isEligibleForProofDeletion = (exp) =>
        Boolean(
            canDeleteProofs &&
            exp?.integrity_verified &&
            exp?.export_status === 'DOWNLOADED' &&
            ['NONE', 'FAILED', 'PARTIALLY_DELETED'].includes(exp?.deletion_status) &&
            (exp?.manifest_summary?.files || []).some((f) => f?.bucket && f?.storagePath)
        );

    return (
        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 sm:p-8 mt-6">
            {/* Section Header */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-6 border-b border-gray-100">
                <div className="flex items-start gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                        <FolderArchive className="w-5 h-5 text-amber-600" />
                    </div>
                    <div>
                        <h3 className="text-lg font-extrabold text-gray-900">
                            Driver Data Export &amp; Proof Archival
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            Generate integrity-verified ZIP archives of driver records, proofs, verification reports &amp; ride history. Originals stay protected until download is confirmed.
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={loadHistoryAndLogs}
                        disabled={loadingHistory}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-600 hover:bg-gray-50 transition-colors"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                    </button>

                    <button
                        type="button"
                        onClick={onOpenExportModal}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gray-900 text-white text-xs font-bold hover:bg-gray-800 shadow-sm transition-colors"
                    >
                        <Archive className="w-3.5 h-3.5 text-amber-400" />
                        <span>Download All Data &amp; Proofs</span>
                    </button>
                </div>
            </div>

            {/* Sub-tabs */}
            <div className="flex items-center gap-2 mt-5 mb-4">
                <button
                    type="button"
                    onClick={() => setActiveSubTab('history')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        activeSubTab === 'history'
                            ? 'bg-amber-50 text-amber-900 border border-amber-200'
                            : 'text-gray-500 hover:bg-gray-50 border border-transparent'
                    }`}
                >
                    <History className="w-3.5 h-3.5" />
                    <span>Export History ({exportsList.length})</span>
                </button>
                <button
                    type="button"
                    onClick={() => setActiveSubTab('audit')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        activeSubTab === 'audit'
                            ? 'bg-amber-50 text-amber-900 border border-amber-200'
                            : 'text-gray-500 hover:bg-gray-50 border border-transparent'
                    }`}
                >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Deletion &amp; Export Audit Logs ({auditLogs.length})</span>
                </button>
            </div>

            {/* History Table */}
            {activeSubTab === 'history' && (
                <div>
                    {loadingHistory ? (
                        <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-500 font-semibold">
                            <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                            <span>Loading driver export history...</span>
                        </div>
                    ) : exportsList.length === 0 ? (
                        <div className="py-10 text-center rounded-2xl border border-dashed border-gray-200 bg-gray-50/50">
                            <FolderArchive className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                            <p className="text-sm font-bold text-gray-700">No exports created for this driver yet</p>
                            <p className="text-xs text-gray-500 mt-1">
                                Click &ldquo;Download All Data &amp; Proofs&rdquo; to package documents, records, and reports into a verified ZIP archive.
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-2xl border border-gray-100">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-gray-50/80 border-b border-gray-100 text-[11px] uppercase tracking-wider text-gray-500 font-bold">
                                        <th className="py-3 px-4">Archive &amp; Checksum</th>
                                        <th className="py-3 px-4">Created / Admin</th>
                                        <th className="py-3 px-4">Contents</th>
                                        <th className="py-3 px-4">Export Status</th>
                                        <th className="py-3 px-4">Proof Storage</th>
                                        <th className="py-3 px-4 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 text-xs">
                                    {exportsList.map((exp) => (
                                        <tr key={exp.id} className="hover:bg-gray-50/60 transition-colors">
                                            <td className="py-3.5 px-4 align-top">
                                                <div className="font-bold text-gray-900 break-all max-w-[260px]">
                                                    {exp.archive_filename}
                                                </div>
                                                <div className="flex items-center gap-2 mt-1">
                                                    {exp.integrity_verified ? (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                                            <CheckCircle2 className="w-3 h-3" />
                                                            Integrity Verified
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600">
                                                            <AlertTriangle className="w-3 h-3" />
                                                            Unverified
                                                        </span>
                                                    )}
                                                    {exp.archive_checksum && (
                                                        <span className="font-mono text-[10px] text-gray-400">
                                                            SHA256:{exp.archive_checksum.slice(0, 10)}...
                                                        </span>
                                                    )}
                                                </div>
                                                {exp.error_message && (
                                                    <p className="text-[11px] text-red-600 mt-1">{exp.error_message}</p>
                                                )}
                                            </td>

                                            <td className="py-3.5 px-4 align-top">
                                                <div className="font-semibold text-gray-800">{formatDateTime(exp.created_at)}</div>
                                                <div className="text-[11px] text-gray-500 mt-0.5">{exp.admin_email || 'Staff Admin'}</div>
                                                {exp.downloaded_at && (
                                                    <div className="text-[10px] text-emerald-700 mt-0.5 font-medium">
                                                        Downloaded {exp.download_count || 1}x • {formatDateTime(exp.downloaded_at)}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="py-3.5 px-4 align-top">
                                                <div className="font-bold text-gray-900">{exp.file_count} files</div>
                                                <div className="text-[11px] text-gray-500">{formatBytes(exp.archive_size)}</div>
                                            </td>

                                            <td className="py-3.5 px-4 align-top">
                                                <StatusPill status={exp.export_status} map={EXPORT_STATUS_STYLES} />
                                            </td>

                                            <td className="py-3.5 px-4 align-top">
                                                <StatusPill status={exp.deletion_status} map={DELETION_STATUS_STYLES} />
                                                {exp.deletion_status === 'QUARANTINED' && exp.quarantine_expires_at && (
                                                    <div className="text-[10px] text-amber-700 mt-1">
                                                        Retention ends {formatDateTime(exp.quarantine_expires_at)}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="py-3.5 px-4 align-top text-right">
                                                <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                                    {exp.archive_storage_path && exp.export_status !== 'FAILED' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRetryDownload(exp)}
                                                            disabled={downloadingId === exp.id}
                                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-[11px] font-bold hover:bg-gray-800 transition-colors disabled:opacity-50"
                                                        >
                                                            {downloadingId === exp.id ? (
                                                                <Loader2 className="w-3 h-3 animate-spin" />
                                                            ) : (
                                                                <Download className="w-3 h-3" />
                                                            )}
                                                            <span>Download ZIP</span>
                                                        </button>
                                                    )}

                                                    {isEligibleForProofDeletion(exp) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => openDeleteDialog(exp)}
                                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold hover:bg-rose-100 transition-colors"
                                                        >
                                                            <Trash2 className="w-3 h-3" />
                                                            <span>Delete Originals</span>
                                                        </button>
                                                    )}

                                                    {canDeleteProofs && exp.deletion_status === 'QUARANTINED' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => openPurgeDialog(exp)}
                                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700 transition-colors"
                                                        >
                                                            <ShieldAlert className="w-3 h-3" />
                                                            <span>Purge Quarantine</span>
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {/* Audit Logs Timeline */}
            {activeSubTab === 'audit' && (
                <div className="space-y-2.5">
                    {auditLogs.length === 0 ? (
                        <div className="py-8 text-center text-xs text-gray-500 rounded-2xl border border-dashed border-gray-200">
                            No export or proof-deletion audit events logged yet.
                        </div>
                    ) : (
                        auditLogs.map((log) => (
                            <div
                                key={log.id}
                                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3.5 rounded-2xl border border-gray-100 bg-gray-50/50 text-xs"
                            >
                                <div>
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-900 text-amber-300 font-mono text-[10px] font-bold mr-2">
                                        {log.action || log.event_type}
                                    </span>
                                    <span className="font-semibold text-gray-700">
                                        by {log.actor_email || log.admin_email || 'Staff Admin'}
                                    </span>
                                    {log.reason && (
                                        <span className="text-gray-600 ml-1">• {log.reason}</span>
                                    )}
                                    {(log.metadata || log.details) && Object.keys(log.metadata || log.details).length > 0 && (
                                        <div className="text-[11px] text-gray-500 mt-1 font-mono break-all">
                                            {JSON.stringify(log.metadata || log.details)}
                                        </div>
                                    )}
                                </div>
                                <div className="text-[11px] text-gray-500 font-medium whitespace-nowrap flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    {formatDateTime(log.created_at)}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            )}

            {/* ===================================================================== */}
            {/* EXPORT DIALOG                                                         */}
            {/* ===================================================================== */}
            {exportModalOpen && (
                <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 w-full max-w-2xl overflow-hidden my-8">
                        {/* Modal Header */}
                        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 bg-gray-50/70">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-2xl bg-amber-400/20 border border-amber-300 flex items-center justify-center">
                                    <Archive className="w-5 h-5 text-amber-700" />
                                </div>
                                <div>
                                    <h3 className="text-base font-extrabold text-gray-900">
                                        Download All Driver Data &amp; Proofs
                                    </h3>
                                    <p className="text-xs text-gray-500">
                                        Complete archive export &amp; verification package (ZIP)
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={onCloseExportModal}
                                disabled={exporting}
                                className="p-2 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-40"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
                            {/* Driver Summary Grid */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-gray-50 rounded-2xl p-4 border border-gray-100 text-xs">
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Driver Name</div>
                                    <div className="font-extrabold text-gray-900 mt-0.5 truncate">{driver?.full_name || 'N/A'}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Application ID</div>
                                    <div className="font-mono font-bold text-gray-800 mt-0.5 truncate" title={driver?.id}>
                                        #{driver?.id?.slice(0, 12)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Phone Number</div>
                                    <div className="font-bold text-gray-800 mt-0.5">{driver?.phone || 'N/A'}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Uploaded Proofs</div>
                                    <div className="font-extrabold text-gray-900 mt-0.5">
                                        {previewLoading ? 'Scanning...' : `${previewData?.proofCount ?? 0} file(s)`}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Total Storage Size</div>
                                    <div className="font-extrabold text-gray-900 mt-0.5">
                                        {previewLoading ? 'Calculating...' : formatBytes(previewData?.totalSizeBytes)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-[10px] font-bold uppercase text-gray-400">Last Updated &amp; Format</div>
                                    <div className="font-bold text-gray-800 mt-0.5">
                                        {formatDateTime(driver?.updated_at || driver?.created_at)} • <span className="text-amber-700">ZIP</span>
                                    </div>
                                </div>
                            </div>

                            {previewError && (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                                    <span>Preview scan warning: {previewError}. You can still proceed with archive creation.</span>
                                </div>
                            )}

                            {/* Export Inclusion Toggles */}
                            <div className="space-y-2">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                    Archive Contents
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                    {[
                                        {
                                            label: 'Include complete driver information',
                                            sub: '01_DRIVER_INFO/DRIVER_COMPLETE_DETAILS.txt & MANIFEST',
                                            checked: includeCompleteDetails,
                                            setter: setIncludeCompleteDetails,
                                        },
                                        {
                                            label: 'Include all uploaded proofs',
                                            sub: '02_DOCUMENTS/DL, Aadhaar, RC, Insurance, Permit & Profile',
                                            checked: includeProofs,
                                            setter: setIncludeProofs,
                                        },
                                        {
                                            label: 'Include verification report',
                                            sub: '03_VERIFICATION_REPORTS/ (when present)',
                                            checked: includeVerification,
                                            setter: setIncludeVerification,
                                        },
                                        {
                                            label: 'Include ride & relevant driver history',
                                            sub: '05_DRIVER_ACTIVITY/TRIPS_AND_EARNINGS.txt (when present)',
                                            checked: includeActivity,
                                            setter: setIncludeActivity,
                                        },
                                    ].map((opt) => (
                                        <label
                                            key={opt.label}
                                            className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer transition-colors ${
                                                opt.checked
                                                    ? 'bg-amber-50/40 border-amber-200'
                                                    : 'bg-white border-gray-200 opacity-75'
                                            }`}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={opt.checked}
                                                disabled={exporting}
                                                onChange={(e) => opt.setter(e.target.checked)}
                                                className="mt-0.5 rounded border-gray-300 text-amber-600 focus:ring-amber-500"
                                            />
                                            <div>
                                                <div className="font-bold text-gray-900">{opt.label}</div>
                                                <div className="text-[11px] text-gray-500">{opt.sub}</div>
                                            </div>
                                        </label>
                                    ))}
                                </div>
                            </div>

                            {/* Live 7-Step Progress Tracker */}
                            {(exporting || activeProgressIndex >= 0) && (
                                <div className="rounded-2xl border border-gray-200 bg-gray-50/70 p-4 space-y-2.5">
                                    <div className="text-xs font-extrabold text-gray-800 flex items-center justify-between">
                                        <span>Export Progress</span>
                                        <span className="text-[11px] text-gray-500">
                                            Step {Math.min(activeProgressIndex + 1, EXPORT_PROGRESS_STEPS.length)} of {EXPORT_PROGRESS_STEPS.length}
                                        </span>
                                    </div>
                                    <div className="space-y-1.5">
                                        {EXPORT_PROGRESS_STEPS.map((step, idx) => {
                                            const isDone = idx < activeProgressIndex || (!exporting && completedExport && idx === activeProgressIndex);
                                            const isActive = exporting && idx === activeProgressIndex;
                                            return (
                                                <div key={step.key} className="flex items-center gap-2.5 text-xs">
                                                    {isDone ? (
                                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                                    ) : isActive ? (
                                                        <Loader2 className="w-4 h-4 text-amber-600 animate-spin shrink-0" />
                                                    ) : (
                                                        <div className="w-4 h-4 rounded-full border border-gray-300 shrink-0" />
                                                    )}
                                                    <span
                                                        className={
                                                            isDone
                                                                ? 'text-emerald-800 font-bold'
                                                                : isActive
                                                                    ? 'text-gray-900 font-extrabold'
                                                                    : 'text-gray-400 font-medium'
                                                        }
                                                    >
                                                        {step.label}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Error Banner */}
                            {exportError && (
                                <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                                    <div className="space-y-1">
                                        <div className="font-bold">Attention Required</div>
                                        <div>{exportError}</div>
                                    </div>
                                </div>
                            )}

                            {/* Completed Export Summary + Post-Download Deletion Shortcut */}
                            {completedExport && (
                                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3 text-xs">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-start gap-2.5">
                                            <FileCheck2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                                            <div>
                                                <div className="font-extrabold text-emerald-950">
                                                    {completedExport.archive_filename}
                                                </div>
                                                <div className="text-[11px] text-emerald-800 mt-0.5">
                                                    {completedExport.file_count} files • {formatBytes(completedExport.archive_size)} • Integrity Verified
                                                </div>
                                            </div>
                                        </div>
                                        <StatusPill status={completedExport.export_status} map={EXPORT_STATUS_STYLES} />
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleRetryDownload(completedExport)}
                                            disabled={downloadingId === completedExport.id}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-900 text-white font-bold hover:bg-gray-800"
                                        >
                                            <Download className="w-3.5 h-3.5" />
                                            <span>Download ZIP Again</span>
                                        </button>

                                        {isEligibleForProofDeletion(completedExport) && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onCloseExportModal();
                                                    openDeleteDialog(completedExport);
                                                }}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold hover:bg-rose-700"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                                <span>Delete Original Proofs After Export</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 bg-gray-50/70">
                            <button
                                type="button"
                                onClick={onCloseExportModal}
                                disabled={exporting}
                                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                {completedExport ? 'Close' : 'Cancel'}
                            </button>
                            <button
                                type="button"
                                onClick={handleStartExport}
                                disabled={exporting || (!includeCompleteDetails && !includeProofs && !includeVerification && !includeActivity)}
                                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-gray-950 text-xs font-extrabold shadow-sm disabled:opacity-50 transition-colors"
                            >
                                {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                                <span>{exporting ? 'Generating Archive...' : 'Generate & Download ZIP'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ===================================================================== */}
            {/* EXPLICIT PROOF DELETION CONFIRMATION DIALOG                           */}
            {/* ===================================================================== */}
            {deleteTarget && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl shadow-2xl border border-rose-100 w-full max-w-2xl overflow-hidden my-8">
                        <div className="flex items-center justify-between px-6 py-5 border-b border-rose-100 bg-rose-50/60">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-2xl bg-rose-100 flex items-center justify-center">
                                    <Trash2 className="w-5 h-5 text-rose-700" />
                                </div>
                                <div>
                                    <h3 className="text-base font-extrabold text-rose-950">
                                        Delete Original Proofs After Export
                                    </h3>
                                    <p className="text-xs text-rose-700">
                                        Archive verified &amp; downloaded • Safe quarantine backup active
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deletingProofs}
                                className="p-2 rounded-xl text-rose-400 hover:text-rose-700 hover:bg-rose-100/60"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto text-xs">
                            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1">
                                <div className="font-extrabold flex items-center gap-1.5">
                                    <ShieldCheck className="w-4 h-4 text-amber-700" />
                                    Quarantine Protection &amp; Record Preservation
                                </div>
                                <p>
                                    All listed original proof files are copied into private quarantine for 7 days before removal from active driver buckets. Driver profile, approval status, ride history, verification reports, and audit logs remain preserved.
                                </p>
                            </div>

                            <div>
                                <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-2">
                                    Files Scheduled for Removal ({proofFilesForDeletion.length})
                                </div>
                                <div className="rounded-2xl border border-gray-200 divide-y divide-gray-100 max-h-48 overflow-y-auto">
                                    {proofFilesForDeletion.map((f, i) => (
                                        <div key={`${f.storagePath}-${i}`} className="px-3.5 py-2 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="font-bold text-gray-900 truncate">{f.zipPath || f.path}</div>
                                                <div className="font-mono text-[10px] text-gray-500 truncate">
                                                    {f.bucket}/{f.storagePath} ({f.sourceColumn || f.columnName || 'storage'})
                                                </div>
                                            </div>
                                            <div className="font-semibold text-gray-600 whitespace-nowrap">
                                                {formatBytes(f.sizeBytes ?? f.size)}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div>
                                <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                                    Audit Reason
                                </label>
                                <input
                                    type="text"
                                    value={deletionReason}
                                    disabled={deletingProofs || Boolean(deletionResult)}
                                    onChange={(e) => setDeletionReason(e.target.value)}
                                    placeholder="e.g., Archived locally for offline compliance"
                                    className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                                />
                            </div>

                            {!deletionResult && (
                                <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-50/50 border border-rose-200 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={confirmDeleteChecked}
                                        disabled={deletingProofs}
                                        onChange={(e) => setConfirmDeleteChecked(e.target.checked)}
                                        className="mt-0.5 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                                    />
                                    <span className="font-bold text-rose-950">
                                        I confirm I have downloaded, opened, and verified{' '}
                                        <span className="underline">{deleteTarget.archive_filename}</span>, and I authorize removing the original uploaded proof files listed above.
                                    </span>
                                </label>
                            )}

                            {deletionResult && (
                                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
                                    <div className="font-extrabold text-emerald-950">
                                        Deletion Status: {deletionResult.deletionStatus}
                                    </div>
                                    <div className="text-emerald-800">
                                        Quarantined &amp; cleared {deletionResult.deletedCount} proof file(s). Failed: {deletionResult.failedCount}.
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 bg-gray-50">
                            <button
                                type="button"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deletingProofs}
                                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700"
                            >
                                {deletionResult ? 'Close' : 'Cancel'}
                            </button>
                            {!deletionResult && (
                                <button
                                    type="button"
                                    onClick={handleConfirmDeleteOriginals}
                                    disabled={!confirmDeleteChecked || deletingProofs || proofFilesForDeletion.length === 0}
                                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold disabled:opacity-50"
                                >
                                    {deletingProofs ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                                    <span>{deletingProofs ? 'Moving to Quarantine...' : 'Confirm & Delete Original Proofs'}</span>
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ===================================================================== */}
            {/* PERMANENT PURGE QUARANTINE DIALOG                                     */}
            {/* ===================================================================== */}
            {purgeTarget && (
                <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-2xl border border-red-200 w-full max-w-lg overflow-hidden">
                        <div className="flex items-center justify-between px-6 py-5 border-b border-red-100 bg-red-50">
                            <div className="flex items-center gap-2.5">
                                <ShieldAlert className="w-5 h-5 text-red-700" />
                                <h3 className="text-base font-extrabold text-red-950">
                                    Permanently Purge Quarantined Proofs
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPurgeTarget(null)}
                                disabled={purgingProofs}
                                className="p-1.5 rounded-xl text-red-400 hover:text-red-700"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-6 space-y-4 text-xs">
                            <p className="text-red-900 font-semibold">
                                This permanently removes the quarantined proof copies for{' '}
                                <span className="font-mono">{purgeTarget.archive_filename}</span>. Only the ZIP export archive and immutable audit logs remain. This cannot be undone.
                            </p>
                            <div>
                                <label className="block text-[11px] font-bold uppercase text-gray-500 mb-1">
                                    Type <span className="font-mono text-red-700">DELETE PERMANENTLY</span> to confirm
                                </label>
                                <input
                                    type="text"
                                    value={permanentConfirmInput}
                                    onChange={(e) => setPermanentConfirmInput(e.target.value)}
                                    placeholder="DELETE PERMANENTLY"
                                    className="w-full px-3.5 py-2 rounded-xl border border-red-200 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-bold uppercase text-gray-500 mb-1">
                                    Reason
                                </label>
                                <input
                                    type="text"
                                    value={purgeReason}
                                    onChange={(e) => setPurgeReason(e.target.value)}
                                    className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs"
                                />
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 bg-gray-50">
                            <button
                                type="button"
                                onClick={() => setPurgeTarget(null)}
                                disabled={purgingProofs}
                                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmPermanentPurge}
                                disabled={permanentConfirmInput !== 'DELETE PERMANENTLY' || purgingProofs}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-50"
                            >
                                {purgingProofs ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                                <span>Purge Permanently</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
