import React, { useState } from 'react';
import {
    ShieldCheck, ShieldAlert, AlertTriangle, CheckCircle2, XCircle,
    Loader2, RefreshCw, Download, History, UploadCloud, Eye, Lock,
    Sparkles, Building2, FileWarning, ClipboardList, Check, Info, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
    invokeOfficialProviderVerification,
    markVerificationManualReview,
    requestDriverDocumentReupload,
    recordVerificationReportExport,
} from '../../utils/driverVerificationService';
import { downloadDriverVerificationPdf } from '../../utils/verificationReportPdf';

const CLASSIFICATION_STYLES = {
    VERIFIED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    'HIGH CONFIDENCE': 'bg-blue-100 text-blue-800 border-blue-300',
    'MANUAL REVIEW': 'bg-amber-100 text-amber-800 border-amber-300',
    SUSPICIOUS: 'bg-red-100 text-red-800 border-red-300',
    REJECTED: 'bg-red-100 text-red-700 border-red-200',
    PENDING: 'bg-gray-100 text-gray-700 border-gray-200',
};

const PIPELINE_STAGES = [
    { key: 'layer1', label: 'Layer 1: AI Document Intelligence (OpenRouter OCR & Tamper Scan)' },
    { key: 'layer2', label: 'Layer 2: Cross-Document & Duplicate Hash Verification' },
    { key: 'layer3', label: 'Layer 3: Authorized Government Source Check' },
    { key: 'layer4', label: 'Layer 4: Trust Score & Risk Intelligence Report' },
];

const OFFICIAL_PROVIDERS = [
    { key: 'digilocker', label: 'DigiLocker', desc: 'Issuer-verified Aadhaar/DL retrieval' },
    { key: 'parivahan_vahan', label: 'Parivahan VAHAN', desc: 'Vehicle RC & fitness verification' },
    { key: 'sarathi', label: 'Sarathi', desc: 'Driving licence registry validation' },
    { key: 'uidai', label: 'UIDAI', desc: 'Consent-based Aadhaar verification' },
];

const REUPLOAD_DOC_OPTIONS = [
    'Driving Licence (Front)',
    'Driving Licence (Back)',
    'Government ID / Aadhaar / PAN',
    'Vehicle RC (Front & Back)',
    'Vehicle Insurance',
];

const ScoreBar = ({ label, value, max, colorClass = 'bg-amber-500', note }) => {
    const pct = Math.min(100, Math.round(((value || 0) / max) * 100));
    return (
        <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-gray-700">{label}</span>
                <div className="flex items-center gap-2">
                    {note && <span className="text-[10px] font-medium text-gray-400">{note}</span>}
                    <span className="font-extrabold text-gray-900 tabular-nums">{value ?? 0}/{max}</span>
                </div>
            </div>
            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className={`h-full rounded-full transition-all duration-500 ${colorClass}`} style={{ width: `${pct}%` }} />
            </div>
        </div>
    );
};

