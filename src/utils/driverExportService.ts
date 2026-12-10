import { supabase } from '../supabaseClient';

export type ExportStatus =
    | 'GENERATING'
    | 'READY'
    | 'DOWNLOAD_PENDING'
    | 'DOWNLOADED'
    | 'DELETION_PENDING'
    | 'PARTIALLY_DELETED'
    | 'DELETED'
    | 'FAILED';

export type DeletionStatus =
    | 'NONE'
    | 'DELETION_PENDING'
    | 'QUARANTINED'
    | 'PARTIALLY_DELETED'
    | 'DELETED'
    | 'FAILED';

export interface ExportPreviewProof {
    columnName: string;
    bucket: string;
    storagePath: string;
    baseFilename: string;
    sizeBytes: number;
}

export interface ExportPreviewResult {
    success: boolean;
    proofCount: number;
    totalSizeBytes: number;
    archiveFilename: string;
    proofs: ExportPreviewProof[];
}

export interface ExportFileManifestEntry {
    zipPath: string;
    sourceColumn?: string;
    bucket?: string;
    storagePath?: string;
    sizeBytes: number;
    checksumSha256?: string;
    quarantinePath?: string;
}

export interface DeletionManifestResult {
    deleted?: Array<{
        columnName: string;
        bucket: string;
        storagePath: string;
        quarantinePath?: string;
        sizeBytes?: number;
    }>;
    failed?: Array<{
        columnName: string;
        bucket: string;
        storagePath: string;
        error: string;
    }>;
    clearedColumns?: string[];
    purgedQuarantinePaths?: string[];
}

export interface DriverExportRecord {
    id: string;
    driver_id: string;
    admin_id?: string | null;
    admin_email?: string | null;
    idempotency_key?: string | null;
    archive_storage_path?: string | null;
    archive_filename: string;
    file_count: number;
    archive_size: number;
    archive_checksum?: string | null;
    export_status: ExportStatus;
    integrity_verified: boolean;
    manifest_summary?: {
        files?: ExportFileManifestEntry[];
        includedSections?: Record<string, boolean>;
        missingDocuments?: string[];
        warnings?: string[];
    } | null;
    downloaded_at?: string | null;
    download_count: number;
    deletion_status: DeletionStatus;
    deletion_manifest?: DeletionManifestResult | null;
    quarantine_expires_at?: string | null;
    deleted_at?: string | null;
    deletion_reason?: string | null;
    error_message?: string | null;
    expires_at?: string | null;
    created_at: string;
    updated_at: string;
    drivers?: {
        id: string;
        full_name?: string | null;
        phone?: string | null;
        vehicle_number?: string | null;
        status?: string | null;
    } | null;
}

export interface DriverExportAuditLog {
    id: string;
    export_id?: string | null;
    driver_id: string;
    actor_id?: string | null;
    actor_email?: string | null;
    action: string;
    reason?: string | null;
    metadata?: Record<string, any> | null;
    created_at: string;
}

export interface CreateExportParams {
    driverId: string;
    idempotencyKey?: string;
    includeCompleteDetails?: boolean;
    includeProofs?: boolean;
    includeVerification?: boolean;
    includeActivity?: boolean;
}

export interface DeleteProofsParams {
    driverId: string;
    exportId: string;
    explicitConfirm: true;
    reason?: string;
}

export interface PurgeQuarantineParams {
    driverId: string;
    exportId: string;
    permanentConfirm: 'DELETE PERMANENTLY';
    reason?: string;
}

export async function extractEdgeError(error: any, data: any, fallback: string): Promise<string> {
    if (data?.message) return String(data.message);
    if (data?.msg) return String(data.msg);
    if (data?.error && typeof data.error === 'string') return String(data.error);
    try {
        if (error?.context && typeof error.context.json === 'function') {
            const parsed = await error.context.json();
            if (parsed?.message) return String(parsed.message);
            if (parsed?.msg) return String(parsed.msg);
            if (parsed?.error) return String(parsed.error);
        }
    } catch {
        // Ignore non-JSON bodies
    }
    return error?.message || fallback;
}

