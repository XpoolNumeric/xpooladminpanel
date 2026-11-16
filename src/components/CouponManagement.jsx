import React, { useEffect, useState, useMemo } from 'react';
import { supabase } from '../supabaseClient';
import { 
    Tag, Plus, Search, Filter, RefreshCw, Edit2, Trash2, CheckCircle2, 
    XCircle, Clock, Percent, IndianRupee, Copy, Check, Sparkles, 
    AlertCircle, Calendar, Hash, ArrowRight, ShieldCheck, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { motion, AnimatePresence } from 'framer-motion';
import Sidebar from './Sidebar';

const GlobalStyles = () => (
    <style>{`
      .inter-font { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  
      :root {
        --color-amber-500: #f59e0b;
        --color-amber-600: #d97706;
      }
  
      @keyframes shimmer {
        0%   { background-position: 200% center; }
        100% { background-position: -200% center; }
      }
      .cta-shimmer {
        background: linear-gradient(
          110deg,
          #f59e0b 0%, #fbbf24 30%,
          #d97706 50%, #fbbf24 70%,
          #f59e0b 100%
        );
        background-size: 200% auto;
        animation: shimmer 3s linear infinite;
        color: #0b132b !important;
        font-weight: 800 !important;
        border: none !important;
        box-shadow: 0 4px 20px rgba(245, 158, 11, 0.35);
        transition: all 0.2s ease;
      }
      .cta-shimmer:hover {
        filter: brightness(1.08);
        box-shadow: 0 8px 25px rgba(245, 158, 11, 0.45);
        transform: translateY(-1px);
      }
    `}</style>
);

const initialFormState = {
    code: '',
    title: '',
    description: '',
    discount_type: 'percentage',
    discount_value: '',
    min_fare: '0',
    max_discount: '',
    usage_limit: '',
    expires_at: '',
    is_active: true
};

export default function CouponManagement() {
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [coupons, setCoupons] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all'); // all, active, inactive
    const [typeFilter, setTypeFilter] = useState('all'); // all, percentage, fixed

    // Modal state
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingCoupon, setEditingCoupon] = useState(null);
    const [formData, setFormData] = useState(initialFormState);
    const [formSubmitting, setFormSubmitting] = useState(false);
    const [formErrors, setFormErrors] = useState({});

    // Delete modal
    const [deletingCoupon, setDeletingCoupon] = useState(null);
    const [isDeleting, setIsDeleting] = useState(false);

    // Copied feedback tracker
    const [copiedId, setCopiedId] = useState(null);

    useEffect(() => {
        fetchCoupons();
    }, []);

    const fetchCoupons = async () => {
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('coupons')
                .select('*')
                .order('created_at', { ascending: false });

            if (error) throw error;
            setCoupons(data || []);
        } catch (err) {
            console.error('[CouponManagement] Fetch error:', err);
            toast.error('Failed to load coupons');
        } finally {
            setLoading(false);
        }
    };

    const handleCopyCode = (code, id) => {
        navigator.clipboard.writeText(code);
        setCopiedId(id);
        toast.success(`Copied ${code} to clipboard`);
        setTimeout(() => setCopiedId(null), 2000);
    };

    const handleToggleActive = async (coupon) => {
        const nextState = !coupon.is_active;
        // Optimistic UI update
        setCoupons(prev => prev.map(c => c.id === coupon.id ? { ...c, is_active: nextState } : c));

        try {
            // First try direct table update
            const { error } = await supabase
                .from('coupons')
                .update({ is_active: nextState, updated_at: new Date().toISOString() })
                .eq('id', coupon.id);

            if (error) {
                // Fallback to RPC
                const { error: rpcErr } = await supabase.rpc('admin_toggle_coupon', {
                    p_id: coupon.id,
                    p_is_active: nextState
                });
                if (rpcErr) throw rpcErr;
            }

            toast.success(`Coupon ${coupon.code} ${nextState ? 'activated' : 'deactivated'}`);
        } catch (err) {
            console.error('Toggle error:', err);
            toast.error('Failed to update coupon status');
            // Revert
            setCoupons(prev => prev.map(c => c.id === coupon.id ? { ...c, is_active: coupon.is_active } : c));
        }
    };

    const openCreateModal = () => {
        setEditingCoupon(null);
        setFormData(initialFormState);
        setFormErrors({});
        setIsModalOpen(true);
    };

    const openEditModal = (coupon) => {
        setEditingCoupon(coupon);
        setFormData({
            code: coupon.code || '',
            title: coupon.title || '',
            description: coupon.description || '',
            discount_type: coupon.discount_type || 'percentage',
            discount_value: String(coupon.discount_value || ''),
            min_fare: String(coupon.min_fare || 0),
            max_discount: coupon.max_discount ? String(coupon.max_discount) : '',
            usage_limit: coupon.usage_limit ? String(coupon.usage_limit) : '',
            expires_at: coupon.expires_at ? new Date(coupon.expires_at).toISOString().slice(0, 16) : '',
            is_active: coupon.is_active !== false
        });
        setFormErrors({});
        setIsModalOpen(true);
    };

    const validateForm = () => {
        const errors = {};
        const cleanCode = formData.code.trim().toUpperCase();
        if (!cleanCode || cleanCode.length < 2) {
            errors.code = 'Code must be at least 2 characters';
        } else if (!/^[A-Z0-9_-]+$/.test(cleanCode)) {
            errors.code = 'Only letters, numbers, hyphens and underscores allowed';
        }

        const discVal = Number(formData.discount_value);
        if (isNaN(discVal) || discVal <= 0) {
            errors.discount_value = 'Discount value must be greater than 0';
        } else if (formData.discount_type === 'percentage' && discVal > 100) {
            errors.discount_value = 'Percentage discount cannot exceed 100%';
        }

        const minFare = Number(formData.min_fare);
        if (isNaN(minFare) || minFare < 0) {
            errors.min_fare = 'Minimum fare cannot be negative';
        }

        if (formData.discount_type === 'percentage' && formData.max_discount) {
            const maxDisc = Number(formData.max_discount);
            if (isNaN(maxDisc) || maxDisc <= 0) {
                errors.max_discount = 'Max discount must be greater than 0';
            }
        }

        if (formData.usage_limit) {
            const limit = Number(formData.usage_limit);
            if (isNaN(limit) || limit <= 0) {
                errors.usage_limit = 'Usage limit must be a positive integer';
            }
        }

        setFormErrors(errors);
        return Object.keys(errors).length === 0;
    };

    const handleFormSubmit = async (e) => {
        e.preventDefault();
        if (!validateForm()) return;

        setFormSubmitting(true);
        const cleanCode = formData.code.trim().toUpperCase();
        const payload = {
            code: cleanCode,
            title: formData.title.trim() || null,
            description: formData.description.trim() || null,
            discount_type: formData.discount_type,
            discount_value: Number(formData.discount_value),
            min_fare: Number(formData.min_fare || 0),
            max_discount: formData.discount_type === 'percentage' && formData.max_discount ? Number(formData.max_discount) : null,
            usage_limit: formData.usage_limit ? Number(formData.usage_limit) : null,
            expires_at: formData.expires_at ? new Date(formData.expires_at).toISOString() : null,
            is_active: formData.is_active,
            updated_at: new Date().toISOString()
        };

        try {
            if (editingCoupon) {
                // Update
                const { error } = await supabase
                    .from('coupons')
                    .update(payload)
                    .eq('id', editingCoupon.id);

                if (error) {
                    // Try RPC fallback
                    const { error: rpcErr } = await supabase.rpc('admin_update_coupon', {
                        p_id: editingCoupon.id,
                        p_code: payload.code,
                        p_title: payload.title,
                        p_description: payload.description,
                        p_discount_type: payload.discount_type,
                        p_discount_value: payload.discount_value,
                        p_min_fare: payload.min_fare,
                        p_max_discount: payload.max_discount,
                        p_usage_limit: payload.usage_limit,
                        p_expires_at: payload.expires_at,
                        p_is_active: payload.is_active
                    });
                    if (rpcErr) throw rpcErr;
                }

                toast.success(`Coupon ${cleanCode} updated successfully`);
            } else {
                // Create
                const { error } = await supabase
                    .from('coupons')
                    .insert([payload]);

                if (error) {
                    // Try RPC fallback
                    const { error: rpcErr } = await supabase.rpc('admin_create_coupon', {
                        p_code: payload.code,
                        p_title: payload.title,
                        p_description: payload.description,
                        p_discount_type: payload.discount_type,
                        p_discount_value: payload.discount_value,
                        p_min_fare: payload.min_fare,
                        p_max_discount: payload.max_discount,
                        p_usage_limit: payload.usage_limit,
                        p_expires_at: payload.expires_at,
                        p_is_active: payload.is_active
                    });
                    if (rpcErr) throw rpcErr;
                }

                toast.success(`Coupon ${cleanCode} created successfully`);
            }

            setIsModalOpen(false);
            fetchCoupons();
        } catch (err) {
            console.error('[CouponManagement] Submit error:', err);
            const msg = err.message?.includes('duplicate key') || err.message?.includes('already exists')
                ? `Coupon code ${cleanCode} already exists`
                : (err.message || 'Failed to save coupon');
            toast.error(msg);
        } finally {
            setFormSubmitting(false);
        }
    };

    const handleDeleteCoupon = async () => {
        if (!deletingCoupon) return;
        setIsDeleting(true);

        try {
            const { error } = await supabase
                .from('coupons')
                .delete()
                .eq('id', deletingCoupon.id);

            if (error) {
                const { error: rpcErr } = await supabase.rpc('admin_delete_coupon', {
                    p_id: deletingCoupon.id
                });
                if (rpcErr) throw rpcErr;
            }

            toast.success(`Coupon ${deletingCoupon.code} deleted`);
            setDeletingCoupon(null);
            fetchCoupons();
        } catch (err) {
            console.error('[CouponManagement] Delete error:', err);
            toast.error(err.message || 'Failed to delete coupon');
        } finally {
            setIsDeleting(false);
        }
    };

    // Filtered coupons
    const filteredCoupons = useMemo(() => {
        return coupons.filter(coupon => {
            const matchesSearch = 
                coupon.code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                coupon.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                coupon.description?.toLowerCase().includes(searchQuery.toLowerCase());

            const isExpired = coupon.expires_at && new Date(coupon.expires_at) < new Date();
            let matchesStatus = true;
            if (statusFilter === 'active') {
                matchesStatus = coupon.is_active && !isExpired;
            } else if (statusFilter === 'inactive') {
                matchesStatus = !coupon.is_active;
            } else if (statusFilter === 'expired') {
                matchesStatus = isExpired;
            }

            const matchesType = typeFilter === 'all' || coupon.discount_type === typeFilter;

            return matchesSearch && matchesStatus && matchesType;
        });
    }, [coupons, searchQuery, statusFilter, typeFilter]);

    // Overview Stats
    const stats = useMemo(() => {
        const total = coupons.length;
        const active = coupons.filter(c => c.is_active && (!c.expires_at || new Date(c.expires_at) >= new Date())).length;
        const totalUsed = coupons.reduce((sum, c) => sum + (Number(c.times_used) || 0), 0);
        const expired = coupons.filter(c => c.expires_at && new Date(c.expires_at) < new Date()).length;
        return { total, active, totalUsed, expired };
    }, [coupons]);

    return (
        <div className="dashboard-container bg-gray-50/50" style={{ minHeight: '100vh', position: 'relative', background: "linear-gradient(160deg, #fffbeb 0%, #fef9e7 45%, #fffdf5 100%)" }}>
            <GlobalStyles />
            <Sidebar isOpen={sidebarOpen} setIsOpen={setSidebarOpen} />

            <div className={`dashboard-content-wrapper relative z-10 h-full transition-all duration-300 pt-16 pb-10 ${sidebarOpen ? 'md:ml-64 lg:ml-72' : 'ml-0'}`}>
                <main className="dashboard-main max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full">

                    {/* Header */}
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 mb-8">
                        <div>
                            <div className="inline-flex flex-col mb-2">
                                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-gray-900 flex items-center gap-3">
                                    Coupons & <span className="text-amber-500">Offers</span>
                                </h1>
                                <div className="h-1 w-1/3 bg-amber-500 rounded-full mt-2" />
                            </div>
                            <p className="text-gray-500 font-medium">Create, monitor, and configure promotional campaigns and discount vouchers</p>
                        </div>

                        <div className="flex items-center gap-3 self-stretch sm:self-auto">
                            <button
                                onClick={fetchCoupons}
                                disabled={loading}
                                className="p-3 bg-white border border-gray-200 text-gray-700 hover:text-amber-600 hover:border-amber-300 rounded-2xl shadow-sm transition-all active:scale-95 flex items-center justify-center"
                                title="Refresh Coupons"
                            >
                                <RefreshCw size={18} className={loading ? 'animate-spin text-amber-500' : ''} />
                            </button>

                            <button
                                onClick={openCreateModal}
                                className="cta-shimmer px-5 py-3 rounded-2xl flex items-center gap-2 text-sm font-bold shadow-md cursor-pointer"
                            >
                                <Plus size={18} strokeWidth={2.5} />
                                <span>Create Coupon</span>
                            </button>
                        </div>
                    </div>

                    {/* Stats Grid */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 mb-8">
                        <div className="bg-white p-5 rounded-3xl border border-amber-100 shadow-sm flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 flex-shrink-0">
                                <Tag size={22} />
                            </div>
                            <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Total Codes</span>
                                <span className="text-2xl font-black text-gray-900">{stats.total}</span>
                            </div>
                        </div>

                        <div className="bg-white p-5 rounded-3xl border border-emerald-100 shadow-sm flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 flex-shrink-0">
                                <Sparkles size={22} />
                            </div>
                            <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Active Offers</span>
                                <span className="text-2xl font-black text-emerald-600">{stats.active}</span>
                            </div>
                        </div>

                        <div className="bg-white p-5 rounded-3xl border border-blue-100 shadow-sm flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 flex-shrink-0">
                                <CheckCircle2 size={22} />
                            </div>
                            <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Total Redemptions</span>
                                <span className="text-2xl font-black text-blue-600">{stats.totalUsed}</span>
                            </div>
                        </div>

                        <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-500 flex-shrink-0">
                                <Clock size={22} />
                            </div>
                            <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Expired Codes</span>
                                <span className="text-2xl font-black text-gray-600">{stats.expired}</span>
                            </div>
                        </div>
                    </div>

                    {/* Filter Bar */}
                    <div className="bg-white rounded-3xl border border-amber-100/80 shadow-sm p-4 sm:p-5 mb-8">
                        <div className="flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between">
                            {/* Search */}
                            <div className="relative flex-1">
                                <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                                <input
                                    type="text"
                                    placeholder="Search by code, title, or description..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full pl-11 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-semibold text-gray-800 placeholder-gray-400 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 outline-none transition-all"
                                />
                                {searchQuery && (
                                    <button
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600"
                                    >
                                        <X size={16} />
                                    </button>
                                )}
                            </div>

                            {/* Status Filter */}
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-gray-400 mr-1 hidden sm:inline">Status:</span>
                                {['all', 'active', 'inactive', 'expired'].map(filter => (
                                    <button
                                        key={filter}
                                        onClick={() => setStatusFilter(filter)}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-bold capitalize transition-all ${
                                            statusFilter === filter
                                                ? 'bg-amber-500 text-slate-950 shadow-sm'
                                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                        }`}
                                    >
                                        {filter}
                                    </button>
                                ))}
                            </div>

                            {/* Type Filter */}
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-gray-400 mr-1 hidden sm:inline">Type:</span>
                                {[
                                    { key: 'all', label: 'All' },
                                    { key: 'percentage', label: 'Percent %' },
                                    { key: 'fixed', label: 'Flat ₹' }
                                ].map(t => (
                                    <button
                                        key={t.key}
                                        onClick={() => setTypeFilter(t.key)}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                                            typeFilter === t.key
                                                ? 'bg-slate-900 text-white shadow-sm'
                                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                        }`}
                                    >
                                        {t.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Coupons List / Cards */}
                    {loading ? (
                        <div className="bg-white rounded-3xl border border-gray-100 p-16 text-center shadow-sm">
                            <RefreshCw size={36} className="animate-spin text-amber-500 mx-auto mb-4" />
                            <p className="text-gray-500 font-semibold text-sm">Loading coupons and promotional offers...</p>
                        </div>
                    ) : filteredCoupons.length === 0 ? (
                        <div className="bg-white rounded-3xl border border-amber-100 p-12 text-center shadow-sm max-w-lg mx-auto">
                            <div className="w-16 h-16 rounded-3xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-500 mx-auto mb-4">
                                <Tag size={28} />
                            </div>
                            <h3 className="text-lg font-bold text-gray-900 mb-1">No coupons found</h3>
                            <p className="text-sm text-gray-500 mb-6">
                                {searchQuery || statusFilter !== 'all' || typeFilter !== 'all'
                                    ? 'No coupons matched your filter criteria.'
                                    : 'Get started by creating your first promotional coupon for riders.'}
                            </p>
                            <button
                                onClick={openCreateModal}
                                className="cta-shimmer px-6 py-3 rounded-2xl text-sm font-bold shadow-md cursor-pointer inline-flex items-center gap-2"
                            >
                                <Plus size={16} />
                                <span>Create Coupon</span>
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {filteredCoupons.map((coupon) => {
                                const isExpired = coupon.expires_at && new Date(coupon.expires_at) < new Date();
                                const isPercentage = coupon.discount_type === 'percentage';

                                return (
                                    <div
                                        key={coupon.id}
                                        className={`bg-white rounded-3xl border transition-all duration-200 shadow-sm hover:shadow-md flex flex-col justify-between overflow-hidden relative ${
                                            !coupon.is_active || isExpired
                                                ? 'border-gray-200 opacity-75'
                                                : 'border-amber-200/70 hover:border-amber-400'
                                        }`}
                                    >
                                        {/* Top Accent Strip */}
                                        <div className={`h-2 w-full ${coupon.is_active && !isExpired ? 'bg-gradient-to-r from-amber-400 to-amber-500' : 'bg-gray-300'}`} />

                                        <div className="p-6 flex-1 flex flex-col justify-between">
                                            {/* Code & Badges */}
                                            <div>
                                                <div className="flex items-start justify-between gap-3 mb-3">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="font-mono text-xl font-black tracking-wider text-slate-900 bg-amber-50 px-3 py-1 rounded-xl border border-amber-200 flex items-center gap-1.5">
                                                            <Tag size={16} className="text-amber-500" />
                                                            {coupon.code}
                                                        </span>
                                                        <button
                                                            onClick={() => handleCopyCode(coupon.code, coupon.id)}
                                                            className="p-1.5 text-gray-400 hover:text-amber-600 rounded-lg hover:bg-amber-50 transition-colors"
                                                            title="Copy code"
                                                        >
                                                            {copiedId === coupon.id ? <Check size={16} className="text-emerald-500" /> : <Copy size={16} />}
                                                        </button>
                                                    </div>

                                                    <div className="flex items-center gap-1.5">
                                                        {isExpired ? (
                                                            <span className="text-[11px] font-bold px-2.5 py-1 bg-red-50 text-red-600 border border-red-200 rounded-full">
                                                                Expired
                                                            </span>
                                                        ) : coupon.is_active ? (
                                                            <span className="text-[11px] font-bold px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full flex items-center gap-1">
                                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                                                Active
                                                            </span>
                                                        ) : (
                                                            <span className="text-[11px] font-bold px-2.5 py-1 bg-gray-100 text-gray-600 border border-gray-200 rounded-full">
                                                                Disabled
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Title & Description */}
                                                <h4 className="font-extrabold text-gray-900 text-base mb-1">
                                                    {coupon.title || 'Promotional Offer'}
                                                </h4>
                                                {coupon.description && (
                                                    <p className="text-xs text-gray-500 mb-4 line-clamp-2 leading-relaxed">
                                                        {coupon.description}
                                                    </p>
                                                )}

                                                {/* Key Offer Details Pills */}
                                                <div className="space-y-2 py-3 my-2 border-y border-gray-100 text-xs">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-gray-500 font-medium flex items-center gap-1.5">
                                                            {isPercentage ? <Percent size={14} className="text-amber-500" /> : <IndianRupee size={14} className="text-amber-500" />}
                                                            Discount Rate
                                                        </span>
                                                        <span className="font-extrabold text-gray-900">
                                                            {isPercentage
                                                                ? `${coupon.discount_value}% OFF ${coupon.max_discount ? `(Max ₹${coupon.max_discount})` : ''}`
                                                                : `Flat ₹${coupon.discount_value} OFF`}
                                                        </span>
                                                    </div>

                                                    <div className="flex items-center justify-between">
                                                        <span className="text-gray-500 font-medium flex items-center gap-1.5">
                                                            <ShieldCheck size={14} className="text-blue-500" />
                                                            Min Ride Fare
                                                        </span>
                                                        <span className="font-bold text-gray-800">
                                                            {Number(coupon.min_fare) > 0 ? `₹${coupon.min_fare}` : 'No Minimum'}
                                                        </span>
                                                    </div>

                                                    <div className="flex items-center justify-between">
                                                        <span className="text-gray-500 font-medium flex items-center gap-1.5">
                                                            <Hash size={14} className="text-purple-500" />
                                                            Redemptions
                                                        </span>
                                                        <span className="font-bold text-gray-800">
                                                            {coupon.times_used || 0} {coupon.usage_limit ? `/ ${coupon.usage_limit}` : 'used'}
                                                        </span>
                                                    </div>

                                                    {coupon.expires_at && (
                                                        <div className="flex items-center justify-between">
                                                            <span className="text-gray-500 font-medium flex items-center gap-1.5">
                                                                <Calendar size={14} className="text-rose-500" />
                                                                Valid Until
                                                            </span>
                                                            <span className={`font-bold ${isExpired ? 'text-red-500' : 'text-gray-800'}`}>
                                                                {new Date(coupon.expires_at).toLocaleDateString('en-IN', {
                                                                    day: 'numeric',
                                                                    month: 'short',
                                                                    year: 'numeric'
                                                                })}
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Bottom Actions */}
                                            <div className="pt-3 flex items-center justify-between gap-2">
                                                {/* Active Toggle Switch */}
                                                <button
                                                    onClick={() => handleToggleActive(coupon)}
                                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                                        coupon.is_active
                                                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                                    }`}
                                                >
                                                    {coupon.is_active ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                                                    <span>{coupon.is_active ? 'Enabled' : 'Disabled'}</span>
                                                </button>

                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        onClick={() => openEditModal(coupon)}
                                                        className="p-2 text-gray-500 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-all"
                                                        title="Edit coupon"
                                                    >
                                                        <Edit2 size={16} />
                                                    </button>
                                                    <button
                                                        onClick={() => setDeletingCoupon(coupon)}
                                                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all"
                                                        title="Delete coupon"
                                                    >
                                                        <Trash2 size={16} />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </main>
            </div>

            {/* Create / Edit Modal */}
            <AnimatePresence>
                {isModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-y-auto">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 15 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 15 }}
                            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-gray-100 overflow-hidden my-8"
                        >
                            {/* Modal Header */}
                            <div className="px-6 py-5 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100 flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center shadow-md">
                                        <Tag size={20} />
                                    </div>
                                    <div>
                                        <h3 className="font-extrabold text-lg text-gray-900">
                                            {editingCoupon ? 'Edit Coupon' : 'Create New Coupon'}
                                        </h3>
                                        <p className="text-xs text-gray-500 font-medium">Configure discount rule and eligibility</p>
                                    </div>
                                </div>
                                <button
                                    onClick={() => setIsModalOpen(false)}
                                    className="p-2 text-gray-400 hover:text-gray-600 hover:bg-white/80 rounded-xl transition-all"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Modal Form */}
                            <form onSubmit={handleFormSubmit} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
                                {/* Code Input */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                        Coupon Code <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g. FESTIVAL50"
                                        value={formData.code}
                                        onChange={(e) => setFormData(prev => ({ ...prev, code: e.target.value.toUpperCase() }))}
                                        className={`w-full px-4 py-2.5 rounded-2xl border text-sm font-bold uppercase tracking-wider outline-none transition-all ${
                                            formErrors.code
                                                ? 'border-red-400 bg-red-50/50 text-red-900'
                                                : 'border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                                        }`}
                                    />
                                    {formErrors.code && (
                                        <p className="text-xs font-semibold text-red-500 mt-1 flex items-center gap-1">
                                            <AlertCircle size={12} /> {formErrors.code}
                                        </p>
                                    )}
                                </div>

                                {/* Title & Description */}
                                <div className="grid grid-cols-1 gap-3">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                            Offer Title
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="e.g. Weekend Mega Saver"
                                            value={formData.title}
                                            onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                                            className="w-full px-4 py-2.5 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-sm font-semibold outline-none transition-all"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                            Description
                                        </label>
                                        <textarea
                                            rows={2}
                                            placeholder="e.g. 20% discount on all pool rides above ₹100"
                                            value={formData.description}
                                            onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                                            className="w-full px-4 py-2 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-xs font-medium outline-none transition-all resize-none"
                                        />
                                    </div>
                                </div>

                                {/* Discount Type Toggle */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                        Discount Type <span className="text-red-500">*</span>
                                    </label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <button
                                            type="button"
                                            onClick={() => setFormData(prev => ({ ...prev, discount_type: 'percentage' }))}
                                            className={`p-3 rounded-2xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-all ${
                                                formData.discount_type === 'percentage'
                                                    ? 'border-amber-500 bg-amber-50 text-amber-900 shadow-sm'
                                                    : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'
                                            }`}
                                        >
                                            <Percent size={15} />
                                            <span>Percentage (%)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setFormData(prev => ({ ...prev, discount_type: 'fixed' }))}
                                            className={`p-3 rounded-2xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-all ${
                                                formData.discount_type === 'fixed'
                                                    ? 'border-amber-500 bg-amber-50 text-amber-900 shadow-sm'
                                                    : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'
                                            }`}
                                        >
                                            <IndianRupee size={15} />
                                            <span>Flat Amount (₹)</span>
                                        </button>
                                    </div>
                                </div>

                                {/* Discount Value & Max Discount */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                            {formData.discount_type === 'percentage' ? 'Discount %' : 'Flat ₹ OFF'} <span className="text-red-500">*</span>
                                        </label>
                                        <input
                                            type="number"
                                            step="any"
                                            placeholder={formData.discount_type === 'percentage' ? '15' : '50'}
                                            value={formData.discount_value}
                                            onChange={(e) => setFormData(prev => ({ ...prev, discount_value: e.target.value }))}
                                            className={`w-full px-4 py-2.5 rounded-2xl border text-sm font-bold outline-none transition-all ${
                                                formErrors.discount_value
                                                    ? 'border-red-400 bg-red-50/50 text-red-900'
                                                    : 'border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                                            }`}
                                        />
                                        {formErrors.discount_value && (
                                            <p className="text-xs font-semibold text-red-500 mt-1 flex items-center gap-1">
                                                <AlertCircle size={12} /> {formErrors.discount_value}
                                            </p>
                                        )}
                                    </div>

                                    {formData.discount_type === 'percentage' && (
                                        <div>
                                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                                Max Discount Cap (₹)
                                            </label>
                                            <input
                                                type="number"
                                                placeholder="e.g. 100"
                                                value={formData.max_discount}
                                                onChange={(e) => setFormData(prev => ({ ...prev, max_discount: e.target.value }))}
                                                className="w-full px-4 py-2.5 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-sm font-bold outline-none transition-all"
                                            />
                                        </div>
                                    )}
                                </div>

                                {/* Min Fare & Usage Limit */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                            Min Ride Fare (₹)
                                        </label>
                                        <input
                                            type="number"
                                            placeholder="0"
                                            value={formData.min_fare}
                                            onChange={(e) => setFormData(prev => ({ ...prev, min_fare: e.target.value }))}
                                            className="w-full px-4 py-2.5 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-sm font-bold outline-none transition-all"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                            Usage Limit (Times)
                                        </label>
                                        <input
                                            type="number"
                                            placeholder="Unlimited"
                                            value={formData.usage_limit}
                                            onChange={(e) => setFormData(prev => ({ ...prev, usage_limit: e.target.value }))}
                                            className="w-full px-4 py-2.5 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-sm font-bold outline-none transition-all"
                                        />
                                    </div>
                                </div>

                                {/* Expiration Date */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                        Expiration Date & Time (Optional)
                                    </label>
                                    <input
                                        type="datetime-local"
                                        value={formData.expires_at}
                                        onChange={(e) => setFormData(prev => ({ ...prev, expires_at: e.target.value }))}
                                        className="w-full px-4 py-2.5 rounded-2xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-xs font-bold outline-none transition-all"
                                    />
                                </div>

                                {/* Is Active Checkbox */}
                                <div className="flex items-center gap-3 pt-2">
                                    <input
                                        type="checkbox"
                                        id="is_active_toggle"
                                        checked={formData.is_active}
                                        onChange={(e) => setFormData(prev => ({ ...prev, is_active: e.target.checked }))}
                                        className="w-4 h-4 text-amber-500 rounded border-gray-300 focus:ring-amber-400"
                                    />
                                    <label htmlFor="is_active_toggle" className="text-xs font-bold text-gray-800 cursor-pointer">
                                        Coupon is active and available for riders immediately
                                    </label>
                                </div>

                                {/* Submit & Cancel Buttons */}
                                <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                                    <button
                                        type="button"
                                        onClick={() => setIsModalOpen(false)}
                                        className="px-5 py-2.5 rounded-2xl border border-gray-200 text-gray-600 font-bold text-sm hover:bg-gray-100 transition-all"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={formSubmitting}
                                        className="cta-shimmer px-6 py-2.5 rounded-2xl text-sm font-bold shadow-md cursor-pointer flex items-center gap-2"
                                    >
                                        {formSubmitting ? (
                                            <>
                                                <RefreshCw size={15} className="animate-spin" />
                                                <span>Saving...</span>
                                            </>
                                        ) : (
                                            <span>{editingCoupon ? 'Update Coupon' : 'Create Coupon'}</span>
                                        )}
                                    </button>
                                </div>
                            </form>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* Delete Confirmation Modal */}
            <AnimatePresence>
                {deletingCoupon && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-6 text-center border border-gray-100"
                        >
                            <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 text-red-500 flex items-center justify-center mx-auto mb-4">
                                <Trash2 size={24} />
                            </div>
                            <h3 className="font-extrabold text-lg text-gray-900 mb-1">Delete Coupon?</h3>
                            <p className="text-xs text-gray-500 mb-6 leading-relaxed">
                                Are you sure you want to delete <strong className="text-gray-900 font-mono">{deletingCoupon.code}</strong>? Riders will no longer be able to use this promo code.
                            </p>
                            <div className="grid grid-cols-2 gap-3">
                                <button
                                    onClick={() => setDeletingCoupon(null)}
                                    disabled={isDeleting}
                                    className="px-4 py-2.5 rounded-2xl border border-gray-200 text-gray-700 font-bold text-sm hover:bg-gray-50 transition-all"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleDeleteCoupon}
                                    disabled={isDeleting}
                                    className="px-4 py-2.5 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2"
                                >
                                    {isDeleting ? <RefreshCw size={14} className="animate-spin" /> : 'Delete'}
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
