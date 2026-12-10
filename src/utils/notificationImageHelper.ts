export const NOTIFICATION_MEDIA_BUCKET = 'notification-media';

export const ALLOWED_NOTIFICATION_IMAGE_MIME = [
    'image/jpeg',
    'image/png',
    'image/webp',
] as const;

export const MAX_RAW_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB pre-compression limit
export const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB bucket limit
export const TARGET_OPTIMIZED_BYTES = 1200 * 1024; // ~1.2 MB target for fast FCM delivery
export const MIN_IMAGE_WIDTH = 120;
export const MIN_IMAGE_HEIGHT = 80;
export const MAX_IMAGE_DIMENSION = 1280;

export type DetectedImageFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export interface OptimizedImageResult {
    blob: Blob;
    fileName: string;
    mimeType: DetectedImageFormat;
    width: number;
    height: number;
    originalSize: number;
    optimizedSize: number;
}

export interface UploadedNotificationMedia {
    imageUrl: string;
    imagePath: string;
    width: number;
    height: number;
    originalSize: number;
    optimizedSize: number;
}

/**
 * Inspect leading file magic bytes so renamed non-image files are rejected upfront.
 */
export function detectImageSignature(bytes: Uint8Array): DetectedImageFormat | null {
    if (!bytes || bytes.length < 12) return null;

    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
    ) {
        return 'image/png';
    }

    // WebP: "RIFF" .... "WEBP"
    if (
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return 'image/webp';
    }

    return null;
}

export function sanitizeImageFileName(originalName: string, targetMime?: DetectedImageFormat): string {
    const extMap: Record<DetectedImageFormat, string> = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
    };

    const stripped = String(originalName || 'notification-image')
        .split(/[\\/]/)
        .pop() || 'notification-image';

    const dotIdx = stripped.lastIndexOf('.');
    const base = (dotIdx > 0 ? stripped.slice(0, dotIdx) : stripped)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'banner';

    const rawExt = dotIdx > 0 ? stripped.slice(dotIdx + 1).toLowerCase() : 'jpg';
    const ext = targetMime
        ? extMap[targetMime]
        : rawExt === 'jpeg' || rawExt === 'jpg'
        ? 'jpg'
        : rawExt === 'png'
        ? 'png'
        : rawExt === 'webp'
        ? 'webp'
        : 'jpg';

    return `${base}.${ext}`;
}

export function buildNotificationStoragePath(originalName: string, targetMime?: DetectedImageFormat): string {
    const safeName = sanitizeImageFileName(originalName, targetMime);
    const now = new Date();
    const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().slice(0, 12)
            : Math.random().toString(36).slice(2, 14);
    return `broadcasts/${ym}/${Date.now()}-${rand}-${safeName}`;
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function validateRawImageFile(file: File): Promise<DetectedImageFormat> {
    if (!file) {
        throw new Error('Please choose an image file.');
    }

    if (file.size <= 0) {
        throw new Error('Selected image file is empty.');
    }

    if (file.size > MAX_RAW_IMAGE_BYTES) {
        throw new Error(`Image size must be under ${formatBytes(MAX_RAW_IMAGE_BYTES)} before optimization.`);
    }

    const headerBuf = await file.slice(0, 16).arrayBuffer();
    const detected = detectImageSignature(new Uint8Array(headerBuf));

    if (!detected || !(ALLOWED_NOTIFICATION_IMAGE_MIME as readonly string[]).includes(detected)) {
        throw new Error('Unsupported format. Please upload a valid JPG, JPEG, PNG, or WebP image.');
    }

    if (
        file.type &&
        file.type !== 'image/jpg' &&
        !(ALLOWED_NOTIFICATION_IMAGE_MIME as readonly string[]).includes(file.type)
    ) {
        throw new Error('Invalid image MIME type. Only JPG, PNG, and WebP are permitted.');
    }

    return detected;
}

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Unable to decode image file. Please try another JPG, PNG, or WebP image.'));
        };
        img.src = objectUrl;
    });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: DetectedImageFormat, quality: number): Promise<Blob | null> {
    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    });
}