export function formatBytes(bytes: number | null | undefined): string {
    const val = Number(bytes || 0);
    if (!Number.isFinite(val) || val <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let current = val;
    while (current >= 1024 && idx < units.length - 1) {
        current /= 1024;
        idx += 1;
    }
    return `${idx === 0 ? Math.round(current) : current.toFixed(current >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function generateExportIdempotencyKey(driverId: string): string {
    const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `drv-exp-${driverId.slice(0, 8)}-${rand}`;
}

async function invokeExportEdge<T = any>(body: Record<string, any>, fallbackError: string): Promise<T> {
    const { data, error } = await supabase.functions.invoke('driver-data-export', { body });
    if (error || data?.success === false) {
        const msg = await extractEdgeError(error, data, fallbackError);
        throw new Error(msg);
    }
    return data as T;
}

export async function prepareDriverExportPreview(driverId: string): Promise<ExportPreviewResult> {
    return invokeExportEdge<ExportPreviewResult>(
        { action: 'prepare_preview', driverId },
        'Failed to inspect driver proofs for export'
    );
}

export async function createDriverDataExport(params: CreateExportParams): Promise<{
    success: boolean;
    deduplicated?: boolean;
    exportRecord: DriverExportRecord;
    downloadUrl: string;
}> {
    const idempotencyKey = params.idempotencyKey || generateExportIdempotencyKey(params.driverId);
    return invokeExportEdge(
        {
            action: 'create_export',
            driverId: params.driverId,
            idempotencyKey,
            includeCompleteDetails: params.includeCompleteDetails ?? true,
            includeProofs: params.includeProofs ?? true,
            includeVerification: params.includeVerification ?? true,
            includeActivity: params.includeActivity ?? true,
        },
        'Failed to generate driver data ZIP archive'
    );
}

export async function getExportDownloadUrl(driverId: string, exportId: string): Promise<{
    success: boolean;
    downloadUrl: string;
    archiveFilename: string;
    expiresInSeconds: number;
}> {
    return invokeExportEdge(
        { action: 'get_download_url', driverId, exportId },
        'Failed to create download link for driver archive'
    );
}

export async function confirmExportDownload(driverId: string, exportId: string): Promise<{
    success: boolean;
    exportRecord: DriverExportRecord;
}> {
    return invokeExportEdge(
        { action: 'confirm_download', driverId, exportId },
        'Failed to confirm archive download status'
    );
}

/**
 * Fetches the signed ZIP archive via Blob so interrupted downloads fail cleanly
 * BEFORE marking the export as DOWNLOADED in Supabase.
 */
export async function downloadExportArchiveWithConfirmation(params: {
    driverId: string;
    exportId: string;
    signedUrl?: string | null;
    archiveFilename?: string;
}): Promise<{ exportRecord: DriverExportRecord; bytesDownloaded: number; archiveFilename: string }> {
    let url = params.signedUrl || '';
    let filename = params.archiveFilename || `XPOOL_Driver_Export_${params.driverId.slice(0, 8)}.zip`;

    if (!url) {
        const res = await getExportDownloadUrl(params.driverId, params.exportId);
        url = res.downloadUrl;
        if (res.archiveFilename) filename = res.archiveFilename;
    }

    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Archive download failed (HTTP ${response.status}). Please retry.`);
    }

    const blob = await response.blob();
    if (!blob || blob.size < 22) {
        throw new Error('Downloaded archive is empty or incomplete. Original proofs remain protected.');
    }

    const objectUrl = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = filename;
        anchor.rel = 'noopener noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
    } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }

    const confirmed = await confirmExportDownload(params.driverId, params.exportId);
    return {
        exportRecord: confirmed.exportRecord,
        bytesDownloaded: blob.size,
        archiveFilename: filename,
    };
}

export async function deleteOriginalDriverProofs(params: DeleteProofsParams): Promise<{
    success: boolean;
    idempotent?: boolean;
    deletionStatus: DeletionStatus;
    deletedCount: number;
    failedCount: number;
    deletionManifest: DeletionManifestResult;
    exportRecord: DriverExportRecord;
}> {
    return invokeExportEdge(
        {
            action: 'delete_original_proofs',
            driverId: params.driverId,
            exportId: params.exportId,
            explicitConfirm: params.explicitConfirm,
            reason: params.reason || 'Archived & verified via XPOOL Admin Export',
        },
        'Failed to delete original proofs'
    );
}

export async function purgeQuarantinedDriverProofs(params: PurgeQuarantineParams): Promise<{
    success: boolean;
    deletionStatus: DeletionStatus;
    purgedCount: number;
    exportRecord: DriverExportRecord;
}> {
    return invokeExportEdge(
        {
            action: 'purge_quarantined_proofs',
            driverId: params.driverId,
            exportId: params.exportId,
            permanentConfirm: params.permanentConfirm,
            reason: params.reason || 'Permanent deletion confirmed by admin',
        },
        'Failed to permanently purge quarantined proofs'
    );
}

export async function fetchDriverExportHistory(driverId?: string): Promise<DriverExportRecord[]> {
    if (driverId) {
        const { data, error } = await supabase
            .from('driver_data_exports')
            .select('*')
            .eq('driver_id', driverId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return (data || []) as DriverExportRecord[];
    }

    const { data, error } = await supabase
        .from('driver_data_exports')
        .select(`
            *,
            drivers:driver_id (
                id,
                full_name,
                phone,
                vehicle_number,
                status
            )
        `)
        .order('created_at', { ascending: false })
        .limit(100);

    if (error) {
        // Fallback if relationship cache is stale
        const { data: fallbackData, error: fallbackError } = await supabase
            .from('driver_data_exports')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);
        if (fallbackError) throw fallbackError;
        return (fallbackData || []) as DriverExportRecord[];
    }
    return (data || []) as DriverExportRecord[];
}

export async function fetchDriverExportAuditLogs(driverId?: string, exportId?: string): Promise<DriverExportAuditLog[]> {
    let query = supabase
        .from('driver_export_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

    if (driverId) query = query.eq('driver_id', driverId);
    if (exportId) query = query.eq('export_id', exportId);

    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as DriverExportAuditLog[];
}
