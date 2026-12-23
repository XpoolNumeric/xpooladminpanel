import React from 'react';
import { motion } from 'framer-motion';
import SettingsMenuItem from './SettingsMenuItem';
import { SETTINGS_CATEGORIES } from './settingsConfig';

/**
 * Main vertical list-based Platform Settings menu.
 * Replaces the horizontal tab navigation completely.
 */
export default function PlatformSettingsHome({
    onSelectSection,
    pricingHasChanges = false,
}) {
    const coreCategories = SETTINGS_CATEGORIES.filter((c) => c.group === 'core');
    const systemCategories = SETTINGS_CATEGORIES.filter((c) => c.group === 'system');

    return (
        <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-6"
            data-testid="platform-settings-home"
        >
            <section aria-label="Core Platform Settings" className="space-y-3">
                <div className="px-1">
                    <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                        Platform Configuration
                    </h2>
                </div>
                <div className="flex flex-col gap-3">
                    {coreCategories.map((category) => (
                        <SettingsMenuItem
                            key={category.id}
                            category={category}
                            onSelect={onSelectSection}
                            hasUnsavedChanges={category.id === 'pricing' && pricingHasChanges}
                        />
                    ))}
                </div>
            </section>

            <section aria-label="System and Governance" className="space-y-3">
                <div className="px-1">
                    <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                        System &amp; Governance
                    </h2>
                </div>
                <div className="flex flex-col gap-3">
                    {systemCategories.map((category) => (
                        <SettingsMenuItem
                            key={category.id}
                            category={category}
                            onSelect={onSelectSection}
                        />
                    ))}
                </div>
            </section>
        </motion.div>
    );
}
