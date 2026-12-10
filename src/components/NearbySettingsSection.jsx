import React, { useEffect, useState } from 'react';
import { Compass, Loader2, Save, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../supabaseClient';
import { useStaffAuth } from '../context/StaffAuthContext';

function NearbySettingsSection() {
  const { hasPermission } = useStaffAuth();
  const canManage = hasPermission('settings.manage');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    nearby_search_enabled: true,
    default_radius_km: 10,
    expanded_radius_km: 25,
    max_radius_km: 50,
    max_displayed_rides: 10,
    request_expiry_hours: 24,
    driver_contact_workflow_enabled: true,
    admin_notification_emails_text: '',
  });

  useEffect(() => {
    const loadSettings = async () => {
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from('nearby_ride_settings')
          .select('*')
          .eq('id', 1)
          .maybeSingle();

        if (!error && data) {
          setForm({
            nearby_search_enabled: Boolean(data.nearby_search_enabled),
            default_radius_km: Number(data.default_radius_km ?? 10),
            expanded_radius_km: Number(data.expanded_radius_km ?? 25),
            max_radius_km: Number(data.max_radius_km ?? 50),
            max_displayed_rides: Number(data.max_displayed_rides ?? 10),
            request_expiry_hours: Number(data.request_expiry_hours ?? 24),
            driver_contact_workflow_enabled: Boolean(data.driver_contact_workflow_enabled),
            admin_notification_emails_text: Array.isArray(data.admin_notification_emails)
              ? data.admin_notification_emails.join(', ')
              : '',
          });
        }
      } catch (err) {
        console.warn('[NearbySettingsSection] Load fallback:', err);
      } finally {
        setLoading(false);
      }
    };

    loadSettings();
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canManage) {
      toast.error('settings.manage permission is required');
      return;
    }

    const defR = Number(form.default_radius_km);
    const expR = Number(form.expanded_radius_km);
    const maxR = Number(form.max_radius_km);
    const maxRides = Number(form.max_displayed_rides);
    const expiryH = Number(form.request_expiry_hours);

    if (defR <= 0 || expR < defR || maxR < expR) {
      toast.error('Radii must satisfy 0 < Default <= Expanded <= Maximum');
      return;
    }

    const emails = form.admin_notification_emails_text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_update_nearby_settings', {
        p_nearby_search_enabled: form.nearby_search_enabled,
        p_default_radius_km: defR,
        p_expanded_radius_km: expR,
        p_max_radius_km: maxR,
        p_max_displayed_rides: maxRides,
        p_request_expiry_hours: expiryH,
        p_driver_contact_workflow_enabled: form.driver_contact_workflow_enabled,
        p_admin_notification_emails: emails,
      });

      if (error) throw error;
      toast.success('Nearby Rides & Request configuration updated');
    } catch (err) {
      toast.error(err.message || 'Failed to update settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-10 flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 border-b border-gray-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl">
            <Compass size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-gray-900">Nearby Rides &amp; Driver Request Policy</h2>
            <p className="text-xs text-gray-500">
              Applied live across the XPOOL Passenger app and Operations workflows without app updates
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !canManage}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save Nearby Settings
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="flex items-center justify-between p-4 rounded-2xl bg-gray-50 border border-gray-100 cursor-pointer">
          <div>
            <p className="text-sm font-bold text-gray-900">Enable Automatic Nearby Discovery</p>
            <p className="text-xs text-gray-500">Auto-discover scheduled rides on Passenger Home</p>
          </div>
          <input
            type="checkbox"
            checked={form.nearby_search_enabled}
            onChange={(e) => setForm((f) => ({ ...f, nearby_search_enabled: e.target.checked }))}
            className="w-5 h-5 accent-amber-500"
          />
        </label>

        <label className="flex items-center justify-between p-4 rounded-2xl bg-gray-50 border border-gray-100 cursor-pointer">
          <div>
            <p className="text-sm font-bold text-gray-900">Driver Contact Workflow</p>
            <p className="text-xs text-gray-500">Allow admins to log driver calls &amp; assign drivers</p>
          </div>
          <input
            type="checkbox"
            checked={form.driver_contact_workflow_enabled}
            onChange={(e) =>
              setForm((f) => ({ ...f, driver_contact_workflow_enabled: e.target.checked }))
            }
            className="w-5 h-5 accent-amber-500"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Default Radius (km)</label>
          <input
            type="number"
            min="1"
            max="200"
            value={form.default_radius_km}
            onChange={(e) => setForm((f) => ({ ...f, default_radius_km: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Expanded Radius (km)</label>
          <input
            type="number"
            min="1"
            max="300"
            value={form.expanded_radius_km}
            onChange={(e) => setForm((f) => ({ ...f, expanded_radius_km: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Max Radius (km)</label>
          <input
            type="number"
            min="1"
            max="500"
            value={form.max_radius_km}
            onChange={(e) => setForm((f) => ({ ...f, max_radius_km: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Max Displayed Rides</label>
          <input
            type="number"
            min="1"
            max="50"
            value={form.max_displayed_rides}
            onChange={(e) => setForm((f) => ({ ...f, max_displayed_rides: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Request Expiry (hrs)</label>
          <input
            type="number"
            min="1"
            max="168"
            value={form.request_expiry_hours}
            onChange={(e) => setForm((f) => ({ ...f, request_expiry_hours: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
          />
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">
          Admin Notification Recipients (comma-separated emails)
        </label>
        <input
          type="text"
          placeholder="ops@xpool.co.in, dispatch@xpool.co.in"
          value={form.admin_notification_emails_text}
          onChange={(e) => setForm((f) => ({ ...f, admin_notification_emails_text: e.target.value }))}
          className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-medium"
        />
      </div>

      {!canManage && (
        <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 p-3 rounded-xl">
          <ShieldCheck size={15} />
          <span>Read-only preview: `settings.manage` permission is required to save changes.</span>
        </div>
      )}
    </form>
  );
}

export default NearbySettingsSection;
