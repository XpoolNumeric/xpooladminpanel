import { supabase } from '../supabaseClient';

export type PushCopyTone = 'casual' | 'urgent' | 'professional' | 'inspirational';
export type DriverDocumentType = 'DL' | 'RC' | 'ID';

const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

interface ModelSpec {
    id: string;
    reasoning?: { effort: 'none' | 'minimal' | 'low' };
}

const LOCAL_TEXT_MODELS: ModelSpec[] = [
    { id: 'nvidia/nemotron-3.5-lightning:free', reasoning: { effort: 'none' } },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', reasoning: { effort: 'low' } },
    { id: 'liquid/lfm-3-1.7b:free' },
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', reasoning: { effort: 'none' } },
    { id: 'openrouter/free' },
];

const LOCAL_VISION_MODELS: ModelSpec[] = [
    { id: 'nvidia/nemotron-3.5-super-vl:free', reasoning: { effort: 'low' } },
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', reasoning: { effort: 'none' } },
    { id: 'google/gemma-4-26b-a4b-it:free' },
    { id: 'openrouter/free' },
];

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

function extractJsonObject(rawText: string): any {
    const cleaned = String(rawText || '')
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return JSON.parse(cleaned.slice(start, end + 1));
        }
        throw new Error('OpenRouter returned invalid JSON.');
    }
}

async function callLocalOpenRouterFallback(params: {
    models: ModelSpec[];
    messages: unknown[];
    temperature: number;
    maxTokens: number;
    title: string;
}) {
    const localKey = (import.meta as any).env?.VITE_OPENROUTER_API_KEY;
    if (!localKey || !String(localKey).trim()) {
        return null;
    }

    for (const spec of params.models) {
        try {
            const payloadBody: Record<string, unknown> = {
                model: spec.id,
                messages: params.messages,
                temperature: params.temperature,
                max_tokens: params.maxTokens,
            };
            if (spec.reasoning) {
                payloadBody.reasoning = spec.reasoning;
            }
            const response = await fetch(OPENROUTER_CHAT_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${String(localKey).trim()}`,
                    'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://xpool.app',
                    'X-Title': params.title,
                },
                body: JSON.stringify(payloadBody),
            });
            if (!response.ok) continue;
            const payload = await response.json();
            const rawContent = payload?.choices?.[0]?.message?.content;
            if (!rawContent || !String(rawContent).trim()) continue;
            return { model: spec.id, parsed: extractJsonObject(rawContent) };
        } catch {
            // Try next fallback model
        }
    }
    return null;
}

/**
 * Generates marketing/announcement push copy using OpenRouter via the authenticated
 * `admin-ai` Edge Function (with automatic fallback to `.env` `VITE_OPENROUTER_API_KEY` if needed).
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
            title: String(data.title || ''),
            message: String(data.message || ''),
            model: data.model,
        };
    }

    // Fallback to local admin .env key if configured & Edge Function returned transient error
    const localFallback = await callLocalOpenRouterFallback({
        models: LOCAL_TEXT_MODELS,
        temperature: 0.7,
        maxTokens: 1500,
        title: 'Xpool Admin Broadcast AI',
        messages: [
            {
                role: 'user',
                content: `Write a short push notification for Xpool targeted at ${params.targetAudience} (${params.category}, ${params.tone} tone). Context: title="${params.contextTitle || ''}", message="${params.contextMessage || ''}". Respond ONLY with raw JSON {"title":"<=45 chars","message":"<=150 chars"}.`,
            },
        ],
    });

    if (localFallback?.parsed) {
        return {
            title: String(localFallback.parsed.title || '').trim().slice(0, 48),
            message: String(localFallback.parsed.message || '').trim().slice(0, 160),
            model: localFallback.model,
        };
    }

    throw new Error(await parseEdgeError(error, data, 'OpenRouter push copy generation failed.'));
}

/**
 * Verifies & extracts structured text from driver KYC documents (DL, RC, Aadhaar/PAN)
 * using OpenRouter vision models via `admin-ai` (or local `.env` key fallback).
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

    const baseInstruction =
        'Extract KYC text and return ONLY valid JSON: ' +
        (params.docType === 'DL'
            ? '{"extracted_data":{"name":"","dl_number":"","dob":"YYYY-MM-DD"}}'
            : params.docType === 'RC'
            ? '{"extracted_data":{"name":"","vehicle_number":"","vehicle_class":"4-Wheeler or 2-Wheeler"}}'
            : '{"extracted_data":{"name":"","id_number":""}}');

    const userContent: unknown[] = [{ type: 'text', text: baseInstruction }];
    if (params.frontBase64) {
        userContent.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${params.frontBase64}` } });
    }
    if (params.backBase64) {
        userContent.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${params.backBase64}` } });
    }

    const localFallback = await callLocalOpenRouterFallback({
        models: LOCAL_VISION_MODELS,
        temperature: 0.1,
        maxTokens: 1500,
        title: 'Xpool Driver Proof AI',
        messages: [{ role: 'user', content: userContent }],
    });

    if (localFallback?.parsed) {
        return localFallback.parsed;
    }

    throw new Error(await parseEdgeError(error, data, `AI verification failed for ${params.docType}.`));
}
