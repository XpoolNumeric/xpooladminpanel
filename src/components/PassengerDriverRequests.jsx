import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  PhoneCall,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { GoogleMap, InfoWindow, Marker, useJsApiLoader } from '@react-google-maps/api';
import toast from 'react-hot-toast';
import { supabase } from '../supabaseClient';
import PageLayout from './shared/PageLayout';
import { useStaffAuth } from '../context/StaffAuthContext';

const STATUS_BADGES = {
  PENDING: 'bg-amber-100 text-amber-800 border-amber-200',
  UNDER_REVIEW: 'bg-blue-100 text-blue-800 border-blue-200',
  CONTACTING_DRIVERS: 'bg-orange-100 text-orange-800 border-orange-200',
  DRIVER_FOUND: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  AWAITING_PASSENGER_CONFIRMATION: 'bg-teal-100 text-teal-800 border-teal-200',
  CONFIRMED: 'bg-green-100 text-green-800 border-green-200',
  NO_DRIVER_AVAILABLE: 'bg-slate-100 text-slate-700 border-slate-200',
  CANCELLED: 'bg-red-100 text-red-700 border-red-200',
  EXPIRED: 'bg-gray-100 text-gray-600 border-gray-200',
};

const CONTACT_STATUS_OPTIONS = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'NOT_AVAILABLE', label: 'Not Available' },
  { value: 'NO_RESPONSE', label: 'No Response' },
  { value: 'CALL_BACK_LATER', label: 'Call Back Later' },
];

const DEFAULT_MAP_CENTER = { lat: 13.0827, lng: 80.2707 };

function formatDateTime(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return ts;
  }
}

