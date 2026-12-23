import { supabase } from '../supabaseClient';

export type PushCopyTone = 'casual' | 'urgent' | 'professional' | 'inspirational';
export type DriverDocumentType = 'DL' | 'RC' | 'ID';

async function parseEdgeError(error: any, data: any, fallback: string): Promise<string> {
    if (data?.message) return String(data.message);
    if (data?.error && typeof data.error === 'string') return String(data.error);
    try {
        if (error?.context && typeof error.context.json === 'function') {
            const parsed = await error.context.json();
            if (parsed?.message) return String(parsed.message);
            if (parsed?.error) return String(parsed.error);
        }
    } catch {
        // Ignore non-JSON body
    }
    return error?.message || fallback;
}

/**
 * Generates marketing/announcement push copy exclusively via the authenticated
 * `admin-ai` Edge Function. No AI provider credentials are ever shipped to browsers.
 */
export async function generatePushCopyWithOpenRouter(params: {
    targetAudience: 'all' | 'drivers' | 'passengers';
    category: 'offers' | 'updates' | 'safety';
    tone: PushCopyTone;
    contextTitle?: string;
    contextMessage?: string;
}): Promise<{ title: string; message: string; model?: string }> {
    const { data, error } = await supabase.functions.invoke('admin-ai', {
        body: {
            mode: 'push_copy',
            ...params,
        },
    });

    if (!error && data?.success) {
        return {
            title: String(data.title || '').trim().slice(0, 48),
            message: String(data.message || '').trim().slice(0, 160),
            model: data.model,
        };
    }

    throw new Error(await parseEdgeError(error, data, 'Push copy generation failed via admin-ai Edge Function.'));
}

/**
 * Verifies & extracts structured text from driver KYC documents (DL, RC, Aadhaar/PAN)
 * exclusively via the authenticated `admin-ai` Edge Function.
 */
export async function verifyDriverDocumentWithOpenRouter(params: {
    docType: DriverDocumentType;
    frontBase64?: string | null;
    backBase64?: string | null;
}): Promise<{ extracted_data?: Record<string, string> } | null> {
    if (!params.frontBase64 && !params.backBase64) return null;

    const { data, error } = await supabase.functions.invoke('admin-ai', {
        body: {
            mode: 'document_ocr',
            ...params,
        },
    });

    if (!error && data?.success) {
        return data.result || null;
    }

    throw new Error(await parseEdgeError(error, data, `AI verification failed for ${params.docType}.`));
}
