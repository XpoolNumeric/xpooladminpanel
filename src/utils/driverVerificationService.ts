import { supabase } from '../supabaseClient';

export type OfficialProviderKey = 'digilocker' | 'parivahan_vahan' | 'sarathi' | 'uidai';

async function extractEdgeError(error: any, data: any, fallback: string): Promise<string> {
    if (data?.message) return String(data.message);
    if (data?.error && typeof data.error === 'string') return String(data.error);
    try {
        if (error?.context && typeof error.context.json === 'function') {
            const parsed = await error.context.json();
            if (parsed?.message) return String(parsed.message);
            if (parsed?.error) return String(parsed.error);
        }
    } catch {
        // Ignore non-JSON error context
    }
    return error?.message || fallback;
}

export async function runDriverAutoCheckPipeline(params: {
    driverId: string;
    idempotencyKey?: string;
    userConsentOfficial?: boolean;
}) {
    const { data, error } = await supabase.functions.invoke('driver-verification', {
        body: {
            action: 'run_auto_check',
            driverId: params.driverId,
            idempotencyKey: params.idempotencyKey,
            userConsentOfficial: Boolean(params.userConsentOfficial),
        },
    });

    if (error || !data?.success) {
        throw new Error(await extractEdgeError(error, data, 'Driver verification pipeline failed.'));
    }

    return data;
}

export async function invokeOfficialProviderVerification(params: {
    driverId: string;
    sessionId?: string | null;
    provider: OfficialProviderKey;
    userConsentOfficial: boolean;
}) {
    const { data, error } = await supabase.functions.invoke('driver-verification', {
        body: {
            action: 'verify_official_provider',
            driverId: params.driverId,
            sessionId: params.sessionId || null,
            provider: params.provider,
            userConsentOfficial: params.userConsentOfficial,
        },
    });

    if (error) {
        throw new Error(await extractEdgeError(error, data, 'Official verification request failed.'));
    }

    return data;
}

export async function markVerificationManualReview(params: {
    driverId: string;
    sessionId?: string | null;
    notes?: string;
}) {
    const { data, error } = await supabase.functions.invoke('driver-verification', {
        body: {
            action: 'mark_manual_review',
            driverId: params.driverId,
            sessionId: params.sessionId || null,
            notes: params.notes || '',
        },
    });
    if (error || !data?.success) {
        throw new Error(await extractEdgeError(error, data, 'Failed updating verification status.'));
    }
    return data;
}

export async function requestDriverDocumentReupload(params: {
    driverId: string;
    sessionId?: string | null;
    requestedDocuments: string[];
    notes?: string;
}) {
    const { data, error } = await supabase.functions.invoke('driver-verification', {
        body: {
            action: 'request_reupload',
            driverId: params.driverId,
            sessionId: params.sessionId || null,
            requestedDocuments: params.requestedDocuments,
            notes: params.notes || '',
        },
    });
    if (error || !data?.success) {
        throw new Error(await extractEdgeError(error, data, 'Failed sending re-upload request.'));
    }
    return data;
}

export async function recordAdminVerificationDecision(params: {
    driverId: string;
    sessionId?: string | null;
    decision: 'approved' | 'rejected' | 'suspended';
    reason?: string;
}) {
    try {
        await supabase.functions.invoke('driver-verification', {
            body: {
                action: 'record_decision_history',
                driverId: params.driverId,
                sessionId: params.sessionId || null,
                decision: params.decision,
                reason: params.reason || null,
            },
        });
    } catch {
        // Non-blocking audit extension on top of admin_update_driver_status RPC
    }
}

export async function recordVerificationReportExport(params: {
    driverId: string;
    sessionId?: string | null;
}) {
    try {
        await supabase.functions.invoke('driver-verification', {
            body: {
                action: 'record_report_export',
                driverId: params.driverId,
                sessionId: params.sessionId || null,
            },
        });
    } catch {
        // Best-effort audit record
    }
}

export async function fetchLatestDriverVerificationReport(driverId: string) {
    if (!driverId) return null;

    const [{ data: sessions }, { data: history }, { data: providerLogs }] = await Promise.all([
        supabase
            .from('driver_verification_sessions')
            .select('*')
            .eq('driver_id', driverId)
            .order('created_at', { ascending: false })
            .limit(5),
        supabase
            .from('driver_verification_history')
            .select('*')
            .eq('driver_id', driverId)
            .order('created_at', { ascending: false })
            .limit(40),
        supabase
            .from('verification_provider_logs')
            .select('*')
            .eq('driver_id', driverId)
            .order('created_at', { ascending: false })
            .limit(30),
    ]);

    const latestSession = (sessions || []).find((s) => s.status === 'completed') || sessions?.[0] || null;
    if (!latestSession) {
        return {
            session: null,
            trustScore: null,
            documents: [],
            checks: [],
            alerts: [],
            history: history || [],
            providerLogs: providerLogs || [],
            sessions: sessions || [],
        };
    }

    const [{ data: documents }, { data: checks }, { data: scoreRow }, { data: alerts }] = await Promise.all([
        supabase
            .from('driver_document_analysis')
            .select('*')
            .eq('session_id', latestSession.id)
            .order('created_at', { ascending: true }),
        supabase
            .from('driver_verification_checks')
            .select('*')
            .eq('session_id', latestSession.id)
            .order('created_at', { ascending: true }),
        supabase
            .from('driver_trust_scores')
            .select('*')
            .eq('session_id', latestSession.id)
            .maybeSingle(),
        supabase
            .from('driver_verification_alerts')
            .select('*')
            .eq('session_id', latestSession.id)
            .order('created_at', { ascending: true }),
    ]);

    return {
        session: latestSession,
        trustScore: scoreRow || null,
        documents: documents || [],
        checks: checks || [],
        alerts: alerts || [],
        history: history || [],
        providerLogs: providerLogs || [],
        sessions: sessions || [],
    };
}
