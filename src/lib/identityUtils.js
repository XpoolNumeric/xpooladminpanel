/**
 * Canonical Identity & Contact Utility for Xpool Admin Operations Panel
 * Ensures synthetic compatibility emails are never displayed as real contact identities,
 * and canonical phone numbers are mapped and displayed correctly.
 */

const EMAIL_FORMAT_REGEX = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;
const PLACEHOLDER_NAME_STRINGS = new Set([
    'not provided',
    'unavailable',
    'anonymous',
    'anonymous user',
    'unknown',
    'unknown user',
    'n/a',
    'na',
    'none',
    'null',
    'undefined',
    '-',
    'test user',
    'no name',
]);
const PLACEHOLDER_EMAIL_STRINGS = new Set([
    'not provided',
    'unavailable',
    'none',
    'null',
    'undefined',
    'n/a',
    'na',
    '-',
]);

/**
 * Checks if a user display name is missing or automatically generated (e.g. "User 1669", "xpool.user.*").
 */
export const isPlaceholderName = (name) => {
    if (!name || typeof name !== 'string') return true;
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2) return true;
    const lower = trimmed.toLowerCase();
    if (PLACEHOLDER_NAME_STRINGS.has(lower)) return true;
    if (/^(user|passenger|driver|guest|rider|member)([\s._-]?\d{1,12})?$/i.test(trimmed)) return true;
    if (/^(xpool[\s._-]?user|usr[\s._-]?\d{3,}|user[\s._-]?random\d*)/i.test(trimmed)) return true;
    const nonDigits = trimmed.replace(/[\d\s+\-()]/g, '');
    if (!nonDigits && trimmed.length >= 4) return true;
    return !/\p{L}/u.test(trimmed);
};

/**
 * Checks if an email address is a synthetic / placeholder / internal identifier.
 */
export const isSyntheticEmail = (email) => {
    if (!email || typeof email !== 'string') return false;
    const clean = email.trim().toLowerCase();
    if (!clean) return false;
    if (PLACEHOLDER_EMAIL_STRINGS.has(clean)) return true;
    return (
        clean.startsWith('xpool.user.') ||
        clean.endsWith('@phone.xpool.internal') ||
        clean.endsWith('@xpool.internal') ||
        clean.endsWith('@internal.xpool.app') ||
        clean.endsWith('@temp.xpool.app') ||
        /^xpool\.user\.\d+@gmail\.com$/i.test(clean) ||
        /^user\.random\d*@[a-z0-9.-]+$/i.test(clean) ||
        /^(not[-_ .]?provided|unavailable|no[-_ .]?email|placeholder|none|null)@/i.test(clean) ||
        /^\+?91\d{10}@/i.test(clean)
    );
};

/**
 * Resolves the genuine user contact email.
 * If the email is synthetic, placeholder, or empty, returns null.
 */
export const getContactEmail = (email) => {
    if (!email || typeof email !== 'string') return null;
    const clean = email.trim();
    if (!clean || isSyntheticEmail(clean)) return null;
    if (!EMAIL_FORMAT_REGEX.test(clean)) return null;
    return clean;
};

/**
 * Normalizes an Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Returns null if the number is malformed.
 *
 * @param {string|null|undefined} phoneNumber - Phone number input
 * @returns {string|null} E.164 phone or null
 */
export const canonicalizeIndianPhone = (phoneNumber) => {
    if (!phoneNumber || typeof phoneNumber !== 'string') return null;
    const digitsOnly = phoneNumber.trim().replace(/\D/g, '');
    let mobile10 = digitsOnly;
    if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
        mobile10 = digitsOnly.slice(2);
    } else if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
        mobile10 = digitsOnly.slice(1);
    } else if (digitsOnly.length > 10) {
        mobile10 = digitsOnly.slice(-10);
    }
    if (mobile10.length !== 10 || !/^[6-9]\d{9}$/.test(mobile10)) {
        return null;
    }
    return `+91${mobile10}`;
};

/**
 * Formats a phone number for user-friendly presentation (e.g. "+91 98765 43210").
 * Handles both profile.phone and profile.phone_number columns.
 *
 * @param {string|null|undefined} phoneNumber - Raw or canonical phone
 * @returns {string} Formatted phone or "—"
 */
export const formatPhoneDisplay = (phoneNumber) => {
    if (!phoneNumber) return '—';
    const canonical = canonicalizeIndianPhone(phoneNumber);
    if (!canonical) {
        const clean = String(phoneNumber).trim();
        return clean.length >= 10 ? clean : '—';
    }
    return `${canonical.slice(0, 3)} ${canonical.slice(3, 8)} ${canonical.slice(8)}`;
};

/**
 * Derives presentation-ready contact information for user directories, cards, and detail views.
 *
 * @param {object|null} user - Profile or User record
 * @returns {{ emailDisplay: string, phoneDisplay: string, isPhoneVerified: boolean, isPhoneAvailable: boolean, isEmailAvailable: boolean, canonicalPhone: string|null, realEmail: string|null }}
 */
export const getUserContactInfo = (user) => {
    if (!user) {
        return {
            emailDisplay: '—',
            phoneDisplay: '—',
            isPhoneVerified: false,
            isPhoneAvailable: false,
            isEmailAvailable: false,
            canonicalPhone: null,
            realEmail: null
        };
    }

    const rawEmail = user.email || null;
    const realEmail = getContactEmail(rawEmail);
    const rawPhone = user.phone || user.phone_number || null;
    const canonicalPhone = canonicalizeIndianPhone(rawPhone) || (rawPhone ? String(rawPhone).trim() : null);

    const isPhoneAvailable = Boolean(canonicalPhone && canonicalPhone !== '—');
    const isEmailAvailable = Boolean(realEmail);
    const isEmailVerified = Boolean(isEmailAvailable && user.email_verified === true);
    const isNameComplete = !isPlaceholderName(user.full_name);
    const displayName = isNameComplete ? String(user.full_name).trim().replace(/\s+/g, ' ') : 'Incomplete Name';
    const isProfileComplete = isNameComplete && isEmailAvailable && isEmailVerified;
    const missingFields = [
        ...(!isNameComplete ? ['Name'] : []),
        ...(!isEmailAvailable ? ['Email'] : (!isEmailVerified ? ['Email Verification'] : [])),
    ];

    return {
        displayName,
        isNameComplete,
        emailDisplay: realEmail ? realEmail : 'Not provided',
        emailCardDisplay: realEmail ? realEmail : '—',
        phoneDisplay: isPhoneAvailable ? formatPhoneDisplay(canonicalPhone) : 'Unavailable',
        phoneCardDisplay: isPhoneAvailable ? formatPhoneDisplay(canonicalPhone) : '—',
        isPhoneVerified: Boolean(isPhoneAvailable && (user.auth_provider === 'phone' || canonicalizeIndianPhone(rawPhone))),
        isPhoneAvailable,
        isEmailAvailable,
        isEmailVerified,
        isProfileComplete,
        missingFields,
        canonicalPhone,
        realEmail
    };
};