export async function optimizeNotificationImage(
    file: File,
    onProgress?: (pct: number) => void
): Promise<OptimizedImageResult> {
    onProgress?.(12);
    const detectedMime = await validateRawImageFile(file);
    onProgress?.(25);

    const img = await loadHtmlImage(file);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (naturalWidth < MIN_IMAGE_WIDTH || naturalHeight < MIN_IMAGE_HEIGHT) {
        throw new Error(
            `Image is too small (${naturalWidth}x${naturalHeight}px). Minimum size is ${MIN_IMAGE_WIDTH}x${MIN_IMAGE_HEIGHT}px.`
        );
    }

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(naturalWidth, naturalHeight));
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Browser canvas is unavailable for image optimization.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    onProgress?.(45);

    // Prefer WebP for optimal payload size + alpha preservation; fall back cleanly to JPEG
    let chosenMime: DetectedImageFormat = 'image/webp';
    let bestBlob: Blob | null = await canvasToBlob(canvas, 'image/webp', 0.84);

    if (!bestBlob || bestBlob.type !== 'image/webp') {
        chosenMime = detectedMime === 'image/png' ? 'image/png' : 'image/jpeg';
        bestBlob = await canvasToBlob(canvas, chosenMime, 0.86);
    }

    if (!bestBlob) {
        throw new Error('Failed to optimize image.');
    }

    // Iteratively reduce quality if larger than target size
    for (const q of [0.74, 0.62, 0.5]) {
        if (bestBlob.size <= TARGET_OPTIMIZED_BYTES) break;
        const candidate = await canvasToBlob(canvas, chosenMime === 'image/png' ? 'image/jpeg' : chosenMime, q);
        if (candidate && candidate.size < bestBlob.size) {
            bestBlob = candidate;
            if (chosenMime === 'image/png') chosenMime = 'image/jpeg';
        }
    }

    if (bestBlob.size > MAX_UPLOAD_IMAGE_BYTES) {
        throw new Error(`Optimized image still exceeds ${formatBytes(MAX_UPLOAD_IMAGE_BYTES)} limit.`);
    }

    onProgress?.(60);

    return {
        blob: bestBlob,
        fileName: sanitizeImageFileName(file.name, chosenMime),
        mimeType: chosenMime,
        width: targetWidth,
        height: targetHeight,
        originalSize: file.size,
        optimizedSize: bestBlob.size,
    };
}

export async function uploadNotificationImage(
    file: File,
    supabaseClient: any,
    options?: { onProgress?: (pct: number) => void }
): Promise<UploadedNotificationMedia> {
    const onProgress = options?.onProgress;
    const optimized = await optimizeNotificationImage(file, onProgress);

    onProgress?.(72);
    const storagePath = buildNotificationStoragePath(optimized.fileName, optimized.mimeType);

    const { error: uploadError } = await supabaseClient.storage
        .from(NOTIFICATION_MEDIA_BUCKET)
        .upload(storagePath, optimized.blob, {
            contentType: optimized.mimeType,
            cacheControl: '31536000',
            upsert: false,
        });

    if (uploadError) {
        throw new Error(uploadError.message || 'Failed to upload notification image.');
    }

    onProgress?.(92);
    const { data: publicUrlData } = supabaseClient.storage
        .from(NOTIFICATION_MEDIA_BUCKET)
        .getPublicUrl(storagePath);

    const imageUrl = publicUrlData?.publicUrl;
    if (!imageUrl) {
        throw new Error('Uploaded image succeeded, but public URL could not be resolved.');
    }

    onProgress?.(100);
    return {
        imageUrl,
        imagePath: storagePath,
        width: optimized.width,
        height: optimized.height,
        originalSize: optimized.originalSize,
        optimizedSize: optimized.optimizedSize,
    };
}

export async function cleanupUnusedNotificationImage(
    imagePath: string | null | undefined,
    supabaseClient: any
): Promise<void> {
    if (!imagePath) return;
    try {
        await supabaseClient.functions.invoke('broadcast-notification', {
            body: { action: 'cleanup_media', imagePath },
        });
    } catch {
        // Fallback direct admin storage removal if Edge Function call cannot execute
        try {
            await supabaseClient.storage.from(NOTIFICATION_MEDIA_BUCKET).remove([imagePath]);
        } catch {
            // Non-fatal cleanup best-effort
        }
    }
}
