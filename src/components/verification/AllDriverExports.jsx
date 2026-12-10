import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    CheckCircle2,
    Download,
    ExternalLink,
    FolderArchive,
    Loader2,
    RefreshCw,
    Search,
    ShieldCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import PageLayout from '../shared/PageLayout';
import {
    downloadExportArchiveWithConfirmation,
    fetchDriverExportHistory,
    formatBytes,
} from '../../utils/driverExportService';
import {
    DELETION_STATUS_STYLES,
    EXPORT_STATUS_STYLES,
    StatusPill,
} from './DriverDataExportPanel';

export default function AllDriverExports() {
    const navigate = useNavigate();
    const [exportsList, setExportsList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL');
    const [downloadingId, setDownloadingId] = useState(null);

    const loadExports = useCallback(async () => {
        setLoading(true);
        try {
            const rows = await fetchDriverExportHistory();
            setExportsList(rows);
        } catch (err) {
            console.error('[AllDriverExports] Failed to load global export history:', err);
            toast.error('Failed to load driver export history');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadExports();
    }, [loadExports]);

    const filteredExports = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return exportsList.filter((exp) => {
            if (statusFilter !== 'ALL' && exp.export_status !== statusFilter) return false;
            if (!q) return true;
            const hay = [
                exp.archive_filename,
                exp.admin_email,
                exp.driver_id,
                exp.drivers?.full_name,
                exp.drivers?.phone,
                exp.drivers?.vehicle_number,
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        });
    }, [exportsList, searchQuery, statusFilter]);

    const handleDownload = async (exp) => {
        setDownloadingId(exp.id);
        try {
            const result = await downloadExportArchiveWithConfirmation({
                driverId: exp.driver_id,
                exportId: exp.id,
                archiveFilename: exp.archive_filename,
            });
            toast.success(`Downloaded ${result.archiveFilename}`);
            await loadExports();
        } catch (err) {
            toast.error(err.message || 'Archive download failed');
        } finally {
            setDownloadingId(null);
        }
    };

    return (
        <PageLayout color="amber">
            <div className="space-y-6">
                {/* Header */}
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-6 rounded-3xl border border-gray-100 shadow-sm">
                    <div className="flex items-start gap-3.5">
                        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                            <FolderArchive className="w-6 h-6 text-amber-600" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-black text-gray-900">Driver Export History</h1>
                            <p className="text-sm text-gray-500 mt-0.5">
                                Centralized audit ledger of all generated driver ZIP archives, verification checksums, and proof deletion states.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={loadExports}
                        disabled={loading}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-900 text-white text-xs font-bold hover:bg-gray-800 shadow-sm"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                        <span>Refresh Ledger</span>
                    </button>
                </div>

                {/* Filters */}
                <div className="flex flex-col sm:flex-row gap-3 bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
                    <div className="relative flex-1">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by driver name, phone, vehicle number, or archive filename..."
                            className="w-full pl-10 pr-4 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400"
                        />
                    </div>

                    <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                    >
                        <option value="ALL">All Statuses</option>
                        {Object.keys(EXPORT_STATUS_STYLES).map((status) => (
                            <option key={status} value={status}>
                                {EXPORT_STATUS_STYLES[status].label}
                            </option>
                        ))}
                    </select>
                </div>

                {/* Table */}
                <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                    {loading ? (
                        <div className="py-16 flex items-center justify-center gap-2 text-sm text-gray-500 font-semibold">
                            <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                            <span>Loading driver export ledger...</span>
                        </div>
                    ) : filteredExports.length === 0 ? (
                        <div className="py-16 text-center text-gray-500 text-sm">
                            No matching driver exports found.
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-gray-50/90 border-b border-gray-100 text-[11px] uppercase tracking-wider text-gray-500 font-bold">
                                        <th className="py-3.5 px-5">Driver</th>
                                        <th className="py-3.5 px-5">Archive</th>
                                        <th className="py-3.5 px-5">Exported By</th>
                                        <th className="py-3.5 px-5">Export Status</th>
                                        <th className="py-3.5 px-5">Proof Deletion</th>
                                        <th className="py-3.5 px-5 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 text-xs">
                                    {filteredExports.map((exp) => (
                                        <tr key={exp.id} className="hover:bg-gray-50/60 transition-colors">
                                            <td className="py-4 px-5 align-top">
                                                <div className="font-bold text-gray-900">
                                                    {exp.drivers?.full_name || `Driver #${exp.driver_id.slice(0, 8)}`}
                                                </div>
                                                <div className="text-[11px] text-gray-500">
                                                    {exp.drivers?.phone || exp.driver_id}
                                                    {exp.drivers?.vehicle_number ? ` • ${exp.drivers.vehicle_number}` : ''}
                                                </div>
                                            </td>

                                            <td className="py-4 px-5 align-top">
                                                <div className="font-bold text-gray-900 break-all max-w-[260px]">
                                                    {exp.archive_filename}
                                                </div>
                                                <div className="flex items-center gap-2 mt-1 text-[11px] text-gray-500">
                                                    <span>{exp.file_count} files • {formatBytes(exp.archive_size)}</span>
                                                    {exp.integrity_verified && (
                                                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                                                            <CheckCircle2 className="w-3 h-3" /> Verified
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            <td className="py-4 px-5 align-top">
                                                <div className="font-semibold text-gray-800">{exp.admin_email || 'Staff Admin'}</div>
                                                <div className="text-[11px] text-gray-500">
                                                    {new Date(exp.created_at).toLocaleString('en-IN')}
                                                </div>
                                            </td>

                                            <td className="py-4 px-5 align-top">
                                                <StatusPill status={exp.export_status} map={EXPORT_STATUS_STYLES} />
                                            </td>

                                            <td className="py-4 px-5 align-top">
                                                <StatusPill status={exp.deletion_status} map={DELETION_STATUS_STYLES} />
                                            </td>

                                            <td className="py-4 px-5 align-top text-right">
                                                <div className="inline-flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => navigate(`/driver/${exp.driver_id}`)}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 text-[11px] font-bold hover:bg-gray-50"
                                                    >
                                                        <ExternalLink className="w-3 h-3" />
                                                        <span>Inspect</span>
                                                    </button>
                                                    {exp.archive_storage_path && exp.export_status !== 'FAILED' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownload(exp)}
                                                            disabled={downloadingId === exp.id}
                                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-[11px] font-bold hover:bg-gray-800 disabled:opacity-50"
                                                        >
                                                            {downloadingId === exp.id ? (
                                                                <Loader2 className="w-3 h-3 animate-spin" />
                                                            ) : (
                                                                <Download className="w-3 h-3" />
                                                            )}
                                                            <span>Download</span>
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

                <div className="flex items-center gap-2 text-xs text-gray-500 px-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>
                        To delete original uploaded proof files safely, open the driver&apos;s detail page after downloading and verifying the ZIP archive.
                    </span>
                </div>
            </div>
        </PageLayout>
    );
}
