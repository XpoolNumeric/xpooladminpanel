import {
    DollarSign,
    CreditCard,
    ShieldCheck,
    Car,
    Route,
    Smartphone,
    Users,
    Shield,
} from 'lucide-react';

/**
 * Single source of truth for Platform Settings navigation categories.
 * Reuses existing icons, labels, and data-testids across the list view and subpages.
 */
export const SETTINGS_CATEGORIES = [
    {
        id: 'pricing',
        group: 'core',
        title: 'Platform Pricing & Tiers',
        description: 'Manage platform fares, pricing tiers and commissions.',
        icon: DollarSign,
        iconBg: 'bg-amber-50 border-amber-200/70',
        iconColor: 'text-amber-600',
        hoverBorder: 'hover:border-amber-300',
        testId: 'settings-menu-pricing',
    },
    {
        id: 'payments',
        group: 'core',
        title: 'Payment Gateway & Transactions',
        description: 'Configure payment providers, transactions and payment settings.',
        icon: CreditCard,
        iconBg: 'bg-emerald-50 border-emerald-200/70',
        iconColor: 'text-emerald-600',
        hoverBorder: 'hover:border-emerald-300',
        testId: 'tab-payment-settings',
    },
    {
        id: 'auth',
        group: 'core',
        title: 'Authentication Settings',
        description: 'Manage authentication, OTP and login configurations.',
        icon: ShieldCheck,
        iconBg: 'bg-blue-50 border-blue-200/70',
        iconColor: 'text-blue-600',
        hoverBorder: 'hover:border-blue-300',
        testId: 'tab-auth-settings',
    },
    {
        id: 'vehicles',
        group: 'core',
        title: 'Vehicle Access Management',
        description: 'Control vehicle availability and access permissions.',
        icon: Car,
        iconBg: 'bg-orange-50 border-orange-200/70',
        iconColor: 'text-orange-600',
        hoverBorder: 'hover:border-orange-300',
        testId: 'tab-vehicle-access',
    },
    {
        id: 'nearby',
        group: 'core',
        title: 'Nearby Rides & Requests',
        description: 'Configure nearby ride visibility and passenger requests.',
        icon: Route,
        iconBg: 'bg-violet-50 border-violet-200/70',
        iconColor: 'text-violet-600',
        hoverBorder: 'hover:border-violet-300',
        testId: 'tab-nearby-settings',
    },
    {
        id: 'app',
        group: 'system',
        title: 'App Management',
        description: 'Control minimum supported Android versions and mandatory updates.',
        icon: Smartphone,
        iconBg: 'bg-slate-900 border-slate-800',
        iconColor: 'text-amber-400',
        hoverBorder: 'hover:border-amber-300',
        testId: 'tab-app-management',
    },
    {
        id: 'staff',
        group: 'system',
        title: 'Staff & Access Management',
        description: 'Manage admin staff accounts, roles and granular permissions.',
        icon: Users,
        iconBg: 'bg-indigo-50 border-indigo-200/70',
        iconColor: 'text-indigo-600',
        hoverBorder: 'hover:border-indigo-300',
        testId: 'settings-menu-staff',
    },
    {
        id: 'audit',
        group: 'system',
        title: 'Administrative Audit Logs',
        description: 'Inspect immutable logs of administrative actions and changes.',
        icon: Shield,
        iconBg: 'bg-slate-100 border-slate-200',
        iconColor: 'text-slate-700',
        hoverBorder: 'hover:border-slate-300',
        testId: 'settings-menu-audit',
    },
];

export const VALID_SETTINGS_IDS = new Set(SETTINGS_CATEGORIES.map((c) => c.id));

export function getSettingsCategory(id) {
    return SETTINGS_CATEGORIES.find((c) => c.id === id) || null;
}
