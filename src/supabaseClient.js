import { createClient } from '@supabase/supabase-js'

export const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL || process.env?.VITE_SUPABASE_URL || 'https://placeholder.supabase.co'
// Connect to Supabase using Anon Key and real authenticated session JWT
const supabaseKey = import.meta.env?.VITE_SUPABASE_ANON_KEY || process.env?.VITE_SUPABASE_ANON_KEY || 'placeholder-anon-key'

export function getSupabaseConfigError() {
    const rawUrl = String(supabaseUrl || '').trim()
    const rawKey = String(supabaseKey || '').trim()

    if (!rawUrl || rawUrl === 'https://placeholder.supabase.co') {
        return 'Production configuration missing: VITE_SUPABASE_URL is not configured.'
    }
    try {
        const parsed = new URL(rawUrl)
        if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
            return 'Invalid configuration: VITE_SUPABASE_URL must use HTTPS.'
        }
    } catch {
        return 'Invalid configuration: VITE_SUPABASE_URL is malformed.'
    }
    if (!rawKey || rawKey === 'placeholder-anon-key') {
        return 'Production configuration missing: VITE_SUPABASE_ANON_KEY is not configured.'
    }
    return null
}

export const isSupabaseConfigured = getSupabaseConfigError() === null

export const supabase = createClient(supabaseUrl, supabaseKey)