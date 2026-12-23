import React, { useState, useMemo } from 'react';
import {
    ShieldCheck, ShieldAlert, AlertTriangle, CheckCircle2, XCircle,
    Loader2, RefreshCw, Download, History, UploadCloud, Eye, Lock,
    Sparkles, Building2, FileWarning, ClipboardList, Check, Info, X,
    Layers, GitCompare, FileSearch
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
    { key: 'layer1', label: 'Layer 1: Document Intelligence (Manual Review / DPA-Approved OCR Only)' },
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

const PLACEHOLDER_TEXT = new Set(['null', 'none', 'n/a', 'na', 'undefined', 'unknown', 'not available', '-', '—']);

function cleanFieldValue(val) {
    if (val === null || val === undefined) return null;
    const trimmed = String(val).trim();
    if (!trimmed || PLACEHOLDER_TEXT.has(trimmed.toLowerCase())) return null;
    return trimmed;
}

const ScoreBar = ({ label, value, max, colorClass = 'bg-amber-500', note }) => {
    const pct = Math.min(100, Math.round(((value || 0) / max) * 100));
    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-gray-700">{label}</span>
                <div className="flex items-center gap-2">
                    {note && (
                        <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-md">
                            {note}
                        </span>
                    )}
                    <span className="font-black text-gray-900 tabular-nums">{value ?? 0} / {max}</span>
                </div>
            </div>
            <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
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
    const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'documents' | 'checks' | 'official'
    const [consentConfirmed, setConsentConfirmed] = useState(false);
    const [providerBusy, setProviderBusy] = useState(null);
    const [actionBusy, setActionBusy] = useState(false);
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
    const providerLogs = report?.providerLogs || [];
    const metrics = score?.metrics || {};

    const crossChecks = useMemo(() => checks.filter((c) => c.layer === 'layer2_cross_check'), [checks]);
    const officialChecks = useMemo(() => checks.filter((c) => c.layer === 'layer3_official_source'), [checks]);
    const checkSummary = useMemo(() => ({
        pass: crossChecks.filter((c) => c.status === 'pass').length,
        warning: crossChecks.filter((c) => c.status === 'warning').length,
        mismatch: crossChecks.filter((c) => c.status === 'mismatch').length,
    }), [crossChecks]);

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
        <section id="driver-trust-intelligence" className="glass-card rounded-[2rem] p-6 lg:p-8 border border-white space-y-6">
            {/* Live Pipeline Progress */}
            {runningAutoCheck && (
                <div className="bg-indigo-50/90 border border-indigo-200 rounded-2xl p-4 shadow-xs">
                    <div className="flex items-center gap-2.5 mb-3">
                        <Loader2 size={18} className="animate-spin text-indigo-600" />
                        <span className="text-sm font-extrabold text-indigo-950">
                            Running 4-Layer Verification Intelligence Pipeline…
                        </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {PIPELINE_STAGES.map((st, idx) => {
                            const done = idx < activeStageIndex;
                            const active = idx === activeStageIndex;
                            return (
                                <div
                                    key={st.key}
                                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold border ${
                                        done
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                            : active
                                            ? 'bg-white border-indigo-300 text-indigo-800 shadow-xs'
                                            : 'bg-white/60 border-gray-200 text-gray-400'
                                    }`}
                                >
                                    {done ? (
                                        <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                                    ) : active ? (
                                        <Loader2 size={15} className="animate-spin text-indigo-600 shrink-0" />
                                    ) : (
                                        <span className="w-3.5 h-3.5 rounded-full border border-gray-300 shrink-0" />
                                    )}
                                    <span className="leading-snug">{st.label}</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Pipeline Error State */}
            {autoCheckError && !runningAutoCheck && (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                        <XCircle size={18} className="text-red-600 shrink-0" />
                        <span>Verification pipeline error: {autoCheckError}</span>
                    </div>
                    <button
                        type="button"
                        onClick={onRunAutoCheck}
                        className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                        <RefreshCw size={13} /> Retry Verification
                    </button>
                </div>
            )}

            {/* Loading / Empty State */}
            {loadingReport && !session ? (
                <div className="bg-white/80 border border-gray-200 rounded-2xl p-8 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                    <Loader2 size={16} className="animate-spin text-amber-500" />
                    Loading Driver Trust Intelligence history…
                </div>
            ) : !session && !runningAutoCheck ? (
                <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="p-3 rounded-2xl bg-amber-100 text-amber-700 shrink-0">
                            <ShieldCheck size={24} />
                        </div>
                        <div>
                            <h3 className="text-base font-black text-gray-900">Trust Intelligence Report Not Yet Generated</h3>
                            <p className="text-xs text-gray-600 mt-1 max-w-2xl leading-relaxed">
                                Run <strong>Auto Check</strong> to execute AI document OCR & authenticity analysis, cross-document identity/vehicle validation, SHA-256 duplicate detection, and transparent 0–100 trust scoring.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onRunAutoCheck}
                        className="px-5 py-2.5 rounded-xl bg-gray-900 hover:bg-black text-amber-400 text-xs font-extrabold shrink-0 shadow-sm"
                    >
                        Run Verification Pipeline
                    </button>
                </div>
            ) : session ? (
                <>
                    {/* Executive Summary Header */}
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5 pb-5 border-b border-gray-200/80">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                            <div className="w-24 h-24 rounded-2xl bg-gray-900 text-white flex flex-col items-center justify-center shadow-lg border-2 border-amber-400 shrink-0">
                                <span className="text-3xl font-black text-amber-400 leading-none tabular-nums">{totalScore}</span>
                                <span className="text-[11px] font-bold text-gray-300 mt-1">/ 100</span>
                            </div>
                            <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2.5">
                                    <h3 className="text-xl font-black text-gray-900 tracking-tight">
                                        Driver Verification & Trust Intelligence
                                    </h3>
                                    <span className={`px-3 py-0.5 rounded-full text-xs font-extrabold border ${CLASSIFICATION_STYLES[classification] || CLASSIFICATION_STYLES.PENDING}`}>
                                        {classification}
                                    </span>
                                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                                        session?.summary?.risk_level === 'CRITICAL' ? 'bg-red-100 text-red-800 border-red-200' :
                                        session?.summary?.risk_level === 'HIGH' ? 'bg-orange-100 text-orange-800 border-orange-200' :
                                        session?.summary?.risk_level === 'MEDIUM' ? 'bg-amber-100 text-amber-800 border-amber-200' :
                                        'bg-emerald-100 text-emerald-800 border-emerald-200'
                                    }`}>
                                        RISK: {session?.summary?.risk_level || 'LOW'}
                                    </span>
                                </div>
                                <p className="text-xs text-gray-500">
                                    Ref: <span className="font-mono font-bold text-gray-700">{session.reference_code}</span>
                                    {' • '}Last Verified: <span className="font-semibold text-gray-700">{new Date(session.completed_at || session.created_at).toLocaleString()}</span>
                                </p>
                                <div className="inline-flex items-center gap-1.5 text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 font-semibold">
                                    <Info size={13} className="text-amber-600 shrink-0" />
                                    Internal confidence score — NOT a government certificate. Official 35/100 points require connected government sources.
                                </div>
                            </div>
                        </div>

                        {/* Toolbar Actions */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={onRunAutoCheck}
                                disabled={runningAutoCheck}
                                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                            >
                                <RefreshCw size={13} className={runningAutoCheck ? 'animate-spin' : ''} /> Run Again
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowReuploadModal(true)}
                                className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold flex items-center gap-1.5"
                            >
                                <UploadCloud size={13} /> Request Re-upload
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowManualModal(true)}
                                className="px-3.5 py-2 rounded-xl bg-white hover:bg-gray-50 border border-gray-200 text-gray-800 text-xs font-bold flex items-center gap-1.5"
                            >
                                <ClipboardList size={13} /> Manual Review
                            </button>
                            <button
                                type="button"
                                onClick={handleDownloadPdf}
                                className="px-3.5 py-2 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 shadow-xs"
                            >
                                <Download size={13} /> PDF Report
                            </button>
                        </div>
                    </div>

                    {/* Clean Workspace Tabs */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap gap-1.5 bg-gray-100/90 p-1.5 rounded-2xl border border-gray-200/70">
                            {[
                                { id: 'overview', label: 'Overview & Alerts', count: alerts.length, icon: Layers },
                                { id: 'documents', label: 'Document Intelligence', count: documents.length, icon: FileSearch },
                                { id: 'checks', label: 'Cross-Verification', count: crossChecks.length, icon: GitCompare },
                                { id: 'official', label: 'Gov Sources & Audit', count: history.length, icon: Building2 },
                            ].map((tab) => {
                                const TabIcon = tab.icon;
                                const isActive = activeTab === tab.id;
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setActiveTab(tab.id)}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-all ${
                                            isActive
                                                ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5'
                                                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
                                        }`}
                                    >
                                        <TabIcon size={14} className={isActive ? 'text-amber-600' : 'text-gray-400'} />
                                        <span>{tab.label}</span>
                                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                                            isActive ? 'bg-amber-100 text-amber-800' : 'bg-gray-200/80 text-gray-600'
                                        }`}>
                                            {tab.count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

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

                    {/* TAB 1: OVERVIEW & RISK ALERTS */}
                    {activeTab === 'overview' && (
                        <div className="space-y-6">
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                                {/* 5-Layer Score Breakdown */}
                                <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4 shadow-xs">
                                    <h4 className="text-sm font-black text-gray-900">Trust Score Breakdown (100-Point Model)</h4>
                                    <ScoreBar
                                        label="Government / Authorized Source Verification"
                                        value={score?.official_source_score ?? 0}
                                        max={35}
                                        colorClass={score?.official_source_score > 0 ? 'bg-emerald-500' : 'bg-gray-300'}
                                        note={score?.official_source_score > 0 ? 'Verified' : 'Official Not Connected'}
                                    />
                                    <ScoreBar label="Cross-Document Consistency" value={score?.cross_consistency_score ?? 0} max={25} colorClass="bg-blue-500" />
                                    <ScoreBar label="AI Document Integrity Analysis" value={score?.document_integrity_score ?? 0} max={20} colorClass="bg-indigo-500" note="AI-Assisted" />
                                    <ScoreBar label="Validity & Expiry Checks" value={score?.validity_expiry_score ?? 0} max={10} colorClass="bg-amber-500" />
                                    <ScoreBar label="Image Quality & OCR Confidence" value={score?.ocr_quality_score ?? 0} max={10} colorClass="bg-teal-500" />
                                </div>

                                {/* Spacious 2x2 Signal Grid */}
                                <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                    <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs">
                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Authenticity Conf.</span>
                                        <div className="text-2xl font-black text-gray-900 mt-1">{metrics.authenticity_confidence ?? 0}%</div>
                                        <span className="text-[11px] text-gray-500">AI structural integrity signal</span>
                                    </div>
                                    <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs">
                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Identity Consistency</span>
                                        <div className="text-2xl font-black text-gray-900 mt-1">{metrics.identity_consistency_score ?? 0}%</div>
                                        <span className="text-[11px] text-gray-500">
                                            {checkSummary.pass} pass • {checkSummary.warning} warn • {checkSummary.mismatch} fail
                                        </span>
                                    </div>
                                    <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs">
                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Vehicle Ownership</span>
                                        <div className="text-base font-black text-gray-900 mt-1 uppercase">
                                            {String(metrics.vehicle_ownership_match || 'not_checked')}
                                        </div>
                                        <span className="text-[11px] text-gray-500">RC owner vs applicant</span>
                                    </div>
                                    <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs">
                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Expiry Risk & DL</span>
                                        <div className="text-base font-black text-gray-900 mt-1 uppercase">
                                            {metrics.expiry_risk || 'LOW'} • {String(metrics.licence_validity_status || 'unknown')}
                                        </div>
                                        <span className="text-[11px] text-gray-500">DL, RC & policy expiry scan</span>
                                    </div>
                                </div>
                            </div>

                            {/* Risk & Alert Center */}
                            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs">
                                <h4 className="text-sm font-black text-gray-900 flex items-center gap-2 mb-3">
                                    <ShieldAlert size={18} className="text-amber-600" />
                                    Risk & Alert Center ({alerts.length})
                                </h4>
                                {alerts.length === 0 ? (
                                    <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 font-semibold">
                                        No risk alerts or document inconsistencies detected.
                                    </p>
                                ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {alerts.map((alert, idx) => (
                                            <div
                                                key={alert.id || `${alert.alert_code}-${idx}`}
                                                className={`rounded-xl p-3.5 border text-xs ${
                                                    alert.severity === 'critical'
                                                        ? 'bg-red-50 border-red-200 text-red-950'
                                                        : alert.severity === 'high'
                                                        ? 'bg-orange-50 border-orange-200 text-orange-950'
                                                        : alert.severity === 'medium'
                                                        ? 'bg-amber-50 border-amber-200 text-amber-950'
                                                        : 'bg-slate-50 border-slate-200 text-slate-800'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                                    <span className="font-extrabold flex items-center gap-1.5">
                                                        <FileWarning size={14} className="shrink-0" />
                                                        {alert.title}
                                                    </span>
                                                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-white/80 border border-current/20 shrink-0">
                                                        {alert.severity}
                                                    </span>
                                                </div>
                                                <p className="font-medium leading-relaxed">{alert.reason}</p>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* TAB 2: DOCUMENT INTELLIGENCE CARDS */}
                    {activeTab === 'documents' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {documents.map((doc) => {
                                const origUrl = resolveDocPreviewUrl(doc.document_key);
                                const rawFields = doc.extracted_fields || {};
                                const cleanName = cleanFieldValue(rawFields.name);
                                const cleanDocNo = cleanFieldValue(rawFields.document_number);
                                const cleanVeh = cleanFieldValue(rawFields.vehicle_number);
                                const cleanOwner = cleanFieldValue(rawFields.owner_name);
                                const cleanDob = cleanFieldValue(rawFields.dob);
                                const cleanAddr = cleanFieldValue(rawFields.address);
                                const cleanAuth = cleanFieldValue(rawFields.issuing_authority);
                                const cleanExpiry = cleanFieldValue(doc.expiry_date || rawFields.expiry_date);
                                const cleanModel = cleanFieldValue(doc.model_name);

                                return (
                                    <div key={doc.id || doc.document_key} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-xs flex flex-col gap-3">
                                        <div className="flex items-start justify-between gap-3">
                                            <div>
                                                <div className="text-sm font-black text-gray-900">{doc.document_label}</div>
                                                <div className="text-[11px] font-semibold text-gray-500 mt-0.5">
                                                    Detected: <span className="text-gray-800 font-bold">{cleanFieldValue(doc.detected_doc_type) || 'Not Uploaded / N/A'}</span>
                                                    {cleanModel && <span className="text-gray-400"> • {cleanModel}</span>}
                                                </div>
                                            </div>
                                            {origUrl && (
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenDocument?.({ open: true, url: origUrl, label: doc.document_label, isPdf: origUrl.toLowerCase().includes('.pdf') })}
                                                    className="px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-black text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0"
                                                >
                                                    <Eye size={12} /> View Original
                                                </button>
                                            )}
                                        </div>

                                        <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                                            <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                OCR Confidence: {Math.round(Number(doc.ocr_confidence || 0))}%
                                            </span>
                                            <span className={`px-2.5 py-0.5 rounded-lg border ${
                                                doc.integrity_status === 'clean'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : doc.integrity_status === 'suspicious'
                                                    ? 'bg-red-50 text-red-700 border-red-200'
                                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                            }`}>
                                                AI Integrity: {doc.integrity_status}
                                            </span>
                                            <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                                                Official: {doc.official_status === 'verified' ? 'Verified' : 'Not Connected'}
                                            </span>
                                            <span className={`px-2.5 py-0.5 rounded-lg border ${
                                                doc.expiry_status === 'expired'
                                                    ? 'bg-red-50 text-red-700 border-red-200'
                                                    : doc.expiry_status === 'expiring_soon'
                                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                                    : doc.expiry_status === 'valid'
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : 'bg-gray-100 text-gray-600 border-gray-200'
                                            }`}>
                                                Expiry: {cleanExpiry || doc.expiry_status || 'not_detected'}
                                            </span>
                                        </div>

                                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs bg-gray-50 rounded-xl p-3 border border-gray-100">
                                            <div>
                                                <span className="text-[10px] font-bold text-gray-400 uppercase block">Holder / Owner</span>
                                                <span className="font-bold text-gray-800">{cleanName || cleanOwner || 'Not extracted'}</span>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-gray-400 uppercase block">Document / Reg No</span>
                                                <span className="font-mono font-bold text-gray-800">{cleanDocNo || cleanVeh || 'Not extracted'}</span>
                                            </div>
                                            {cleanDob && (
                                                <div>
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Date of Birth</span>
                                                    <span className="font-bold text-gray-800">{cleanDob}</span>
                                                </div>
                                            )}
                                            {cleanAuth && (
                                                <div>
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Issuing Authority</span>
                                                    <span className="font-semibold text-gray-700">{cleanAuth}</span>
                                                </div>
                                            )}
                                            {cleanAddr && (
                                                <div className="col-span-2">
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Address Extracted (AI)</span>
                                                    <span className="font-medium text-gray-700 leading-snug">{cleanAddr}</span>
                                                </div>
                                            )}
                                        </div>

                                        {(doc.authenticity_indicators || []).length > 0 && (
                                            <p className="text-[11px] font-semibold text-red-700 bg-red-50 px-3 py-2 rounded-xl border border-red-100">
                                                AI Suspicion Indicators: {doc.authenticity_indicators.join('; ')}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* TAB 3: CROSS-VERIFICATION MATRIX */}
                    {activeTab === 'checks' && (
                        <div className="bg-white rounded-2xl border border-gray-200/80 overflow-hidden shadow-xs">
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                        <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black uppercase tracking-wider text-gray-500">
                                            <th className="py-3 px-4">Comparison Check</th>
                                            <th className="py-3 px-3">Source Layer</th>
                                            <th className="py-3 px-3">Status</th>
                                            <th className="py-3 px-4">Finding & Evidence</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {crossChecks.map((chk, idx) => (
                                            <tr key={chk.id || idx} className="hover:bg-amber-50/20">
                                                <td className="py-3 px-4 font-bold text-gray-900 whitespace-nowrap">{chk.check_name}</td>
                                                <td className="py-3 px-3 text-gray-500 whitespace-nowrap">{chk.source_label}</td>
                                                <td className="py-3 px-3 whitespace-nowrap">
                                                    <span className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${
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
                                                </td>
                                                <td className="py-3 px-4 text-gray-700 leading-relaxed">{chk.reason}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {/* TAB 4: AUTHORIZED GOVERNMENT PROVIDERS & AUDIT HISTORY */}
                    {activeTab === 'official' && (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-3">
                                <h4 className="text-sm font-black text-gray-900 flex items-center gap-2">
                                    <Building2 size={17} className="text-blue-600" />
                                    Authoritative Government Sources
                                </h4>
                                <label className="flex items-start gap-2.5 bg-blue-50/80 border border-blue-200 rounded-xl p-3 cursor-pointer text-xs font-semibold text-blue-950">
                                    <input
                                        type="checkbox"
                                        checked={consentConfirmed}
                                        onChange={(e) => setConsentConfirmed(e.target.checked)}
                                        className="mt-0.5 rounded border-blue-400 text-blue-600"
                                    />
                                    <span>
                                        Confirm explicit driver consent has been obtained prior to calling DigiLocker, Parivahan VAHAN, Sarathi, or UIDAI channels.
                                    </span>
                                </label>
                                <div className="space-y-2.5">
                                    {OFFICIAL_PROVIDERS.map((p) => {
                                        const matchingCheck = officialChecks.find((c) => c.check_code === `OFFICIAL_${p.key.toUpperCase()}`);
                                        const st = matchingCheck?.status || 'not_connected';
                                        return (
                                            <div key={p.key} className="p-3 rounded-xl border border-gray-200 bg-gray-50 flex items-center justify-between gap-3 text-xs">
                                                <div>
                                                    <div className="font-extrabold text-gray-900 flex items-center gap-1.5">
                                                        <Lock size={13} className="text-gray-400" />
                                                        {p.label}
                                                    </div>
                                                    <div className="text-[11px] text-gray-500 mt-0.5">
                                                        {st === 'pass' ? 'Verified via authorized provider' : st === 'not_connected' ? 'Official Verification Not Connected' : p.desc}
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    disabled={providerBusy === p.key}
                                                    onClick={() => handleOfficialProviderCheck(p.key)}
                                                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-gray-200 text-[11px] font-bold text-blue-700 shrink-0 disabled:opacity-50"
                                                >
                                                    {providerBusy === p.key ? 'Checking…' : 'Verify Provider'}
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-3">
                                <h4 className="text-sm font-black text-gray-900 flex items-center gap-2">
                                    <History size={17} className="text-amber-600" />
                                    Immutable Verification Audit Log ({history.length})
                                </h4>
                                <div className="max-h-80 overflow-y-auto space-y-2 pr-1 text-xs">
                                    {history.length === 0 ? (
                                        <p className="text-gray-400 py-6 text-center">No audit entries recorded yet.</p>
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
                                                {h.actor_email && <p className="text-[10px] text-gray-400 mt-1">Operator: {h.actor_email}</p>}
                                            </div>
                                        ))
                                    )}
                                </div>
                                {providerLogs.length > 0 && (
                                    <div className="pt-2 border-t border-gray-100">
                                        <p className="text-[11px] font-bold text-gray-500 uppercase mb-1.5">Recent Provider Telemetry ({providerLogs.length})</p>
                                        <div className="max-h-36 overflow-y-auto space-y-1 text-[11px]">
                                            {providerLogs.slice(0, 8).map((log) => (
                                                <div key={log.id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-100">
                                                    <span className="font-bold text-gray-700">{log.provider_name} • {log.operation}</span>
                                                    <span className={`font-bold uppercase ${log.status === 'success' ? 'text-emerald-600' : 'text-amber-600'}`}>
                                                        {log.status}{log.duration_ms ? ` (${log.duration_ms}ms)` : ''}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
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
        </section>
    );
};

export default DriverVerificationDashboard;
