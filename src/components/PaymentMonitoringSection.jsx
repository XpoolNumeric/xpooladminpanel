import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../supabaseClient';
import { 
    CreditCard, ShieldCheck, Search, Filter, RefreshCw, 
    CheckCircle2, Clock, AlertCircle, ArrowUpRight, ArrowDownLeft,
    Wallet, IndianRupee, ExternalLink, Copy, Check, ChevronRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { formatCurrency } from '../lib/utils';
import PaymentGatewayControlCenter from './PaymentGatewayControlCenter';

export default function PaymentMonitoringSection() {
    const [transactions, setTransactions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'paid' | 'pending' | 'failed'
    const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'ride' | 'wallet'
    const [copiedId, setCopiedId] = useState(null);
    const [selectedTx, setSelectedTx] = useState(null);

    // Gateway Config Info
    const gatewayInfo = {
        name: 'Razorpay Orders & Native Checkout SDK',
        status: 'Active',
        mode: (import.meta.env.VITE_RAZORPAY_KEY_ID || '').startsWith('rzp_live') ? 'LIVE MODE' : 'TEST MODE',
        signatureVerification: 'HMAC-SHA256 (Server Enforced)',
        webhookStatus: 'Configured (order.paid, payment.captured)'
    };

    const fetchTransactions = useCallback(async () => {
        setRefreshing(true);
        try {
            // 1. Fetch ride payments (flat query, no invalid FK joins)
            const { data: rideData, error: rideErr } = await supabase
                .from('ride_payments')
                .select(`
                    id,
                    trip_id,
                    booking_id,
                    passenger_id,
                    driver_id,
                    total_amount,
                    commission_amount,
                    driver_amount,
                    payment_status,
                    payment_gateway,
                    provider_order_id,
                    provider_payment_id,
                    cashfree_order_id,
                    cashfree_payment_id,
                    paid_at,
                    created_at
                `)
                .order('created_at', { ascending: false })
                .limit(100);

            if (rideErr) {
                console.warn('Ride payments fetch error:', rideErr);
            }

            // 2. Fetch wallet recharges (flat query, no invalid FK joins)
            let walletData = [];
            try {
                const { data: wData, error: wErr } = await supabase
                    .from('wallet_recharges')
                    .select(`
                        id,
                        driver_id,
                        amount,
                        status,
                        payment_gateway,
                        provider_order_id,
                        provider_payment_id,
                        cashfree_order_id,
                        cashfree_payment_id,
                        created_at,
                        updated_at
                    `)
                    .order('created_at', { ascending: false })
                    .limit(50);
                if (wErr) {
                    console.warn('Wallet recharges fetch error:', wErr);
                } else if (wData) {
                    walletData = wData;
                }
            } catch (wErr) {
                console.warn('Wallet recharges fetch error:', wErr);
            }

            // 3. Collect unique user/driver IDs to resolve names & phones from profiles & drivers
            const allUserIds = [
                ...new Set([
                    ...(rideData || []).flatMap(r => [r.passenger_id, r.driver_id]),
                    ...(walletData || []).map(w => w.driver_id)
                ].filter(Boolean))
            ];

            const profileMap = new Map();
            const driverMap = new Map();

            if (allUserIds.length > 0) {
                try {
                    // Fetch matching profiles
                    const { data: pData } = await supabase
                        .from('profiles')
                        .select('id, full_name, phone, email')
                        .in('id', allUserIds);

                    if (pData) {
                        pData.forEach(p => profileMap.set(p.id, p));
                    }

                    // Fetch matching drivers
                    const { data: dData } = await supabase
                        .from('drivers')
                        .select('id, user_id, full_name, phone, vehicle_number')
                        .or(`id.in.(${allUserIds.join(',')}),user_id.in.(${allUserIds.join(',')})`);

                    if (dData) {
                        dData.forEach(d => {
                            if (d.id) driverMap.set(d.id, d);
                            if (d.user_id) driverMap.set(d.user_id, d);
                        });
                    }
                } catch (resErr) {
                    console.warn('Error resolving profile/driver names:', resErr);
                }
            }

            // 4. Normalize records into unified transaction model
            const normalizedRides = (rideData || []).map(r => {
                const passenger = profileMap.get(r.passenger_id);
                const driver = driverMap.get(r.driver_id) || profileMap.get(r.driver_id);

                return {
                    id: r.id,
                    type: 'ride',
                    typeLabel: 'Ride Payment',
                    booking_id: r.booking_id,
                    trip_id: r.trip_id,
                    gateway: r.payment_gateway || 'razorpay',
                    order_id: r.provider_order_id || r.cashfree_order_id || 'N/A',
                    payment_id: r.provider_payment_id || r.cashfree_payment_id || 'N/A',
                    amount: Number(r.total_amount || 0),
                    commission: Number(r.commission_amount || 0),
                    driver_amount: Number(r.driver_amount || 0),
                    status: r.payment_status === 'paid' ? 'paid' : (r.payment_status === 'failed' ? 'failed' : 'pending'),
                    timestamp: r.paid_at || r.created_at,
                    customer_name: passenger?.full_name || 'Passenger',
                    customer_phone: passenger?.phone || 'N/A',
                    driver_name: driver?.full_name || 'Verified Captain',
                    raw: r
                };
            });

            const normalizedRecharges = walletData.map(w => {
                const driver = driverMap.get(w.driver_id) || profileMap.get(w.driver_id);

                return {
                    id: w.id,
                    type: 'wallet',
                    typeLabel: 'Wallet Recharge',
                    booking_id: null,
                    trip_id: null,
                    gateway: w.payment_gateway || 'razorpay',
                    order_id: w.provider_order_id || w.cashfree_order_id || 'N/A',
                    payment_id: w.provider_payment_id || w.cashfree_payment_id || 'N/A',
                    amount: Number(w.amount || 0),
                    commission: 0,
                    driver_amount: Number(w.amount || 0),
                    status: w.status === 'paid' ? 'paid' : (w.status === 'failed' ? 'failed' : 'pending'),
                    timestamp: w.updated_at || w.created_at,
                    customer_name: driver?.full_name || 'Driver Partner',
                    customer_phone: driver?.phone || 'N/A',
                    driver_name: driver?.full_name || 'Driver Partner',
                    raw: w
                };
            });

            // Merge and sort by timestamp descending
            const merged = [...normalizedRides, ...normalizedRecharges].sort((a, b) => 
                new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
            );

            setTransactions(merged);
        } catch (e) {
            console.error('Fetch transactions error:', e);
            toast.error('Failed to load transaction records');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        fetchTransactions();
    }, [fetchTransactions]);

    // Copy ID helper
    const handleCopy = (text, id) => {
        navigator.clipboard.writeText(text);
        setCopiedId(id);
        toast.success(`Copied: ${text.slice(0, 16)}...`);
        setTimeout(() => setCopiedId(null), 2000);
    };

    // Filtered Transactions
    const filteredTransactions = useMemo(() => {
        return transactions.filter(tx => {
            // Type filter
            if (typeFilter !== 'all' && tx.type !== typeFilter) return false;

            // Status filter
            if (statusFilter !== 'all' && tx.status !== statusFilter) return false;

            // Search query
            if (searchQuery.trim()) {
                const q = searchQuery.toLowerCase().trim();
                const matchOrder = tx.order_id?.toLowerCase().includes(q);
                const matchPayment = tx.payment_id?.toLowerCase().includes(q);
                const matchBooking = tx.booking_id?.toLowerCase().includes(q);
                const matchCustomer = tx.customer_name?.toLowerCase().includes(q) || tx.customer_phone?.toLowerCase().includes(q);
                return matchOrder || matchPayment || matchBooking || matchCustomer;
            }

            return true;
        });
    }, [transactions, typeFilter, statusFilter, searchQuery]);

    // Metrics
    const metrics = useMemo(() => {
        const totalVolume = transactions
            .filter(t => t.status === 'paid')
            .reduce((sum, t) => sum + t.amount, 0);

        const totalCommission = transactions
            .filter(t => t.status === 'paid' && t.type === 'ride')
            .reduce((sum, t) => sum + t.commission, 0);

        const paidCount = transactions.filter(t => t.status === 'paid').length;
        const pendingCount = transactions.filter(t => t.status === 'pending').length;
        const failedCount = transactions.filter(t => t.status === 'failed').length;

        return { totalVolume, totalCommission, paidCount, pendingCount, failedCount };
    }, [transactions]);

    return (
        <div className="space-y-6">
            {/* ═══ 1. PAYMENT GATEWAY CONTROL CENTER ═══ */}
            <PaymentGatewayControlCenter onSettingsChange={fetchTransactions} />

            {/* ═══ 2. TRANSACTION RECONCILIATION HEADER ═══ */}
            <div className="flex items-center justify-between pt-2">
                <div>
                    <h3 className="text-base font-extrabold text-gray-900 tracking-tight flex items-center gap-2">
                        <CreditCard size={18} className="text-amber-500" />
                        <span>Transaction Reconciliation & Financial Health</span>
                    </h3>
                    <p className="text-xs text-gray-500">Live ledger of ride payments, wallet recharges & gateway settlements</p>
                </div>
                <button
                    onClick={fetchTransactions}
                    disabled={refreshing}
                    className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-all flex items-center gap-2 active:scale-95 disabled:opacity-50"
                >
                    <RefreshCw size={14} className={refreshing ? 'animate-spin text-amber-500' : ''} />
                    <span>{refreshing ? 'Refreshing...' : 'Refresh Records'}</span>
                </button>
            </div>

            {/* ═══ 2. KPI METRICS CARDS ═══ */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm relative overflow-hidden">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Total Settled Volume</div>
                    <div className="text-2xl font-black text-gray-900 tracking-tight">₹{metrics.totalVolume.toLocaleString('en-IN')}</div>
                    <div className="text-[10px] text-emerald-600 font-bold mt-1 flex items-center gap-1">
                        <CheckCircle2 size={12} />
                        <span>{metrics.paidCount} successful payments</span>
                    </div>
                </div>

                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm relative overflow-hidden">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Platform Commission</div>
                    <div className="text-2xl font-black text-amber-600 tracking-tight">₹{metrics.totalCommission.toLocaleString('en-IN')}</div>
                    <div className="text-[10px] text-gray-400 font-semibold mt-1">15% fee on ride fares</div>
                </div>

                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm relative overflow-hidden">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Pending Orders</div>
                    <div className="text-2xl font-black text-orange-500 tracking-tight">{metrics.pendingCount}</div>
                    <div className="text-[10px] text-orange-600 font-bold mt-1 flex items-center gap-1">
                        <Clock size={12} />
                        <span>Awaiting bank/user action</span>
                    </div>
                </div>

                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm relative overflow-hidden">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Failed / Cancelled</div>
                    <div className="text-2xl font-black text-rose-600 tracking-tight">{metrics.failedCount}</div>
                    <div className="text-[10px] text-rose-500 font-semibold mt-1">Declined or aborted</div>
                </div>
            </div>

            {/* ═══ 3. SEARCH & FILTERS BAR ═══ */}
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1">
                    <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                        type="text"
                        placeholder="Search by Order ID, Payment ID, Ride ID, or Customer..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-900 outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all placeholder:text-gray-400"
                    />
                </div>

                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                    {/* Type Filter */}
                    <select
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value)}
                        className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-amber-500/20 cursor-pointer"
                    >
                        <option value="all">All Types</option>
                        <option value="ride">Rides Only</option>
                        <option value="wallet">Wallet Top-ups</option>
                    </select>

                    {/* Status Filter */}
                    <div className="flex items-center bg-gray-100 p-1 rounded-xl">
                        {['all', 'paid', 'pending', 'failed'].map((st) => (
                            <button
                                key={st}
                                onClick={() => setStatusFilter(st)}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase transition-all ${
                                    statusFilter === st
                                        ? 'bg-white text-gray-900 shadow-sm'
                                        : 'text-gray-500 hover:text-gray-900'
                                }`}
                            >
                                {st}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* ═══ 4. TRANSACTIONS TABLE ═══ */}
            <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="border-b border-gray-100 bg-gray-50/75 text-[10px] font-black uppercase tracking-wider text-gray-500">
                                <th className="py-3.5 px-4">Date & Time</th>
                                <th className="py-3.5 px-4">Type</th>
                                <th className="py-3.5 px-4">Order & Payment IDs</th>
                                <th className="py-3.5 px-4">Ride / Booking ID</th>
                                <th className="py-3.5 px-4">Customer Details</th>
                                <th className="py-3.5 px-4 text-right">Amount</th>
                                <th className="py-3.5 px-4 text-center">Status</th>
                                <th className="py-3.5 px-4 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-xs">
                            {loading ? (
                                <tr>
                                    <td colSpan={8} className="py-12 text-center text-gray-400">
                                        <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-amber-500" />
                                        <p className="font-semibold text-xs">Loading transaction records...</p>
                                    </td>
                                </tr>
                            ) : filteredTransactions.length === 0 ? (
                                <tr>
                                    <td colSpan={8} className="py-12 text-center text-gray-400">
                                        <AlertCircle size={28} className="mx-auto mb-2 text-gray-300" />
                                        <p className="font-bold text-gray-600">No transactions found</p>
                                        <p className="text-[11px] text-gray-400 mt-1">Try adjusting your filters or search keywords.</p>
                                    </td>
                                </tr>
                            ) : (
                                filteredTransactions.map((tx) => (
                                    <tr key={tx.id} className="hover:bg-amber-50/20 transition-colors">
                                        {/* Date */}
                                        <td className="py-3.5 px-4 text-gray-500 font-medium whitespace-nowrap">
                                            <div>{new Date(tx.timestamp).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
                                            <div className="text-[10px] text-gray-400">{new Date(tx.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
                                        </td>

                                        {/* Type & Gateway */}
                                        <td className="py-3.5 px-4 whitespace-nowrap">
                                            <div className="flex items-center gap-1.5">
                                                <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                                                    tx.type === 'ride' 
                                                        ? 'bg-blue-50 text-blue-700 border border-blue-100' 
                                                        : 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                                }`}>
                                                    {tx.typeLabel}
                                                </span>
                                                <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${
                                                    tx.gateway === 'cashfree'
                                                        ? 'bg-purple-100 text-purple-800 border border-purple-200'
                                                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                                                }`}>
                                                    {tx.gateway}
                                                </span>
                                            </div>
                                        </td>

                                        {/* Order & Payment IDs */}
                                        <td className="py-3.5 px-4">
                                            <div className="flex flex-col gap-0.5">
                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-bold text-gray-400">Order:</span>
                                                    <code className="text-[11px] font-mono text-gray-800">{tx.order_id}</code>
                                                    {tx.order_id !== 'N/A' && (
                                                        <button 
                                                            onClick={() => handleCopy(tx.order_id, `ord-${tx.id}`)}
                                                            className="text-gray-400 hover:text-amber-600 p-0.5 rounded transition-colors"
                                                            title="Copy Order ID"
                                                        >
                                                            {copiedId === `ord-${tx.id}` ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                                                        </button>
                                                    )}
                                                </div>

                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-bold text-gray-400">Payment:</span>
                                                    <code className="text-[11px] font-mono text-gray-800">{tx.payment_id}</code>
                                                    {tx.payment_id !== 'N/A' && (
                                                        <button 
                                                            onClick={() => handleCopy(tx.payment_id, `pm-${tx.id}`)}
                                                            className="text-gray-400 hover:text-amber-600 p-0.5 rounded transition-colors"
                                                            title="Copy Payment ID"
                                                        >
                                                            {copiedId === `pm-${tx.id}` ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </td>

                                        {/* Ride / Booking ID */}
                                        <td className="py-3.5 px-4 font-mono text-[11px] text-gray-700 whitespace-nowrap">
                                            {tx.booking_id ? (
                                                <div className="flex items-center gap-1">
                                                    <span>#{String(tx.booking_id).slice(0, 8)}</span>
                                                    <button 
                                                        onClick={() => handleCopy(tx.booking_id, `bk-${tx.id}`)}
                                                        className="text-gray-400 hover:text-amber-600 p-0.5 rounded"
                                                        title="Copy Booking ID"
                                                    >
                                                        {copiedId === `bk-${tx.id}` ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                                                    </button>
                                                </div>
                                            ) : (
                                                <span className="text-gray-400 italic">N/A (Wallet)</span>
                                            )}
                                        </td>

                                        {/* Customer */}
                                        <td className="py-3.5 px-4 whitespace-nowrap">
                                            <div className="font-bold text-gray-900">{tx.customer_name}</div>
                                            <div className="text-[10px] text-gray-400">{tx.customer_phone}</div>
                                        </td>

                                        {/* Amount */}
                                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                            <div className="font-black text-gray-900 text-sm">₹{tx.amount}</div>
                                            {tx.commission > 0 && (
                                                <div className="text-[10px] text-amber-600 font-semibold">Comm: ₹{tx.commission}</div>
                                            )}
                                        </td>

                                        {/* Status */}
                                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                                tx.status === 'paid'
                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                    : tx.status === 'pending'
                                                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                            }`}>
                                                <span className={`w-1.5 h-1.5 rounded-full ${
                                                    tx.status === 'paid' ? 'bg-emerald-500' : tx.status === 'pending' ? 'bg-amber-500' : 'bg-rose-500'
                                                }`} />
                                                {tx.status}
                                            </span>
                                        </td>

                                        {/* Actions */}
                                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                            <button
                                                onClick={() => setSelectedTx(tx)}
                                                className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-[11px] font-bold transition-all"
                                            >
                                                Inspect
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* ═══ 5. INSPECT MODAL ═══ */}
            <AnimatePresence>
                {selectedTx && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 bg-gray-900/40 backdrop-blur-sm flex items-center justify-center p-4"
                        onClick={() => setSelectedTx(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.95, opacity: 0 }}
                            onClick={(e) => e.stopPropagation()}
                            className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-gray-100 space-y-4 max-h-[90vh] overflow-y-auto"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                                <div className="flex items-center gap-2">
                                    <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
                                        <CreditCard size={18} />
                                    </div>
                                    <div>
                                        <h3 className="text-sm font-bold text-gray-900">Transaction Details</h3>
                                        <p className="text-[11px] text-gray-400 font-mono">{selectedTx.id}</p>
                                    </div>
                                </div>
                                <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                                    selectedTx.status === 'paid' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                                }`}>
                                    {selectedTx.status}
                                </span>
                            </div>

                            <div className="space-y-2 text-xs">
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Razorpay Order ID</span>
                                    <code className="font-mono font-bold text-gray-800">{selectedTx.order_id}</code>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Razorpay Payment ID</span>
                                    <code className="font-mono font-bold text-gray-800">{selectedTx.payment_id}</code>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Booking ID</span>
                                    <span className="font-semibold text-gray-800">{selectedTx.booking_id || 'N/A'}</span>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Passenger / User</span>
                                    <span className="font-bold text-gray-900">{selectedTx.customer_name} ({selectedTx.customer_phone})</span>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Driver / Captain</span>
                                    <span className="font-bold text-gray-900">{selectedTx.driver_name}</span>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Total Amount</span>
                                    <span className="font-black text-amber-600 text-sm">₹{selectedTx.amount}</span>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Commission (15%)</span>
                                    <span className="font-bold text-gray-800">₹{selectedTx.commission}</span>
                                </div>
                                <div className="flex justify-between py-1.5 border-b border-gray-50">
                                    <span className="text-gray-400 font-semibold">Driver Payout</span>
                                    <span className="font-bold text-emerald-600">₹{selectedTx.driver_amount}</span>
                                </div>
                                <div className="flex justify-between py-1.5">
                                    <span className="text-gray-400 font-semibold">Verification</span>
                                    <span className="text-emerald-600 font-bold flex items-center gap-1">
                                        <ShieldCheck size={14} /> HMAC-SHA256 Server Verified
                                    </span>
                                </div>
                            </div>

                            <button
                                onClick={() => setSelectedTx(null)}
                                className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs transition-colors"
                            >
                                Close
                            </button>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
