import React from 'react';
import { ArrowLeft } from 'lucide-react';

/**
 * Reusable subpage header with Back navigation, category identity, and optional right actions.
 */
export default function SettingsPageHeader({
    category,
    onBack,
    actions = null,
}) {
    const Icon = category.icon;

    return (
        <div className="mb-5 space-y-3">
            <button
                type="button"
                onClick={onBack}
                data-testid="settings-back-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-50 border border-gray-200/80 hover:border-amber-300 text-slate-700 hover:text-amber-800 text-xs font-bold shadow-xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
                <ArrowLeft className="w-3.5 h-3.5" strokeWidth={2.5} />
                <span>Back to Platform Settings</span>
            </button>

            <div className="bg-white rounded-2xl border border-gray-200/80 shadow-[0_2px_12px_rgba(15,23,42,0.04)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                    <div
                        className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${category.iconBg}`}
                        aria-hidden="true"
                    >
                        <Icon className={`w-5 h-5 ${category.iconColor}`} strokeWidth={2.2} />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight truncate">
                            {category.title}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                            {category.description}
                        </p>
                    </div>
                </div>

                {actions && (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {actions}
                    </div>
                )}
            </div>
        </div>
    );
}