function PassengerDriverRequests() {
  const { hasPermission } = useStaffAuth();
  const canManageTrips = hasPermission('trips.manage') || hasPermission('trips.view');

  const { isLoaded: mapLoaded } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '',
  });

  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedRequest, setSelectedRequest] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [pickupSearch, setPickupSearch] = useState('');
  const [destSearch, setDestSearch] = useState('');
  const [paxFilter, setPaxFilter] = useState('ALL');

  // Request Detail State
  const [radiusKm, setRadiusKm] = useState(25);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [contactHistory, setContactHistory] = useState([]);
  const [statusHistory, setStatusHistory] = useState([]);
  const [activeDriverMarker, setActiveDriverMarker] = useState(null);

  // Contact Log Form State
  const [contactTargetDriver, setContactTargetDriver] = useState(null);
  const [contactStatus, setContactStatus] = useState('INTERESTED');
  const [contactNotes, setContactNotes] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('passenger_driver_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) throw error;
      setRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('[PassengerDriverRequests] Load error:', err);
      toast.error(err.message || 'Failed to load passenger driver requests');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRequestDetails = useCallback(async (reqRow, customRadius = radiusKm) => {
    if (!reqRow?.id) return;
    setCandidatesLoading(true);
    try {
      const [driversRes, contactsRes, historyRes] = await Promise.all([
        supabase.rpc('admin_find_nearby_drivers_for_request', {
          p_request_id: reqRow.id,
          p_radius_km: customRadius,
        }),
        supabase
          .from('driver_contact_attempts')
          .select('*, drivers(id, vehicle_type, vehicle_number, phone, user_id, profiles:user_id(full_name))')
          .eq('request_id', reqRow.id)
          .order('contacted_at', { ascending: false }),
        supabase
          .from('passenger_driver_request_history')
          .select('*')
          .eq('request_id', reqRow.id)
          .order('changed_at', { ascending: false }),
      ]);

      if (!driversRes.error && Array.isArray(driversRes.data)) {
        setCandidates(driversRes.data);
      } else {
        setCandidates([]);
      }
      setContactHistory(Array.isArray(contactsRes.data) ? contactsRes.data : []);
      setStatusHistory(Array.isArray(historyRes.data) ? historyRes.data : []);
    } catch (err) {
      console.error('[PassengerDriverRequests] Detail load error:', err);
      toast.error('Unable to inspect nearby drivers for this request');
    } finally {
      setCandidatesLoading(false);
    }
  }, [radiusKm]);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  useEffect(() => {
    if (selectedRequest?.id) {
      loadRequestDetails(selectedRequest, radiusKm);
    }
  }, [selectedRequest, radiusKm, loadRequestDetails]);

  useEffect(() => {
    if (typeof supabase?.channel !== 'function') return;
    const channel = supabase
      .channel('admin_driver_requests_queue')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'passenger_driver_requests' }, () => {
        fetchRequests();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchRequests]);

  const metrics = useMemo(() => {
    const total = requests.length;
    const pending = requests.filter((r) => r.status === 'PENDING').length;
    const underReview = requests.filter((r) => r.status === 'UNDER_REVIEW').length;
    const contacting = requests.filter((r) => r.status === 'CONTACTING_DRIVERS').length;
    const driverFound = requests.filter((r) =>
      ['DRIVER_FOUND', 'AWAITING_PASSENGER_CONFIRMATION'].includes(r.status),
    ).length;
    const completed = requests.filter((r) => r.status === 'CONFIRMED').length;
    const unresolved = requests.filter((r) =>
      ['NO_DRIVER_AVAILABLE', 'EXPIRED'].includes(r.status),
    ).length;

    return { total, pending, underReview, contacting, driverFound, completed, unresolved };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (dateFilter && r.travel_date !== dateFilter) return false;
      if (paxFilter !== 'ALL' && Number(r.passenger_count) !== Number(paxFilter)) return false;
      if (
        pickupSearch.trim() &&
        !String(r.pickup_location || '').toLowerCase().includes(pickupSearch.trim().toLowerCase())
      ) {
        return false;
      }
      if (
        destSearch.trim() &&
        !String(r.destination_location || '').toLowerCase().includes(destSearch.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [requests, statusFilter, dateFilter, paxFilter, pickupSearch, destSearch]);

  const invokeManageAction = async (payload) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const { data, error } = await supabase.functions.invoke('manage-driver-request', {
      body: payload,
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
    });

    if (error || !data?.success) {
      throw new Error(data?.error || error?.message || 'Action failed');
    }

    if (data.request) {
      setSelectedRequest(data.request);
      setRequests((prev) => prev.map((item) => (item.id === data.request.id ? data.request : item)));
    }
    return data;
  };

  const handleStartReview = async (reqRow) => {
    setActionBusy(true);
    try {
      await invokeManageAction({ action: 'start_review', request_id: reqRow.id });
      toast.success('Request moved to Under Review');
      await loadRequestDetails(reqRow, radiusKm);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveContactAttempt = async (e) => {
    e.preventDefault();
    if (!selectedRequest || !contactTargetDriver) return;
    setActionBusy(true);
    try {
      await invokeManageAction({
        action: 'record_contact',
        request_id: selectedRequest.id,
        driver_id: contactTargetDriver.driver_id,
        contact_status: contactStatus,
        contact_notes: contactNotes.trim() || null,
        next_follow_up_at: followUpAt ? new Date(followUpAt).toISOString() : null,
      });
      toast.success(`Recorded ${contactStatus.replace('_', ' ')} for ${contactTargetDriver.driver_name}`);
      setContactTargetDriver(null);
      setContactNotes('');
      setFollowUpAt('');
      await loadRequestDetails(selectedRequest, radiusKm);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignDriver = async (candidate) => {
    if (!selectedRequest || !candidate?.driver_id) return;
    setActionBusy(true);
    try {
      await invokeManageAction({
        action: 'assign_driver',
        request_id: selectedRequest.id,
        driver_id: candidate.driver_id,
        ride_id: candidate.matching_trip_id || null,
        require_passenger_confirmation: true,
      });
      toast.success(`Assigned ${candidate.driver_name}. Passenger notified for booking confirmation.`);
      await loadRequestDetails(selectedRequest, radiusKm);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkNoDriver = async () => {
    if (!selectedRequest) return;
    setActionBusy(true);
    try {
      await invokeManageAction({
        action: 'mark_no_driver',
        request_id: selectedRequest.id,
        notes: 'No nearby driver available after admin outreach.',
      });
      toast.success('Request marked No Driver Available and passenger notified.');
      await loadRequestDetails(selectedRequest, radiusKm);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleExpireOverdue = async () => {
    try {
      const { data, error } = await supabase.rpc('expire_overdue_passenger_driver_requests');
      if (error) throw error;
      toast.success(`Checked overdue requests (${data || 0} expired).`);
      fetchRequests();
    } catch (err) {
      toast.error(err.message || 'Expiry sweep failed');
    }
  };

  return (
    <PageLayout color="amber">
      <div className="max-w-[1400px] w-full mx-auto px-4 sm:px-6 pb-10 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-amber-400 to-orange-500 rounded-xl shadow-md shadow-amber-200/50">
              <Compass className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-black text-gray-900 tracking-tight">Passenger Driver Requests</h1>
              <p className="text-xs text-gray-500 font-medium">
                Coordinate unserved nearby ride requests with verified drivers
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExpireOverdue}
              className="px-3.5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-bold flex items-center gap-1.5"
            >
              <Clock size={14} />
              Sweep Expired
            </button>
            <button
              type="button"
              onClick={fetchRequests}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
        </div>

        {/* Summary Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            { label: 'Total Requests', value: metrics.total, color: 'text-gray-900 bg-white border-gray-200' },
            { label: 'Pending', value: metrics.pending, color: 'text-amber-700 bg-amber-50 border-amber-200' },
            { label: 'Under Review', value: metrics.underReview, color: 'text-blue-700 bg-blue-50 border-blue-200' },
            { label: 'Contacting', value: metrics.contacting, color: 'text-orange-700 bg-orange-50 border-orange-200' },
            { label: 'Driver Found', value: metrics.driverFound, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
            { label: 'Confirmed', value: metrics.completed, color: 'text-green-800 bg-green-50 border-green-200' },
            { label: 'Unresolved', value: metrics.unresolved, color: 'text-slate-700 bg-slate-50 border-slate-200' },
          ].map((m) => (
            <div key={m.label} className={`rounded-2xl border p-3.5 shadow-xs ${m.color}`}>
              <p className="text-[11px] font-bold uppercase tracking-wider opacity-75">{m.label}</p>
              <p className="text-2xl font-black mt-1">{m.value}</p>
            </div>
          ))}
        </div>

        {/* Filters Row */}
        <div className="bg-white rounded-2xl border border-gray-200/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 shadow-xs">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-gray-200 rounded-xl text-xs font-bold bg-gray-50 outline-none"
          >
            <option value="ALL">All Statuses</option>
            {Object.keys(STATUS_BADGES).map((st) => (
              <option key={st} value={st}>
                {st.replace(/_/g, ' ')}
              </option>
            ))}
          </select>

          <input
            type="date"
            aria-label="Filter by travel date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="px-3 py-2 border border-gray-200 rounded-xl text-xs font-bold bg-gray-50 outline-none"
          />

          <div className="relative">
            <Search size={14} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              placeholder="Pickup area..."
              value={pickupSearch}
              onChange={(e) => setPickupSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 border border-gray-200 rounded-xl text-xs font-semibold bg-gray-50 outline-none"
            />
          </div>

          <div className="relative">
            <MapPin size={14} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              placeholder="Destination..."
              value={destSearch}
              onChange={(e) => setDestSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 border border-gray-200 rounded-xl text-xs font-semibold bg-gray-50 outline-none"
            />
          </div>

          <select
            aria-label="Filter by passenger count"
            value={paxFilter}
            onChange={(e) => setPaxFilter(e.target.value)}
            className="px-3 py-2 border border-gray-200 rounded-xl text-xs font-bold bg-gray-50 outline-none"
          >
            <option value="ALL">Any Passenger Count</option>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={String(n)}>
                {n} Passenger{n > 1 ? 's' : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Requests Table & Detail Split Layout */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Queue List */}
          <div className={`${selectedRequest ? 'xl:col-span-5' : 'xl:col-span-12'} bg-white rounded-2xl border border-gray-200/80 shadow-xs overflow-hidden`}>
            {loading ? (
              <div className="p-10 flex justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="p-10 text-center text-gray-500 text-sm">
                No passenger driver requests match the selected filters.
              </div>
            ) : (
              <div className="divide-y divide-gray-100 max-h-[680px] overflow-y-auto">
                {filteredRequests.map((reqRow) => {
                  const isSelected = selectedRequest?.id === reqRow.id;
                  return (
                    <button
                      key={reqRow.id}
                      type="button"
                      onClick={() => setSelectedRequest(reqRow)}
                      className={`w-full text-left p-4 transition-colors hover:bg-amber-50/40 ${
                        isSelected ? 'bg-amber-50/70 border-l-4 border-l-amber-500' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-xs font-black text-amber-700">{reqRow.request_ref}</span>
                          <p className="text-sm font-bold text-gray-900 mt-0.5">
                            {reqRow.passenger_name || 'Passenger'}{' '}
                            <span className="text-xs font-medium text-gray-500">
                              ({reqRow.passenger_phone || 'No phone'})
                            </span>
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                            STATUS_BADGES[reqRow.status] || 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {reqRow.status.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="mt-2 text-xs font-semibold text-gray-700 space-y-1">
                        <div className="flex items-center gap-1.5 truncate">
                          <Navigation size={12} className="text-emerald-600 shrink-0" />
                          <span className="truncate">{reqRow.pickup_location}</span>
                        </div>
                        <div className="flex items-center gap-1.5 truncate">
                          <MapPin size={12} className="text-amber-500 shrink-0" />
                          <span className="truncate">{reqRow.destination_location}</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-gray-500 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={12} /> {reqRow.travel_date}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} /> {String(reqRow.departure_time || '').slice(0, 5)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users size={12} /> {reqRow.passenger_count} pax
                        </span>
                        <span className="ml-auto text-[10px] text-gray-400">
                          Created {formatDateTime(reqRow.created_at)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Request Detail + Map + Nearby Drivers + Human Contact Workflow */}
          {selectedRequest && (
            <div className="xl:col-span-7 bg-white rounded-2xl border border-gray-200/80 shadow-xs p-5 space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-gray-100">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-black text-gray-900">{selectedRequest.request_ref}</h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                        STATUS_BADGES[selectedRequest.status] || 'bg-gray-100'
                      }`}
                    >
                      {selectedRequest.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Passenger: <strong className="text-gray-800">{selectedRequest.passenger_name}</strong> •{' '}
                    <strong className="text-gray-800">{selectedRequest.passenger_phone || 'Unavailable'}</strong> •{' '}
                    Vehicle Pref: <strong className="uppercase">{selectedRequest.vehicle_preference}</strong>
                  </p>
                  {selectedRequest.additional_notes && (
                    <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5 mt-2">
                      Notes: {selectedRequest.additional_notes}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedRequest(null)}
                  className="p-2 rounded-xl text-gray-400 hover:bg-gray-100"
                  aria-label="Close detail"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Quick Admin Lifecycle Actions */}
              {canManageTrips && (
                <div className="flex flex-wrap gap-2">
                  {selectedRequest.status === 'PENDING' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleStartReview(selectedRequest)}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                    >
                      Start Review
                    </button>
                  )}
                  {['PENDING', 'UNDER_REVIEW', 'CONTACTING_DRIVERS', 'DRIVER_FOUND', 'AWAITING_PASSENGER_CONFIRMATION'].includes(
                    selectedRequest.status,
                  ) && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleMarkNoDriver}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1"
                    >
                      <XCircle size={13} />
                      Mark No Driver Available
                    </button>
                  )}
                </div>
              )}

              {/* Interactive Nearby Drivers Map */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-gray-900">
                    Nearby Eligible Drivers Map ({candidates.length})
                  </h3>
                  <select
                    aria-label="Search radius"
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value))}
                    className="px-2.5 py-1 border border-gray-200 rounded-lg text-xs font-bold bg-gray-50"
                  >
                    <option value={10}>Within 10 km</option>
                    <option value={25}>Within 25 km</option>
                    <option value={50}>Within 50 km</option>
                  </select>
                </div>

                <div className="h-56 w-full rounded-2xl overflow-hidden border border-gray-200 bg-gray-50 relative">
                  {mapLoaded ? (
                    <GoogleMap
                      mapContainerStyle={{ width: '100%', height: '100%' }}
                      center={
                        selectedRequest.pickup_latitude
                          ? { lat: selectedRequest.pickup_latitude, lng: selectedRequest.pickup_longitude }
                          : DEFAULT_MAP_CENTER
                      }
                      zoom={12}
                      options={{ disableDefaultUI: true, zoomControl: true }}
                    >
                      <Marker
                        position={{
                          lat: selectedRequest.pickup_latitude,
                          lng: selectedRequest.pickup_longitude,
                        }}
                        title={`Pickup: ${selectedRequest.pickup_location}`}
                        label="P"
                      />
                      <Marker
                        position={{
                          lat: selectedRequest.destination_latitude,
                          lng: selectedRequest.destination_longitude,
                        }}
                        title={`Destination: ${selectedRequest.destination_location}`}
                        label="D"
                      />
                      {candidates.map((drv) => (
                        <Marker
                          key={drv.driver_id}
                          position={{ lat: drv.lat, lng: drv.lng }}
                          title={`${drv.driver_name} (${drv.distance_from_pickup_km} km)`}
                          onClick={() => setActiveDriverMarker(drv)}
                        />
                      ))}
                      {activeDriverMarker && (
                        <InfoWindow
                          position={{ lat: activeDriverMarker.lat, lng: activeDriverMarker.lng }}
                          onCloseClick={() => setActiveDriverMarker(null)}
                        >
                          <div className="text-xs font-semibold text-gray-900 space-y-1">
                            <p className="font-bold">{activeDriverMarker.driver_name}</p>
                            <p>{activeDriverMarker.distance_from_pickup_km} km from pickup</p>
                            <p className="text-[10px] text-gray-500">
                              {activeDriverMarker.location_is_fresh ? 'Recent GPS' : 'Scheduled Ride / Last Known'}
                            </p>
                          </div>
                        </InfoWindow>
                      )}
                    </GoogleMap>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-gray-500">
                      Map view ready when Google Maps API key loads
                    </div>
                  )}
                </div>
              </div>

              {/* Candidate Drivers List */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-extrabold text-gray-900">Nearby Drivers &amp; Outreach</h3>
                {candidatesLoading ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="p-4 rounded-xl bg-gray-50 border border-dashed border-gray-200 text-xs text-gray-500 text-center">
                    No verified eligible drivers found within {radiusKm} km. Try expanding radius.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {candidates.map((drv) => (
                      <div
                        key={drv.driver_id}
                        className="rounded-xl border border-gray-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-gray-900">{drv.driver_name}</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <ShieldCheck size={11} /> {drv.verification_status}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                drv.location_is_fresh
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {drv.location_is_fresh
                                ? 'Recent GPS'
                                : drv.location_source === 'scheduled_ride_origin'
                                  ? 'Scheduled Origin'
                                  : 'Last Known (Not Live)'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600 font-medium">
                            <span className="inline-flex items-center gap-1">
                              <Car size={12} /> {drv.vehicle_type} {drv.vehicle_number ? `(${drv.vehicle_number})` : ''}
                            </span>
                            {drv.driver_rating && (
                              <span className="inline-flex items-center gap-1">
                                <Star size={12} fill="#F59E0B" color="#F59E0B" /> {drv.driver_rating}
                              </span>
                            )}
                            <span className="font-bold text-amber-700">{drv.distance_from_pickup_km} km away</span>
                          </div>

                          {drv.matching_trip_id && (
                            <p className="text-[11px] text-emerald-700 font-semibold">
                              Scheduled Ride: {drv.matching_trip_from} → {drv.matching_trip_to} ({drv.matching_trip_date}{' '}
                              {String(drv.matching_trip_time || '').slice(0, 5)} • {drv.matching_trip_seats} seats)
                            </p>
                          )}
                        </div>

                        {canManageTrips && (
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {drv.driver_phone && (
                              <a
                                href={`tel:${drv.driver_phone}`}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <PhoneCall size={12} /> Call Driver
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => setContactTargetDriver(drv)}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1"
                            >
                              <Phone size={12} /> Log Contact
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleAssignDriver(drv)}
                              className="px-2.5 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <UserCheck size={12} /> Assign
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Contact Attempt Form Modal / Inline Drawer */}
              {contactTargetDriver && (
                <form
                  onSubmit={handleSaveContactAttempt}
                  className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-amber-900">
                      Record Call Outcome — {contactTargetDriver.driver_name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setContactTargetDriver(null)}
                      className="text-amber-700 hover:text-amber-900"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={contactStatus}
                      onChange={(e) => setContactStatus(e.target.value)}
                      className="px-3 py-2 border border-amber-200 rounded-lg text-xs font-bold bg-white"
                    >
                      {CONTACT_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <input
                      type="datetime-local"
                      aria-label="Follow up time"
                      value={followUpAt}
                      onChange={(e) => setFollowUpAt(e.target.value)}
                      className="px-3 py-2 border border-amber-200 rounded-lg text-xs font-semibold bg-white"
                    />
                  </div>

                  <textarea
                    rows={2}
                    placeholder="Admin internal notes about driver availability or fare confirmation..."
                    value={contactNotes}
                    onChange={(e) => setContactNotes(e.target.value)}
                    className="w-full px-3 py-2 border border-amber-200 rounded-lg text-xs bg-white"
                  />

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setContactTargetDriver(null)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
                    >
                      Save Contact Attempt
                    </button>
                  </div>
                </form>
              )}

              {/* Histories Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-gray-100">
                <div>
                  <h4 className="text-xs font-extrabold text-gray-800 uppercase tracking-wider mb-2">
                    Contact History ({contactHistory.length})
                  </h4>
                  <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                    {contactHistory.length === 0 ? (
                      <p className="text-gray-400">No driver contacts logged yet.</p>
                    ) : (
                      contactHistory.map((c) => (
                        <div key={c.id} className="p-2.5 rounded-lg bg-gray-50 border border-gray-100">
                          <div className="flex justify-between font-bold text-gray-800">
                            <span>{c.drivers?.profiles?.full_name || 'Driver'}</span>
                            <span className="text-amber-700">{c.contact_status}</span>
                          </div>
                          {c.contact_notes && <p className="text-gray-600 mt-1">{c.contact_notes}</p>}
                          <p className="text-[10px] text-gray-400 mt-1">{formatDateTime(c.contacted_at)}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-extrabold text-gray-800 uppercase tracking-wider mb-2">
                    Status Audit Log ({statusHistory.length})
                  </h4>
                  <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                    {statusHistory.length === 0 ? (
                      <p className="text-gray-400">No transitions recorded yet.</p>
                    ) : (
                      statusHistory.map((h) => (
                        <div key={h.id} className="p-2.5 rounded-lg bg-gray-50 border border-gray-100">
                          <div className="flex justify-between font-bold text-gray-800">
                            <span>{h.new_status}</span>
                            <span className="uppercase text-[10px] text-gray-500">{h.actor_role}</span>
                          </div>
                          {h.notes && <p className="text-gray-600 mt-1">{h.notes}</p>}
                          <p className="text-[10px] text-gray-400 mt-1">{formatDateTime(h.changed_at)}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageLayout>
  );
}

export default PassengerDriverRequests;
