import React, { useEffect, useState, memo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { ArrowLeft, Check, X, Loader2, FileText, Smartphone, Mail, Calendar, Briefcase, MapPin, ZoomIn, Car, FileCheck, Info, Search, Clock, Power, Bell, Edit2, Save, User, Zap, ShieldCheck, AlertTriangle, ExternalLink, RefreshCw, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import Sidebar from './Sidebar';
import { motion, useReducedMotion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { getContactEmail, formatPhoneDisplay } from '../lib/identityUtils';

function cn(...inputs) {
    return twMerge(clsx(inputs));
}

const extractStoragePath = (rawPath, folder) => {
    if (!rawPath) return null;
    let clean = String(rawPath).trim();
    if (clean.includes('/storage/v1/object/public/driver-docs/')) {
        clean = clean.split('/storage/v1/object/public/driver-docs/')[1];
    } else if (clean.includes('/storage/v1/object/sign/driver-docs/')) {
        clean = clean.split('/storage/v1/object/sign/driver-docs/')[1].split('?')[0];
    } else if (clean.includes('/driver-docs/')) {
        clean = clean.split('/driver-docs/')[1].split('?')[0];
    } else if (!clean.includes('/') && folder) {
        clean = `${folder}/${clean}`;
    }
    clean = clean.split('?')[0].replace(/^\/+/, '');
    try {
        clean = decodeURIComponent(clean);
    } catch (e) {}
    return clean;
};

const isPdfDocument = (url) => {
    if (!url) return false;
    const clean = String(url).split('?')[0].toLowerCase();
    return clean.endsWith('.pdf') || clean.includes('/pdf') || clean.includes('application/pdf');
};

const GlobalStyles = () => (
    <style>{`
      .inter-font { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  
      :root {
        --color-amber-50: #fffbeb; --color-amber-100: #fef3c7; --color-amber-200: #fde68a;
        --color-amber-300: #fcd34d; --color-amber-400: #fbbf24; --color-amber-500: #f59e0b;
        --color-amber-600: #d97706; --color-amber-700: #b45309; 
        --transition-base: 0.2s ease-in-out;
      }
  
      @keyframes pulse-fade {
        0%, 100% { opacity: 0; } 50% { opacity: 1; }
      }
      .pulse-blob {
        animation: pulse-fade ease-in-out infinite;
        will-change: opacity;
      }

      .glass-card {
        background: rgba(255, 255, 255, 0.7);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border: 1px solid rgba(255, 255, 255, 0.8);
        box-shadow: 0 10px 40px rgba(0, 0, 0, 0.04);
      }
      
      .glass-modal {
        background: rgba(255, 255, 255, 0.85);
        backdrop-filter: blur(24px);
        -webkit-backdrop-filter: blur(24px);
        border: 1px solid rgba(255, 255, 255, 0.8);
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
      }
    `}</style>
);

const PULSE_CONFIG = [
    { x: 10, y: 30, size: 300, delay: 0.5, dur: 5.2, opacity: 0.12 },
    { x: 80, y: 80, size: 350, delay: 1.2, dur: 4.8, opacity: 0.15 },
    { x: 50, y: 10, size: 280, delay: 2.1, dur: 6.5, opacity: 0.10 },
];

const PulseBackground = memo(() => {
    const prefersReducedMotion = useReducedMotion();
    if (prefersReducedMotion) return null;
    return (
        <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden" style={{ zIndex: 0 }}>
            {PULSE_CONFIG.map((p, i) => (
                <div key={i} className="pulse-blob" style={{ position: "absolute", left: `${p.x}%`, top: `${p.y}%`, width: p.size, height: p.size, borderRadius: "50%", transform: "translate(-50%, -50%)", background: `radial-gradient(circle, rgba(245,158,11,${p.opacity}) 0%, rgba(217,119,6,${p.opacity * 0.5}) 42%, transparent 70%)`, filter: "blur(40px)", animationDuration: `${p.dur}s`, animationDelay: `${p.delay}s` }} />
            ))}
        </div>
    );
});
PulseBackground.displayName = "PulseBackground";

function DriverReview() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [driver, setDriver] = useState(null);
    const [loading, setLoading] = useState(true);
    const [imageModal, setImageModal] = useState({ open: false, url: '', label: '', isPdf: false });
    const [confirmModal, setConfirmModal] = useState({ open: false, action: '', status: '' });
    const [actionLoading, setActionLoading] = useState(false);
    const [sidebarOpen, setSidebarOpen] = useState(typeof window !== 'undefined' ? window.innerWidth >= 1024 : false);
    const [isEditing, setIsEditing] = useState(false);
    const [editedData, setEditedData] = useState({});
    const [verifyingDetails, setVerifyingDetails] = useState(false);
    const [signedUrls, setSignedUrls] = useState({});
    const [resolvingUrls, setResolvingUrls] = useState(false);

    const getStorageUrl = (path, folder) => {
        if (!path) return null;
        const cleanPath = extractStoragePath(path, folder);
        if (!cleanPath) return null;
        const bucket = 'driver-docs';
        const projectUrl = import.meta.env.VITE_SUPABASE_URL || 'https://zuppuxrammhisswduryw.supabase.co';
        return `${projectUrl}/storage/v1/object/public/${bucket}/${cleanPath}`;
    };

    const resolveSignedUrl = async (path, folder) => {
        if (!path) return null;
        const cleanPath = extractStoragePath(path, folder);
        if (!cleanPath) return null;

        try {
            const { data, error } = await supabase.storage
                .from('driver-docs')
                .createSignedUrl(cleanPath, 3600);
            if (!error && data?.signedUrl) {
                return data.signedUrl;
            }
        } catch (e) {
            console.warn('[DriverReview] Signed URL exception for', cleanPath, e);
        }
        return getStorageUrl(path, folder);
    };

    useEffect(() => {
        fetchDriverDetails();

        const interval = setInterval(() => {
            if (!isEditing) fetchDriverDetails(false);
        }, 15000);

        return () => clearInterval(interval);
    }, [id, isEditing]);

    const fetchDriverDetails = async (showLoading = true) => {
        if (showLoading) setLoading(true);
        try {
            const { data, error } = await supabase.from('drivers').select('*').eq('id', id).single();
            if (!error && data) {
                setDriver(data);
                setEditedData(data);

                // Asynchronously fetch signed URLs for all documents in parallel
                setResolvingUrls(true);
                const docKeys = [
                    { key: 'dl_front', path: data.dl_front_url, folder: 'dl_front' },
                    { key: 'dl_back', path: data.dl_back_url, folder: 'dl_back' },
                    { key: 'rc_front', path: data.rc_front_url, folder: 'rc_front' },
                    { key: 'rc_back', path: data.rc_back_url, folder: 'rc_back' },
                    { key: 'id_front', path: data.aadhaar_pan_front_url, folder: data.aadhaar_pan_front_url?.includes('pan_') ? 'pan_front' : 'aadhaar_front' },
                    { key: 'id_back', path: data.aadhaar_pan_back_url, folder: data.aadhaar_pan_back_url?.includes('pan_') ? 'pan_back' : 'aadhaar_back' },
                    { key: 'insurance', path: data.insurance_url, folder: 'insurance' },
                    { key: 'profile_photo', path: data.profile_photo_url, folder: 'profile_photos' },
                ];

                const resolved = await Promise.all(
                    docKeys.map(async (d) => {
                        if (!d.path) return [d.key, null];
                        try {
                            const url = await resolveSignedUrl(d.path, d.folder);
                            return [d.key, url];
                        } catch (e) {
                            return [d.key, getStorageUrl(d.path, d.folder)];
                        }
                    })
                );
                setSignedUrls(Object.fromEntries(resolved));
                setResolvingUrls(false);
            }
        } catch (err) {
            console.error("Fetch error:", err);
        } finally {
            setLoading(false);
        }
    };

    const urlToBase64 = async (url) => {
        if (!url) return null;
        try {
            const response = await fetch(url);
            const blob = await response.blob();
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => {
                    resolve(reader.result.split(",")[1]);
                };
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
        } catch (e) {
            console.error("Failed to load image from URL", url, e);
            return null;
        }
    };

    const runAIVerify = async (frontUrl, backUrl, type) => {
        if (!frontUrl && !backUrl) return null;
        try {
            const frontBase64 = frontUrl ? await urlToBase64(frontUrl) : null;
            const backBase64 = backUrl ? await urlToBase64(backUrl) : null;
            const openRouterKey = import.meta.env.VITE_OPENROUTER_API_KEY;
            const geminiKey = import.meta.env.VITE_GEMINI_API_KEY;

            const baseInstruction = `You are a specialized AI anti-fraud OCR system for Indian Government Documents. Extract text accurately. Return ONLY a single raw JSON object matching the requested schema. No markdown backticks, no explanatory text.`;
            let instruction = '';

            if (type === 'DL') {
                instruction = `${baseInstruction}\nAnalyze Driving License (DL). Return strictly:\n{\n  "extracted_data": { "name": "FULL NAME", "dl_number": "DL NUMBER", "dob": "YYYY-MM-DD" }\n}`;
            } else if (type === 'RC') {
                instruction = `${baseInstruction}\nAnalyze Registration Certificate (RC). Return strictly:\n{\n  "extracted_data": { "name": "OWNER NAME", "vehicle_number": "VEHICLE REG NUMBER", "vehicle_class": "4-Wheeler or 2-Wheeler" }\n}`;
            } else if (type === 'ID') {
                instruction = `${baseInstruction}\nAnalyze Aadhaar or PAN card. Return strictly:\n{\n  "extracted_data": { "name": "FULL NAME", "id_number": "AADHAAR OR PAN NUMBER" }\n}`;
            }

            // 1. Primary: OpenRouter Vision API
            if (openRouterKey) {
                const userContent = [{ type: 'text', text: instruction }];
                if (frontBase64) {
                    userContent.push({
                        type: 'image_url',
                        image_url: { url: `data:image/jpeg;base64,${frontBase64}` }
                    });
                }
                if (backBase64) {
                    userContent.push({
                        type: 'image_url',
                        image_url: { url: `data:image/jpeg;base64,${backBase64}` }
                    });
                }

                // Supported vision models (free tier prioritized, fallback to paid if credits added)
                const models = [
                    'nvidia/nemotron-3.5-super-vl:free',
                    'google/gemini-2.5-flash',
                    'google/gemini-flash-1.5'
                ];

                for (const model of models) {
                    try {
                        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': `Bearer ${openRouterKey}`,
                                'HTTP-Referer': window.location.origin || 'https://xpool.app',
                                'X-Title': 'Xpool Driver Proof AI'
                            },
                            body: JSON.stringify({
                                model,
                                messages: [{ role: 'user', content: userContent }],
                                temperature: 0.1
                            })
                        });

                        if (response.ok) {
                            const data = await response.json();
                            const rawText = data.choices?.[0]?.message?.content;
                            if (rawText) {
                                const cleanJson = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
                                return JSON.parse(cleanJson);
                            }
                        }
                    } catch (modelErr) {
                        console.warn(`[OpenRouter] Model ${model} attempt error, continuing...`, modelErr);
                    }
                }
            }

            // 2. Secondary: Fallback to Direct Google Gemini API
            if (geminiKey) {
                const parts = [{ text: instruction }];
                if (frontBase64) parts.push({ inline_data: { mime_type: "image/jpeg", data: frontBase64 } });
                if (backBase64) parts.push({ inline_data: { mime_type: "image/jpeg", data: backBase64 } });

                const requestBody = {
                    contents: [{ parts }],
                    generationConfig: { response_mime_type: "application/json", temperature: 0.1 }
                };

                const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(requestBody),
                });

                if (response.ok) {
                    const data = await response.json();
                    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
                    if (text) {
                        return JSON.parse(text.replace(/```json/g, '').replace(/```/g, '').trim());
                    }
                }
            }

            throw new Error("No AI OCR provider responded successfully.");
        } catch (e) {
            console.error(`Error verifying ${type}:`, e);
            return null;
        }
    };

    const handleAIVerify = async () => {
        setVerifyingDetails(true);
        const toastId = toast.loading("AI is scanning and verifying documents...", { duration: 15000 });

        try {
            const dlFrontUrl = signedUrls['dl_front'] || getStorageUrl(driver.dl_front_url, 'dl_front');
            const dlBackUrl = signedUrls['dl_back'] || getStorageUrl(driver.dl_back_url, 'dl_back');
            const rcFrontUrl = signedUrls['rc_front'] || getStorageUrl(driver.rc_front_url, 'rc_front');
            const rcBackUrl = signedUrls['rc_back'] || getStorageUrl(driver.rc_back_url, 'rc_back');
            const idFrontUrl = signedUrls['id_front'] || getStorageUrl(driver.aadhaar_pan_front_url, 'aadhaar_front');
            const idBackUrl = signedUrls['id_back'] || getStorageUrl(driver.aadhaar_pan_back_url, 'aadhaar_back');

            const [dlRes, rcRes, idRes] = await Promise.all([
                runAIVerify(dlFrontUrl, dlBackUrl, 'DL'),
                runAIVerify(rcFrontUrl, rcBackUrl, 'RC'),
                runAIVerify(idFrontUrl, idBackUrl, 'ID')
            ]);

            const updates = { ...editedData };
            let updatedAny = false;

            if (dlRes?.extracted_data) {
                if (dlRes.extracted_data.name) { updates.full_name = dlRes.extracted_data.name; updatedAny = true; }
                if (dlRes.extracted_data.dl_number) { updates.dl_number = dlRes.extracted_data.dl_number; updatedAny = true; }
                if (dlRes.extracted_data.dob) { updates.dob = dlRes.extracted_data.dob; updatedAny = true; }
            }
            if (rcRes?.extracted_data) {
                if (rcRes.extracted_data.vehicle_number) { updates.vehicle_number = rcRes.extracted_data.vehicle_number; updatedAny = true; }
                if (rcRes.extracted_data.vehicle_class) { updates.vehicle_type = rcRes.extracted_data.vehicle_class; updatedAny = true; }
            }
            if (idRes?.extracted_data) {
                if (idRes.extracted_data.id_number) { updates.aadhaar_pan_number = idRes.extracted_data.id_number; updatedAny = true; }
            }

            if (updatedAny) {
                setEditedData(updates);
                setIsEditing(true);
                toast.success("AI extraction completed! Review the auto-filled details.", { id: toastId });
            } else {
                toast.error("AI could not extract confident data from the documents.", { id: toastId });
            }
        } catch (err) {
            toast.error("AI Auto-Fill encountered an error.", { id: toastId });
            console.error(err);
        } finally {
            setVerifyingDetails(false);
        }
    };

    const handleSaveDetails = async () => {
        setActionLoading(true);
        const { error } = await supabase.from('drivers').update({
            full_name: editedData.full_name,
            phone: editedData.phone,
            vehicle_number: editedData.vehicle_number,
            vehicle_type: editedData.vehicle_type,
            dl_number: editedData.dl_number,
            aadhaar_pan_number: editedData.aadhaar_pan_number
        }).eq('id', id);

        if (!error) {
            setDriver(prev => ({ ...prev, ...editedData }));
            setIsEditing(false);
            toast.success("Details updated successfully");
        } else {
            toast.error("Failed to update details");
        }
        setActionLoading(false);
    };

    const updateStatus = async () => {
        setActionLoading(true);
        try {
            let rpcSuccess = false;
            // 1. Try atomic admin RPC (bypasses RLS recursion completely)
            try {
                const { data: rpcData, error: rpcError } = await supabase.rpc('admin_update_driver_status', {
                    p_driver_id: id,
                    p_status: confirmModal.status
                });
                if (!rpcError && rpcData?.success) {
                    rpcSuccess = true;
                }
            } catch (rpcErr) {
                console.warn("RPC update fallback to direct update:", rpcErr);
            }

            // 2. Direct update fallback if RPC is not present
            if (!rpcSuccess) {
                const { error } = await supabase.from('drivers').update({
                    status: confirmModal.status,
                    verification_status: confirmModal.status
                }).eq('id', id);

                if (error) throw error;

                // Send notification to driver
                if (driver?.user_id) {
                    await supabase.from('notifications').insert({
                        user_id: driver.user_id,
                        title: `Application ${confirmModal.status.charAt(0).toUpperCase() + confirmModal.status.slice(1)}`,
                        message: confirmModal.status === 'approved'
                            ? "Congratulations! Your driver application has been approved. You can now start taking rides."
                            : "Your application was not approved. Please review your documents and try again.",
                        type: 'system',
                        status: 'unread',
                        read: false
                    }).select();
                }
            }

            toast.success(`Driver ${confirmModal.status} successfully!`);
            setTimeout(() => {
                navigate('/dashboard');
            }, 1200);
        } catch (err) {
            console.error("Update error:", err);
            toast.error(`Error: ${err.message || 'Failed to update status'}`);
        } finally {
            setActionLoading(false);
            closeConfirmModal();
        }
    };

    const toggleSuspend = async () => {
        setActionLoading(true);
        const newStatus = driver.status === 'suspended' ? 'approved' : 'suspended';
        try {
            let rpcSuccess = false;
            try {
                const { data: rpcData, error: rpcError } = await supabase.rpc('admin_update_driver_status', {
                    p_driver_id: id,
                    p_status: newStatus
                });
                if (!rpcError && rpcData?.success) {
                    rpcSuccess = true;
                }
            } catch (e) {
                console.warn("RPC suspend fallback to direct update:", e);
            }

            if (!rpcSuccess) {
                const { error } = await supabase.from('drivers').update({ 
                    status: newStatus,
                    verification_status: newStatus 
                }).eq('id', id);
                if (error) throw error;
            }

            setDriver(prev => ({ ...prev, status: newStatus, verification_status: newStatus }));
            toast.success(`Driver ${newStatus === 'suspended' ? 'Suspended' : 'Activated'}`);
        } catch (err) {
            console.error("Toggle suspend error:", err);
            toast.error(`Failed to change status: ${err.message || ''}`);
        } finally {
            setActionLoading(false);
        }
    };

    const openConfirmModal = (status) => {
        setConfirmModal({
            open: true,
            action: status === 'approved' ? 'approve' : 'reject',
            status: status
        });
    };

    const closeConfirmModal = () => {
        setConfirmModal({ open: false, action: '', status: '' });
    };

    const sendNotification = async () => {
        const msg = prompt("Enter notification message:");
        if (!msg) return;
        try {
            const { error } = await supabase.from('notifications').insert({
                user_id: driver.user_id,
                message: msg,
                type: 'driver_alert',
                status: 'unread',
                read: false
            });
            if (error) throw error;
            toast.success("Notification Sent");
        } catch (e) {
            toast.error("Failed to send notification.");
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50/50">
                <Loader2 className="animate-spin text-amber-500" size={48} />
            </div>
        );
    }

    if (!driver) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50/50 inter-font">
                <div className="glass-card p-10 rounded-3xl flex flex-col items-center max-w-sm text-center">
                    <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-4 text-red-500">
                        <X size={32} />
                    </div>
                    <h2 className="text-xl font-bold text-gray-900 mb-2">Driver Not Found</h2>
                    <p className="text-gray-500 mb-6">The requested applicant data could not be located in the database.</p>
                    <button
                        onClick={() => navigate('/dashboard')}
                        className="w-full bg-gray-900 hover:bg-black text-white px-6 py-3 rounded-xl font-bold transition-all"
                    >
                        Return to Dashboard
                    </button>
                </div>
            </div>
        );
    }

    const containerVariants = {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { staggerChildren: 0.05 } }
    };
    const itemVariants = {
        hidden: { opacity: 0, y: 10, scale: 0.98 },
        visible: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.25, ease: [0.22, 1, 0.36, 1] } }
    };

    const getStatusTheme = (status) => {
        switch (status) {
            case 'approved': return { bg: 'bg-emerald-100 bg-opacity-50', text: 'text-emerald-700', border: 'border-emerald-200', icon: Check };
            case 'rejected': return { bg: 'bg-red-100 bg-opacity-50', text: 'text-red-700', border: 'border-red-200', icon: X };
            default: return { bg: 'bg-amber-100 bg-opacity-50', text: 'text-amber-700', border: 'border-amber-200', icon: Clock };
        }
    };

    const StatusIcon = getStatusTheme(driver.status).icon;

    return (
        <div className="dashboard-container inter-font bg-gray-50/50" style={{ minHeight: '100vh', position: 'relative', background: "linear-gradient(160deg, #fffbeb 0%, #fef9e7 45%, #fffdf5 100%)" }}>
            <GlobalStyles />
            <PulseBackground />

            <Sidebar isOpen={sidebarOpen} setIsOpen={setSidebarOpen} />

            <div className={`dashboard-content-wrapper relative z-10 h-full transition-all duration-300 pt-16 pb-10 ${sidebarOpen ? 'md:ml-64 lg:ml-72' : 'ml-0'}`}>
                <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 w-full">

                    <div className="flex items-center justify-between mb-8">
                        <button
                            onClick={() => navigate('/dashboard')}
                            className="flex items-center gap-2 text-gray-500 hover:text-gray-900 font-bold transition-colors bg-white/50 backdrop-blur px-4 py-2 rounded-xl border border-gray-200 shadow-sm"
                        >
                            <ArrowLeft size={16} />
                            <span>Dashboard</span>
                        </button>

                        <button
                            onClick={() => isEditing ? handleSaveDetails() : setIsEditing(true)}
                            className={cn(
                                "flex items-center gap-2 px-6 py-2 rounded-xl font-bold transition-all shadow-sm",
                                isEditing ? "bg-emerald-500 text-white shadow-emerald-500/20" : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
                            )}
                        >
                            {actionLoading ? <Loader2 size={16} className="animate-spin" /> : (isEditing ? <Save size={16} /> : <Edit2 size={16} />)}
                            <span>{isEditing ? 'Save Changes' : 'Edit Details'}</span>
                        </button>
                    </div>

                    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="w-full flex md:flex-row flex-col gap-6 md:gap-8 lg:gap-10">
                        <div className="w-full md:w-1/3 flex flex-col gap-6">
                            <motion.div variants={itemVariants} className="glass-card rounded-[2rem] overflow-hidden flex flex-col relative w-full border border-white">
                                <div className="absolute top-0 right-0 w-32 h-32 bg-amber-100 rounded-bl-full -mr-16 -mt-16 opacity-30 pointer-events-none" />

                                <div className="p-8 flex flex-col items-center text-center">
                                    <div className="relative mb-6">
                                        <div className="w-28 h-28 rounded-full bg-gradient-to-br from-amber-100 to-amber-200 shadow-md border-4 border-white flex items-center justify-center overflow-hidden cursor-pointer hover:shadow-lg transition-shadow group relative"
                                            onClick={() => {
                                                const url = signedUrls['profile_photo'] || getStorageUrl(driver.profile_photo_url, 'profile_photos');
                                                if (url) setImageModal({ open: true, url, label: 'Profile Photo' });
                                            }}>
                                            {driver.profile_photo_url ? (
                                                <>
                                                    <img
                                                        src={signedUrls['profile_photo'] || getStorageUrl(driver.profile_photo_url, 'profile_photos')}
                                                        alt={driver.full_name}
                                                        className="w-full h-full object-cover"
                                                        onError={(e) => {
                                                            e.currentTarget.style.display = 'none';
                                                            const fallback = e.currentTarget.parentElement.querySelector('.profile-fallback');
                                                            if (fallback) fallback.style.display = 'flex';
                                                        }}
                                                    />
                                                    <div className="profile-fallback w-full h-full hidden items-center justify-center bg-amber-100 text-amber-700 font-extrabold text-3xl">
                                                        {driver.full_name?.charAt(0)?.toUpperCase() || 'D'}
                                                    </div>
                                                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                                        <Search size={24} className="text-white" />
                                                    </div>
                                                </>
                                            ) : (
                                                <User size={44} className="text-amber-600" />
                                            )}
                                        </div>
                                        <div className={cn(
                                            "absolute bottom-0 right-2 w-7 h-7 rounded-full border-2 border-white flex items-center justify-center bg-white shadow-sm",
                                            getStatusTheme(driver.status).text
                                        )}>
                                            <StatusIcon size={14} />
                                        </div>
                                    </div>

                                    {isEditing ? (
                                        <input
                                            className="text-2xl font-black text-gray-900 tracking-tight leading-tight text-center bg-white/50 border border-amber-200 rounded-lg px-2 w-full mb-2"
                                            value={editedData.full_name}
                                            onChange={(e) => setEditedData({ ...editedData, full_name: e.target.value })}
                                        />
                                    ) : (
                                        <h1 className="text-2xl font-black text-gray-900 tracking-tight leading-tight">{driver.full_name}</h1>
                                    )}
                                    <p className="text-gray-500 text-sm font-medium mt-1 mb-4">Application ID: #{driver.id.substring(0, 8)}</p>

                                    <span className={cn(
                                        "px-4 py-1.5 rounded-full text-sm font-bold uppercase tracking-widest border shadow-xs",
                                        getStatusTheme(driver.status).bg,
                                        getStatusTheme(driver.status).text,
                                        getStatusTheme(driver.status).border
                                    )}>
                                        {driver.status}
                                    </span>
                                </div>

                                {driver.status === 'pending' && !isEditing && (
                                    <div className="p-4 bg-white/40 border-t border-gray-100/50 flex gap-3">
                                        <button
                                            onClick={() => openConfirmModal('rejected')}
                                            className="flex-1 bg-white hover:bg-red-50 text-red-600 border border-gray-200 hover:border-red-200 font-bold py-3 px-4 rounded-xl transition-all shadow-sm flex items-center justify-center gap-2"
                                        >
                                            <X size={18} /> Reject
                                        </button>
                                        <button
                                            onClick={() => openConfirmModal('approved')}
                                            className="flex-1 bg-amber-500 hover:bg-amber-600 text-white font-bold py-3 px-4 rounded-xl transition-all shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2"
                                        >
                                            <Check size={18} /> Approve
                                        </button>
                                    </div>
                                )}

                                {driver.status === 'approved' && !isEditing && (
                                    <div className="p-4 bg-white/40 border-t border-gray-100/50 flex gap-3">
                                        <button
                                            onClick={() => openConfirmModal('rejected')}
                                            className="flex-1 bg-white hover:bg-red-50 text-red-600 border border-red-200 font-bold py-2.5 px-4 rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 text-xs"
                                        >
                                            <X size={16} /> Revoke / Reject Driver
                                        </button>
                                    </div>
                                )}

                                {driver.status === 'rejected' && !isEditing && (
                                    <div className="p-4 bg-white/40 border-t border-gray-100/50 flex gap-3">
                                        <button
                                            onClick={() => openConfirmModal('approved')}
                                            className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-2.5 px-4 rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-xs"
                                        >
                                            <Check size={16} /> Re-Approve Driver
                                        </button>
                                    </div>
                                )}
                            </motion.div>

                            <motion.div variants={itemVariants} className="glass-card rounded-[2rem] p-6 lg:p-8 flex flex-col gap-4 border border-white">
                                <h3 className="font-bold text-gray-900 flex items-center gap-2"><Smartphone size={20} className="text-amber-500" /> Personal Info</h3>
                                <div className="space-y-4 text-sm mt-2">
                                    <DetailRow
                                        icon={<Smartphone size={16} />}
                                        label="Phone"
                                        value={isEditing ? (
                                            <input className="bg-white/50 border border-gray-200 rounded px-2 py-0.5 w-full" value={editedData.phone} onChange={e => setEditedData({ ...editedData, phone: e.target.value })} />
                                        ) : formatPhoneDisplay(driver.phone || driver.phone_number)}
                                    />
                                    <DetailRow icon={<Mail size={16} />} label="Email" value={getContactEmail(driver.email) || 'Not provided'} />
                                    <DetailRow icon={<Calendar size={16} />} label="DoB" value={driver.dob} />
                                    <DetailRow icon={<MapPin size={16} />} label="Location" value={`${driver.address || ''}, ${driver.city || ''}`} />
                                </div>
                            </motion.div>
                        </div>

                        <div className="w-full md:w-2/3 flex flex-col gap-6">
                            <motion.div variants={itemVariants} className="glass-card rounded-[2rem] p-6 lg:p-8 border border-white">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                                    <h3 className="font-bold text-gray-900 flex items-center gap-2 text-lg"><Car size={24} className="text-amber-500" /> Vehicle Information</h3>
                                    <div className="flex items-center gap-2 bg-white px-4 py-2 rounded-xl shadow-sm border border-gray-100">
                                        {isEditing ? (
                                            <div className="flex gap-2">
                                                <input className="font-semibold text-gray-600 text-sm uppercase bg-gray-50 border rounded px-2 py-1 w-20" value={editedData.vehicle_type} onChange={e => setEditedData({ ...editedData, vehicle_type: e.target.value })} />
                                                <input className="font-black text-gray-900 bg-gray-50 border rounded px-2 py-1 w-32" value={editedData.vehicle_number} onChange={e => setEditedData({ ...editedData, vehicle_number: e.target.value })} />
                                            </div>
                                        ) : (
                                            <>
                                                <span className="font-semibold text-gray-600 text-sm uppercase">{driver.vehicle_type}</span>
                                                <div className="w-1.5 h-1.5 rounded-full bg-gray-300"></div>
                                                <span className="font-black text-gray-900">{driver.vehicle_number}</span>
                                            </>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                    {/* Vehicle photos have been removed from onboarding */}
                                </div>
                            </motion.div>

                            <motion.div variants={itemVariants} className="glass-card rounded-[2rem] p-6 lg:p-8 border border-white">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                                    <h3 className="font-bold text-gray-900 flex items-center gap-2 text-lg"><FileCheck size={24} className="text-amber-500" /> Documents & IDs</h3>
                                    <div className="flex items-center gap-3 flex-wrap">
                                        <button
                                            onClick={handleAIVerify}
                                            disabled={verifyingDetails}
                                            className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white font-bold rounded-xl shadow-md transition-all text-sm shrink-0"
                                            title="Extract Details Automatically Using AI"
                                        >
                                            {verifyingDetails ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} className="text-yellow-300" />}
                                            Auto Check
                                        </button>
                                        <div className="flex flex-wrap gap-2">
                                            {isEditing ? (
                                                <>
                                                    <input className="text-xs bg-indigo-50 border border-indigo-200 px-2 py-1 rounded font-bold" value={editedData.dl_number || ''} placeholder="DL Number" onChange={e => setEditedData({ ...editedData, dl_number: e.target.value })} />
                                                    <input className="text-xs bg-emerald-50 border border-emerald-200 px-2 py-1 rounded font-bold" value={editedData.aadhaar_pan_number || ''} placeholder="ID Number" onChange={e => setEditedData({ ...editedData, aadhaar_pan_number: e.target.value })} />
                                                </>
                                            ) : (
                                                <>
                                                    {driver.dl_number && <span className="text-xs bg-indigo-50 text-indigo-700 px-2 py-1 rounded font-bold uppercase border border-indigo-100">DL: {driver.dl_number}</span>}
                                                    {driver.aadhaar_pan_number && <span className="text-xs bg-emerald-50 text-emerald-700 px-2 py-1 rounded font-bold uppercase border border-emerald-100">ID: {driver.aadhaar_pan_number}</span>}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                    <PhotoCard label="DL Front" url={signedUrls['dl_front'] || getStorageUrl(driver.dl_front_url, 'dl_front')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label="DL Back" url={signedUrls['dl_back'] || getStorageUrl(driver.dl_back_url, 'dl_back')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label={driver.aadhaar_pan_type === 'PAN' || driver.aadhaar_pan_front_url?.includes('pan_') ? "PAN Front" : "ID Front"} url={signedUrls['id_front'] || getStorageUrl(driver.aadhaar_pan_front_url, 'aadhaar_front')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label={driver.aadhaar_pan_type === 'PAN' || driver.aadhaar_pan_back_url?.includes('pan_') ? "PAN Back" : "ID Back"} url={signedUrls['id_back'] || getStorageUrl(driver.aadhaar_pan_back_url, 'aadhaar_back')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label="Insurance" url={signedUrls['insurance'] || getStorageUrl(driver.insurance_url, 'insurance')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label="RC Front" url={signedUrls['rc_front'] || getStorageUrl(driver.rc_front_url, 'rc_front')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                    <PhotoCard label="RC Back" url={signedUrls['rc_back'] || getStorageUrl(driver.rc_back_url, 'rc_back')} onOpen={setImageModal} isLoading={resolvingUrls} />
                                </div>
                            </motion.div>
                        </div>
                    </motion.div>
                </main>
            </div>

            <AnimatePresence>
                {imageModal.open && (
                    <motion.div
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        onClick={() => setImageModal({ open: false, url: '', label: '', isPdf: false })}
                        className="fixed inset-0 bg-gray-900/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 sm:p-8"
                    >
                        <motion.div
                            initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
                            onClick={(e) => e.stopPropagation()}
                            className="bg-white rounded-3xl overflow-hidden shadow-2xl flex flex-col max-w-4xl w-full max-h-[90vh]"
                        >
                            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-gray-50/50">
                                <div className="flex items-center gap-2">
                                    <h3 className="font-bold text-gray-900 text-lg">{imageModal.label}</h3>
                                    {imageModal.isPdf && (
                                        <span className="text-[10px] font-extrabold bg-red-100 text-red-700 px-2 py-0.5 rounded border border-red-200">
                                            PDF
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2">
                                    <a
                                        href={imageModal.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-full transition-colors flex items-center gap-1 text-xs font-bold"
                                        title="Open high-resolution raw file"
                                    >
                                        <ExternalLink size={18} />
                                    </a>
                                    <button onClick={() => setImageModal({ open: false, url: '', label: '', isPdf: false })} className="p-2 text-gray-400 hover:text-gray-900 hover:bg-gray-100 rounded-full transition-colors"><X size={24} /></button>
                                </div>
                            </div>
                            <div className="p-4 bg-gray-900/5 flex-1 overflow-auto flex items-center justify-center min-h-[350px]">
                                {imageModal.isPdf ? (
                                    <div className="w-full h-[75vh] flex flex-col">
                                        <div className="flex items-center justify-between bg-amber-50 border border-amber-200 px-4 py-2 rounded-xl mb-3 text-xs text-amber-900 font-semibold">
                                            <span>Interactive PDF Viewer</span>
                                            <a
                                                href={imageModal.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1 rounded-lg text-xs font-bold transition-colors"
                                            >
                                                <ExternalLink size={14} /> Open in New Tab
                                            </a>
                                        </div>
                                        <iframe
                                            src={imageModal.url}
                                            title={imageModal.label}
                                            className="w-full flex-1 rounded-xl border border-gray-200 shadow-inner bg-white"
                                        />
                                    </div>
                                ) : (
                                    <img src={imageModal.url} alt={imageModal.label} className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-lg border border-gray-200" />
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <AnimatePresence>
                {confirmModal.open && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-gray-900/60 backdrop-blur-md z-[100] flex items-center justify-center p-4" onClick={closeConfirmModal}>
                        <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} onClick={(e) => e.stopPropagation()} className="glass-modal rounded-3xl p-8 max-w-sm w-full relative overflow-hidden">
                            <div className={cn("absolute top-0 left-0 right-0 h-2", confirmModal.action === 'approve' ? "bg-emerald-500" : "bg-red-500")}></div>
                            <div className="flex flex-col items-center text-center mt-2">
                                <div className={cn("w-16 h-16 rounded-full flex items-center justify-center mb-5 border-4", confirmModal.action === 'approve' ? "bg-emerald-50 text-emerald-500 border-emerald-100" : "bg-red-50 text-red-500 border-red-100")}>
                                    {confirmModal.action === 'approve' ? <Check size={32} /> : <X size={32} />}
                                </div>
                                <h2 className="text-2xl font-extrabold text-gray-900 mb-2">{confirmModal.action === 'approve' ? 'Approve Driver?' : 'Reject Driver?'}</h2>
                                <p className="text-gray-500 font-medium mb-8">
                                    {confirmModal.action === 'approve'
                                        ? `Confirm approval for ${driver.full_name}. They will be notified via their app immediately.`
                                        : `Confirm rejection for ${driver.full_name}. They will be asked to re-upload documents.`
                                    }
                                </p>
                                <div className="flex gap-3 w-full">
                                    <button className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors" onClick={closeConfirmModal} disabled={actionLoading}>Cancel</button>
                                    <button
                                        className={cn("flex-1 px-4 py-3 rounded-xl font-bold text-white transition-all shadow-md flex items-center justify-center gap-2", confirmModal.action === 'approve' ? "bg-emerald-500 hover:bg-emerald-600" : "bg-red-500 hover:bg-red-600")}
                                        onClick={updateStatus} disabled={actionLoading}
                                    >
                                        {actionLoading ? <Loader2 size={18} className="animate-spin" /> : (confirmModal.action === 'approve' ? 'Approve' : 'Reject')}
                                    </button>
                                </div>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

const DetailRow = ({ icon, label, value }) => (
    <div className="flex items-start gap-3">
        <div className="mt-0.5 text-gray-400">{icon}</div>
        <div className="flex flex-col flex-1 pb-1">
            <span className="text-[10px] text-gray-400 font-bold uppercase tracking-widest leading-none">{label}</span>
            <div className="text-gray-900 font-semibold mt-1 break-words">{value || <span className="text-gray-300 italic text-xs">Not Provided</span>}</div>
        </div>
    </div>
);

const PhotoCard = ({ label, url, onOpen, isLoading = false }) => {
    const [imgStatus, setImgStatus] = useState('loading'); // 'loading' | 'loaded' | 'error' | 'empty'
    const [retryCount, setRetryCount] = useState(0);

    const isPdf = isPdfDocument(url);

    useEffect(() => {
        if (!url) {
            setImgStatus('empty');
        } else if (isPdf) {
            setImgStatus('loaded');
        } else {
            setImgStatus('loading');
        }
    }, [url, retryCount, isPdf]);

    if (!url) {
        return (
            <div className="relative aspect-square rounded-2xl border-2 border-dashed border-gray-200 bg-gray-50/60 flex flex-col items-center justify-center p-4 text-center">
                <FileText size={26} className="text-gray-300 mb-2" />
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">{label}</span>
                <span className="text-[9px] font-semibold text-gray-400 mt-1 bg-gray-100 px-2 py-0.5 rounded-full">Not Uploaded</span>
            </div>
        );
    }

    if (isPdf) {
        return (
            <div
                onClick={() => onOpen({ open: true, url, label, isPdf: true })}
                className="relative aspect-square rounded-2xl border-2 border-red-200 bg-gradient-to-br from-red-50/70 via-white to-amber-50/70 overflow-hidden flex flex-col items-center justify-center p-3 text-center group cursor-pointer shadow-sm hover:shadow-md hover:border-red-400 transition-all"
            >
                <div className="w-12 h-12 rounded-2xl bg-red-100 border border-red-200 flex items-center justify-center text-red-600 mb-1.5 group-hover:scale-105 transition-transform shadow-xs">
                    <FileText size={26} />
                </div>
                <span className="text-[11px] font-extrabold text-gray-900 uppercase tracking-tight">{label}</span>
                <span className="text-[9px] font-bold text-red-700 bg-red-100 border border-red-200 px-2 py-0.5 rounded-full mt-1">
                    PDF Document
                </span>
                <p className="text-[9px] text-gray-500 mt-1 font-medium">Click to view document</p>
                <div className="flex items-center gap-1.5 mt-2">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpen({ open: true, url, label, isPdf: true });
                        }}
                        className="text-[9px] font-bold bg-white text-gray-700 px-2.5 py-1 rounded-md border border-gray-200 shadow-xs hover:bg-gray-50 flex items-center gap-1"
                    >
                        <Eye size={11} /> View
                    </button>
                    <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-[9px] font-bold bg-red-600 text-white px-2.5 py-1 rounded-md shadow-xs hover:bg-red-700 flex items-center gap-1"
                    >
                        <ExternalLink size={11} /> Raw
                    </a>
                </div>
            </div>
        );
    }

    return (
        <div
            onClick={() => imgStatus === 'loaded' && onOpen({ open: true, url, label, isPdf: false })}
            className={cn(
                "relative aspect-square rounded-2xl border-2 overflow-hidden flex flex-col group transition-all",
                imgStatus === 'loaded'
                    ? "border-transparent bg-gray-900 cursor-pointer shadow-sm hover:shadow-lg hover:border-amber-400"
                    : "border-gray-200 bg-gray-50"
            )}
        >
            {/* Loading Spinner */}
            {(imgStatus === 'loading' || isLoading) && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gray-100/90 backdrop-blur-xs p-3 text-center">
                    <Loader2 size={24} className="animate-spin text-amber-500 mb-2" />
                    <span className="text-[10px] font-bold text-gray-600 uppercase tracking-wider">{label}</span>
                    <span className="text-[9px] text-gray-400 mt-0.5">Loading document...</span>
                </div>
            )}

            {/* Error / Corrupted State */}
            {imgStatus === 'error' && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-amber-50/90 p-3 text-center border-2 border-dashed border-amber-300">
                    <AlertTriangle size={24} className="text-amber-600 mb-1" />
                    <span className="text-[11px] font-bold text-gray-900 uppercase tracking-tight">{label}</span>
                    <span className="text-[10px] font-semibold text-amber-700 mt-0.5">Scan Unreadable</span>
                    <p className="text-[9px] text-gray-500 mt-0.5 leading-tight">File corrupted or 2-byte legacy data</p>
                    <div className="flex items-center gap-1.5 mt-2">
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setRetryCount(c => c + 1);
                            }}
                            className="text-[9px] font-bold bg-white text-gray-700 px-2 py-1 rounded-md border border-gray-200 shadow-xs hover:bg-gray-50"
                        >
                            Retry
                        </button>
                        <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-[9px] font-bold bg-amber-500 text-white px-2 py-1 rounded-md shadow-xs hover:bg-amber-600"
                        >
                            Raw Link
                        </a>
                    </div>
                </div>
            )}

            {/* Actual Document Image */}
            <img
                key={`${url}-${retryCount}`}
                src={url}
                alt={label}
                onLoad={() => setImgStatus('loaded')}
                onError={() => setImgStatus('error')}
                className={cn(
                    "w-full h-full object-cover transition-all duration-500 group-hover:scale-105",
                    imgStatus === 'loaded' ? "opacity-100" : "opacity-0"
                )}
            />

            {/* Hover Overlay when loaded */}
            {imgStatus === 'loaded' && (
                <>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent pointer-events-none" />
                    <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                        <div className="bg-white/95 backdrop-blur p-2.5 rounded-full text-gray-900 shadow-md transform scale-75 group-hover:scale-100 transition-transform">
                            <ZoomIn size={18} />
                        </div>
                    </div>
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
                        <span className="text-white text-[11px] font-extrabold truncate drop-shadow-sm">{label}</span>
                        <span className="text-[9px] font-bold text-emerald-300 bg-emerald-950/60 px-1.5 py-0.5 rounded backdrop-blur-xs border border-emerald-500/30">Verified</span>
                    </div>
                </>
            )}
        </div>
    );
};

export default DriverReview;