const DriverVerificationDashboard = ({
    driver,
    report,
    loadingReport,
    runningAutoCheck,
    activeStageIndex,
    autoCheckError,
    onRunAutoCheck,
    onRefreshReport,
    onOpenDocument,
    onRequestApprove,
    onRequestReject,
    signedUrls,
    getStorageUrl,
}) => {
    const [consentConfirmed, setConsentConfirmed] = useState(false);
    const [providerBusy, setProviderBusy] = useState(null);
    const [actionBusy, setActionBusy] = useState(false);
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    const [showReuploadModal, setShowReuploadModal] = useState(false);
    const [showManualModal, setShowManualModal] = useState(false);
    const [selectedDocs, setSelectedDocs] = useState([]);
    const [notesInput, setNotesInput] = useState('');

    const session = report?.session;
    const score = report?.trustScore;
    const documents = report?.documents || [];
    const checks = report?.checks || [];
    const alerts = report?.alerts || [];
    const history = report?.history || [];
    const metrics = score?.metrics || {};

    const crossChecks = checks.filter((c) => c.layer === 'layer2_cross_check');
    const officialChecks = checks.filter((c) => c.layer === 'layer3_official_source');
    const classification = session?.classification || score?.classification || 'PENDING';
    const totalScore = score?.total_score ?? session?.trust_score ?? 0;

    const resolveDocPreviewUrl = (docKey) => {
        if (docKey === 'dl') return signedUrls['dl_front'] || getStorageUrl(driver.dl_front_url, 'dl_front');
        if (docKey === 'id') return signedUrls['id_front'] || getStorageUrl(driver.aadhaar_pan_front_url, 'aadhaar_front');
        if (docKey === 'rc') return signedUrls['rc_front'] || getStorageUrl(driver.rc_front_url, 'rc_front');
        if (docKey === 'insurance') return signedUrls['insurance'] || getStorageUrl(driver.insurance_url, 'insurance');
        return null;
    };

    const handleOfficialProviderCheck = async (providerKey) => {
        if (!consentConfirmed) {
            toast.error('Confirm driver consent before querying an authorized government provider.');
            return;
        }
        setProviderBusy(providerKey);
        try {
            const res = await invokeOfficialProviderVerification({
                driverId: driver.id,
                sessionId: session?.id,
                provider: providerKey,
                userConsentOfficial: true,
            });
            if (res?.status === 'not_connected' || !res?.connected) {
                toast(res?.message || 'Official Verification Not Connected', { icon: 'ℹ️', duration: 4500 });
            } else {
                toast.success(res?.message || 'Authorized provider verification initiated.');
            }
            await onRefreshReport?.();
        } catch (err) {
            toast.error(err?.message || 'Provider check failed.');
        } finally {
            setProviderBusy(null);
        }
    };

    const handleDownloadPdf = async () => {
        if (!session) return;
        downloadDriverVerificationPdf({
            driver,
            session,
            trustScore: score || {},
            documents,
            checks,
            alerts,
        });
        await recordVerificationReportExport({ driverId: driver.id, sessionId: session.id });
        await onRefreshReport?.();
        toast.success('Verification Trust Report (PDF) downloaded');
    };

    const submitManualReview = async () => {
        setActionBusy(true);
        try {
            await markVerificationManualReview({
                driverId: driver.id,
                sessionId: session?.id,
                notes: notesInput || 'Flagged for manual compliance review.',
            });
            toast.success('Marked for Manual Review');
            setShowManualModal(false);
            setNotesInput('');
            await onRefreshReport?.();
        } catch (err) {
            toast.error(err?.message || 'Failed updating status');
        } finally {
            setActionBusy(false);
        }
    };

    const submitReuploadRequest = async () => {
        setActionBusy(true);
        try {
            await requestDriverDocumentReupload({
                driverId: driver.id,
                sessionId: session?.id,
                requestedDocuments: selectedDocs,
                notes: notesInput,
            });
            toast.success('Re-upload notification sent to driver');
            setShowReuploadModal(false);
            setSelectedDocs([]);
            setNotesInput('');
            await onRefreshReport?.();
        } catch (err) {
            toast.error(err?.message || 'Failed requesting re-upload');
        } finally {
            setActionBusy(false);
        }
    };

    return (
        <div className="space-y-5 mt-6">
            {/* Pipeline Execution Progress State */}
            {runningAutoCheck && (
                <div className="bg-indigo-50/90 border border-indigo-200 rounded-2xl p-4 shadow-sm">
                    <div className="flex items-center gap-2.5 mb-3">
                        <Loader2 size={18} className="animate-spin text-indigo-600" />
                        <span className="text-sm font-extrabold text-indigo-950">
                            Running Multi-Layer Verification Pipeline…
                        </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {PIPELINE_STAGES.map((st, idx) => {
                            const done = idx < activeStageIndex;
                            const active = idx === activeStageIndex;
                            return (
                                <div
                                    key={st.key}
                                    className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border ${
                                        done
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                            : active
                                            ? 'bg-white border-indigo-300 text-indigo-800 shadow-xs'
                                            : 'bg-white/50 border-gray-200 text-gray-400'
                                    }`}
                                >
                                    {done ? (
                                        <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                                    ) : active ? (
                                        <Loader2 size={14} className="animate-spin text-indigo-600 shrink-0" />
                                    ) : (
                                        <span className="w-3.5 h-3.5 rounded-full border border-gray-300 shrink-0" />
                                    )}
                                    <span className="truncate">{st.label}</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Error State with Retry */}
            {autoCheckError && !runningAutoCheck && (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                        <XCircle size={18} className="text-red-600 shrink-0" />
                        <span>Verification pipeline error: {autoCheckError}</span>
                    </div>
                    <button
                        type="button"
                        onClick={onRunAutoCheck}
                        className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                        <RefreshCw size={13} /> Retry Verification
                    </button>
                </div>
            )}

            {/* Loading / Empty State */}
            {loadingReport && !session ? (
                <div className="bg-white/70 border border-gray-200 rounded-2xl p-6 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                    <Loader2 size={16} className="animate-spin text-amber-500" />
                    Loading Trust Intelligence history…
                </div>
            ) : !session && !runningAutoCheck ? (
                <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <div className="p-2.5 rounded-xl bg-amber-100 text-amber-700 shrink-0">
                            <ShieldCheck size={22} />
                        </div>
                        <div>
                            <h4 className="text-sm font-extrabold text-gray-900">Trust Intelligence Report Not Yet Generated</h4>
                            <p className="text-xs text-gray-600 mt-0.5">
                                Click <strong>Auto Check</strong> to execute AI document forensics, cross-document matching, duplicate hash detection, and risk scoring.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onRunAutoCheck}
                        className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-black text-amber-400 text-xs font-extrabold shrink-0"
                    >
                        Run Verification Now
                    </button>
                </div>
            ) : session ? (
                <>
                    {/* 1. Overall Verification Card + Score Breakdown */}
                    <div className="bg-white/90 rounded-2xl border border-amber-200/70 p-5 shadow-sm space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div className="w-20 h-20 rounded-2xl bg-gray-900 text-white flex flex-col items-center justify-center shadow-md border-2 border-amber-400">
                                    <span className="text-2xl font-black text-amber-400 leading-none">{totalScore}</span>
                                    <span className="text-[10px] font-bold text-gray-300 mt-0.5">/ 100</span>
                                </div>
                                <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h4 className="text-base font-black text-gray-900">Driver Trust Intelligence</h4>
                                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${CLASSIFICATION_STYLES[classification] || CLASSIFICATION_STYLES.PENDING}`}>
                                            {classification}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Ref: <span className="font-mono font-bold text-gray-700">{session.reference_code}</span> • Verified:{' '}
                                        {new Date(session.completed_at || session.created_at).toLocaleString()}
                                    </p>
                                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 mt-2 inline-flex items-center gap-1.5 font-semibold">
                                        <Info size={13} className="shrink-0" />
                                        Internal verification confidence score — NOT a government-issued certificate. Official points require live provider verification.
                                    </p>
                                </div>
                            </div>

                            {/* Admin Actions Bar */}
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={onRunAutoCheck}
                                    disabled={runningAutoCheck}
                                    className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold flex items-center gap-1.5"
                                >
                                    <RefreshCw size={13} className={runningAutoCheck ? 'animate-spin' : ''} /> Run Again
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowReuploadModal(true)}
                                    className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1.5"
                                >
                                    <UploadCloud size={13} /> Request Re-upload
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowManualModal(true)}
                                    className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold flex items-center gap-1.5"
                                >
                                    <ClipboardList size={13} /> Manual Review
                                </button>
                                <button
                                    type="button"
                                    onClick={handleDownloadPdf}
                                    className="px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5"
                                >
                                    <Download size={13} /> PDF Report
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowHistoryModal(true)}
                                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1.5"
                                >
                                    <History size={13} /> History ({history.length})
                                </button>
                            </div>
                        </div>

                        {/* Breakdown Progress Bars + Sub-metrics */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3 border-t border-gray-100">
                            <div className="lg:col-span-7 space-y-3">
                                <ScoreBar
                                    label="Government / Authorized Source Verification"
                                    value={score?.official_source_score ?? 0}
                                    max={35}
                                    colorClass={score?.official_source_score > 0 ? 'bg-emerald-500' : 'bg-gray-300'}
                                    note={score?.official_source_score > 0 ? 'Verified' : 'Official Not Connected (0 pts)'}
                                />
                                <ScoreBar label="Cross-Document Consistency" value={score?.cross_consistency_score ?? 0} max={25} colorClass="bg-blue-500" />
                                <ScoreBar label="AI Document Integrity Analysis" value={score?.document_integrity_score ?? 0} max={20} colorClass="bg-indigo-500" note="AI-Assisted" />
                                <ScoreBar label="Validity & Expiry Checks" value={score?.validity_expiry_score ?? 0} max={10} colorClass="bg-amber-500" />
                                <ScoreBar label="Image Quality & OCR Confidence" value={score?.ocr_quality_score ?? 0} max={10} colorClass="bg-teal-500" />
                            </div>

                            <div className="lg:col-span-5 grid grid-cols-2 gap-2.5 content-start">
                                <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase">Authenticity Conf.</span>
                                    <div className="text-lg font-black text-gray-900 mt-0.5">{metrics.authenticity_confidence ?? 0}%</div>
                                </div>
                                <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase">Identity Match</span>
                                    <div className="text-lg font-black text-gray-900 mt-0.5">{metrics.identity_consistency_score ?? 0}%</div>
                                </div>
                                <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase">Vehicle Ownership</span>
                                    <div className="text-xs font-extrabold text-gray-800 mt-1 uppercase">{String(metrics.vehicle_ownership_match || 'not_checked')}</div>
                                </div>
                                <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase">Expiry Risk / DL</span>
                                    <div className="text-xs font-extrabold text-gray-800 mt-1 uppercase">
                                        {metrics.expiry_risk || 'LOW'} • {String(metrics.licence_validity_status || 'unknown')}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Quick Explicit Approve / Reject Decision Strip (Confirmation Required) */}
                        <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                            <span className="text-[11px] font-semibold text-gray-500">
                                Final driver decision requires explicit admin confirmation (AI never auto-rejects).
                            </span>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={onRequestReject}
                                    className="px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-extrabold flex items-center gap-1.5"
                                >
                                    <X size={14} /> Reject Driver
                                </button>
                                <button
                                    type="button"
                                    onClick={onRequestApprove}
                                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
                                >
                                    <Check size={14} /> Approve Driver
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* 2. Risk & Alert Center */}
                    <div className="bg-white/90 rounded-2xl border border-gray-200/80 p-5 shadow-sm">
                        <h4 className="text-sm font-black text-gray-900 flex items-center gap-2 mb-3">
                            <ShieldAlert size={18} className="text-amber-600" />
                            Risk & Alert Center ({alerts.length})
                        </h4>
                        {alerts.length === 0 ? (
                            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-semibold">
                                No verification alerts or inconsistencies flagged.
                            </p>
                        ) : (
                            <div className="space-y-2.5">
                                {alerts.map((alert, idx) => (
                                    <div
                                        key={alert.id || `${alert.alert_code}-${idx}`}
                                        className={`rounded-xl p-3 border text-xs ${
                                            alert.severity === 'critical'
                                                ? 'bg-red-50 border-red-200 text-red-950'
                                                : alert.severity === 'high'
                                                ? 'bg-orange-50 border-orange-200 text-orange-950'
                                                : alert.severity === 'medium'
                                                ? 'bg-amber-50 border-amber-200 text-amber-950'
                                                : 'bg-slate-50 border-slate-200 text-slate-800'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="font-extrabold flex items-center gap-1.5">
                                                <FileWarning size={14} />
                                                {alert.title}
                                            </span>
                                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-white/80 border border-current/20">
                                                {alert.severity}
                                            </span>
                                        </div>
                                        <p className="font-medium leading-relaxed">{alert.reason}</p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* 3. Document Authenticity Cards (AI vs Official Status) */}
                    <div className="bg-white/90 rounded-2xl border border-gray-200/80 p-5 shadow-sm">
                        <h4 className="text-sm font-black text-gray-900 flex items-center gap-2 mb-3">
                            <Sparkles size={17} className="text-indigo-600" />
                            Document Intelligence Cards (AI-Assisted Observations)
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {documents.map((doc) => {
                                const origUrl = resolveDocPreviewUrl(doc.document_key);
                                const fields = doc.extracted_fields || {};
                                return (
                                    <div key={doc.id || doc.document_key} className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex flex-col gap-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="text-xs font-extrabold text-gray-900">{doc.document_label}</div>
                                                <div className="text-[10px] font-semibold text-gray-500">
                                                    Detected: {doc.detected_doc_type || 'N/A'} {doc.model_name ? `• ${doc.model_name}` : ''}
                                                </div>
                                            </div>
                                            {origUrl && (
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenDocument?.({ open: true, url: origUrl, label: doc.document_label, isPdf: origUrl.toLowerCase().includes('.pdf') })}
                                                    className="px-2 py-1 rounded-lg bg-white border border-gray-200 hover:bg-gray-100 text-[10px] font-bold text-gray-700 flex items-center gap-1 shrink-0"
                                                >
                                                    <Eye size={11} /> View Original
                                                </button>
                                            )}
                                        </div>

                                        <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                                            <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                OCR: {Math.round(Number(doc.ocr_confidence || 0))}%
                                            </span>
                                            <span className={`px-2 py-0.5 rounded border ${
                                                doc.integrity_status === 'clean'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : doc.integrity_status === 'suspicious'
                                                    ? 'bg-red-50 text-red-700 border-red-200'
                                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                            }`}>
                                                AI Integrity: {doc.integrity_status}
                                            </span>
                                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                                Official: {doc.official_status === 'verified' ? 'Verified' : 'Not Connected'}
                                            </span>
                                            <span className={`px-2 py-0.5 rounded border ${
                                                doc.expiry_status === 'expired'
                                                    ? 'bg-red-50 text-red-700 border-red-200'
                                                    : doc.expiry_status === 'expiring_soon'
                                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                                    : 'bg-gray-100 text-gray-600 border-gray-200'
                                            }`}>
                                                Expiry: {doc.expiry_date || doc.expiry_status || 'not_detected'}
                                            </span>
                                        </div>

                                        {Object.values(fields).some(Boolean) && (
                                            <div className="text-[11px] bg-white rounded-lg p-2 border border-gray-100 text-gray-700 space-y-0.5">
                                                {fields.name && <div><strong>Name:</strong> {fields.name}</div>}
                                                {fields.document_number && <div><strong>Doc No:</strong> {fields.document_number}</div>}
                                                {fields.vehicle_number && <div><strong>Vehicle:</strong> {fields.vehicle_number}</div>}
                                                {fields.dob && <div><strong>DOB:</strong> {fields.dob}</div>}
                                                {fields.address && <div className="truncate"><strong>Address:</strong> {fields.address}</div>}
                                            </div>
                                        )}

                                        {(doc.authenticity_indicators || []).length > 0 && (
                                            <p className="text-[10px] font-semibold text-red-700 bg-red-50 px-2 py-1 rounded border border-red-100">
                                                Flags: {doc.authenticity_indicators.join('; ')}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* 4. Layer 2 Cross-Checks & Layer 3 Government / Authorized Verification */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="bg-white/90 rounded-2xl border border-gray-200/80 p-5 shadow-sm">
                            <h4 className="text-sm font-black text-gray-900 mb-3">Cross-Document Verification Matrix</h4>
                            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                                {crossChecks.map((chk, idx) => (
                                    <div key={chk.id || idx} className="p-2.5 rounded-xl border border-gray-100 bg-gray-50/70 text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-bold text-gray-800">{chk.check_name}</span>
                                            <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                                                chk.status === 'pass'
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : chk.status === 'mismatch'
                                                    ? 'bg-red-100 text-red-800'
                                                    : chk.status === 'warning'
                                                    ? 'bg-amber-100 text-amber-800'
                                                    : 'bg-gray-200 text-gray-600'
                                            }`}>
                                                {chk.status}
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-gray-600 mt-1">{chk.reason}</p>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="bg-white/90 rounded-2xl border border-gray-200/80 p-5 shadow-sm">
                            <h4 className="text-sm font-black text-gray-900 flex items-center gap-2 mb-2">
                                <Building2 size={17} className="text-blue-600" />
                                Government & Authorized Verification
                            </h4>
                            <label className="flex items-start gap-2 bg-blue-50/70 border border-blue-200 rounded-xl p-2.5 mb-3 cursor-pointer text-[11px] font-semibold text-blue-950">
                                <input
                                    type="checkbox"
                                    checked={consentConfirmed}
                                    onChange={(e) => setConsentConfirmed(e.target.checked)}
                                    className="mt-0.5 rounded border-blue-400 text-blue-600"
                                />
                                <span>
                                    Driver explicit consent recorded for querying authorized DigiLocker / Parivahan VAHAN / Sarathi / UIDAI verification channels.
                                </span>
                            </label>

                            <div className="space-y-2">
                                {OFFICIAL_PROVIDERS.map((p) => {
                                    const matchingCheck = officialChecks.find((c) => c.check_code === `OFFICIAL_${p.key.toUpperCase()}`);
                                    const st = matchingCheck?.status || 'not_connected';
                                    return (
                                        <div key={p.key} className="p-2.5 rounded-xl border border-gray-200 bg-gray-50 flex items-center justify-between gap-2 text-xs">
                                            <div>
                                                <div className="font-bold text-gray-900 flex items-center gap-1.5">
                                                    <Lock size={12} className="text-gray-400" />
                                                    {p.label}
                                                </div>
                                                <div className="text-[10px] text-gray-500">
                                                    {st === 'pass' ? 'Verified via authorized provider' : st === 'not_connected' ? 'Official Verification Not Connected' : p.desc}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                disabled={providerBusy === p.key}
                                                onClick={() => handleOfficialProviderCheck(p.key)}
                                                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-gray-200 text-[11px] font-bold text-blue-700 shrink-0 disabled:opacity-50"
                                            >
                                                {providerBusy === p.key ? 'Checking…' : 'Verify Provider'}
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </>
            ) : null}

            {/* Request Re-upload Modal */}
            {showReuploadModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-[110] flex items-center justify-center p-4" onClick={() => setShowReuploadModal(false)}>
                    <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-base font-extrabold text-gray-900 mb-2">Request Document Re-upload</h3>
                        <p className="text-xs text-gray-500 mb-3">Select documents needing clearer upload and notify {driver.full_name}:</p>
                        <div className="space-y-1.5 mb-3">
                            {REUPLOAD_DOC_OPTIONS.map((docLabel) => (
                                <label key={docLabel} className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={selectedDocs.includes(docLabel)}
                                        onChange={(e) =>
                                            setSelectedDocs((prev) =>
                                                e.target.checked ? [...prev, docLabel] : prev.filter((x) => x !== docLabel)
                                            )
                                        }
                                    />
                                    <span>{docLabel}</span>
                                </label>
                            ))}
                        </div>
                        <textarea
                            rows={2}
                            value={notesInput}
                            onChange={(e) => setNotesInput(e.target.value)}
                            placeholder="Reason shown to driver (optional)…"
                            className="w-full text-xs border border-gray-200 rounded-xl p-2.5 mb-4 outline-none focus:ring-2 focus:ring-amber-400"
                        />
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setShowReuploadModal(false)} className="flex-1 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700">Cancel</button>
                            <button type="button" disabled={actionBusy} onClick={submitReuploadRequest} className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold">
                                {actionBusy ? 'Sending…' : 'Send Request'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Manual Review Modal */}
            {showManualModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-[110] flex items-center justify-center p-4" onClick={() => setShowManualModal(false)}>
                    <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-base font-extrabold text-gray-900 mb-2">Mark for Manual Compliance Review</h3>
                        <textarea
                            rows={3}
                            value={notesInput}
                            onChange={(e) => setNotesInput(e.target.value)}
                            placeholder="Enter reviewer notes for audit log…"
                            className="w-full text-xs border border-gray-200 rounded-xl p-2.5 mb-4 outline-none focus:ring-2 focus:ring-amber-400"
                        />
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setShowManualModal(false)} className="flex-1 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700">Cancel</button>
                            <button type="button" disabled={actionBusy} onClick={submitManualReview} className="flex-1 py-2 rounded-xl bg-gray-900 text-white text-xs font-bold">
                                {actionBusy ? 'Saving…' : 'Confirm'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Immutable Audit History Modal */}
            {showHistoryModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-[110] flex items-center justify-center p-4" onClick={() => setShowHistoryModal(false)}>
                    <div className="bg-white rounded-2xl max-w-xl w-full p-5 shadow-2xl max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between mb-3">
                            <h3 className="text-base font-extrabold text-gray-900">Immutable Verification Audit History</h3>
                            <button type="button" onClick={() => setShowHistoryModal(false)} className="p-1.5 rounded-full hover:bg-gray-100">
                                <X size={18} />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-2 text-xs">
                            {history.length === 0 ? (
                                <p className="text-gray-400 text-center py-6">No verification audit entries yet.</p>
                            ) : (
                                history.map((h) => (
                                    <div key={h.id} className="p-3 rounded-xl border border-gray-100 bg-gray-50">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-extrabold text-gray-900">{h.action}</span>
                                            <span className="text-[10px] text-gray-400">{new Date(h.created_at).toLocaleString()}</span>
                                        </div>
                                        {h.new_classification && (
                                            <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                                                {h.new_classification}
                                            </span>
                                        )}
                                        {h.decision_reason && <p className="text-gray-600 mt-1">{h.decision_reason}</p>}
                                        {h.actor_email && <p className="text-[10px] text-gray-400 mt-1">Actor: {h.actor_email}</p>}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DriverVerificationDashboard;
