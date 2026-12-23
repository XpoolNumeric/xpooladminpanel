import React from 'react';
import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';

/**
 * Reusable clickable settings row/card used inside PlatformSettingsHome.
 */
export default function SettingsMenuItem({
    category,
    onSelect,
    hasUnsavedChanges = false,
}) {
    const Icon = category.icon;

    return (
        <motion.button
            type="button"
            onClick={() => onSelect(category.id)}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.995 }}
            data-testid={category.testId}
            className={`group w-full text-left bg-white rounded-2xl border border-gray-200/80 ${category.hoverBorder} px-4 sm:px-5 py-4 shadow-[0_2px_10px_rgba(15,23,42,0.03)] hover:shadow-[0_8px_24px_rgba(245,158,11,0.10)] transition-all duration-200 flex items-center justify-between gap-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1`}
        >
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                <div
                    className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${category.iconBg}`}
                    aria-hidden="true"
                >
                    <Icon className={`w-5 h-5 ${category.iconColor}`} strokeWidth={2.2} />
                </div>

                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm sm:text-[15px] font-extrabold text-slate-900 tracking-tight">
                            {category.title}
                        </span>
                        {hasUnsavedChanges && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                Unsaved draft
                            </span>
                        )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                        {category.description}
                    </p>
                </div>
            </div>

            <div
                className="w-8 h-8 rounded-xl bg-gray-50 group-hover:bg-amber-50 text-slate-400 group-hover:text-amber-600 flex items-center justify-center shrink-0 transition-all duration-200"
                aria-hidden="true"
            >
                <ChevronRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" strokeWidth={2.5} />
            </div>
        </motion.button>
    );
}
