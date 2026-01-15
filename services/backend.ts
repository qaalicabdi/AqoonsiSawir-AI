import type { ImageAnalysisResult, SupportedImageMimeType } from '@/services/api';
import { getInstallId } from '@/services/device-id';

function getBackendUrl(): string | null {
  const url = process.env.EXPO_PUBLIC_BACKEND_URL;
  if (!url || url.trim().length === 0) return null;
  return url.trim().replace(/\/+$/, '');
}

async function getUserId(): Promise<string> {
  // Optional override for testing or if you have a real login system.
  const userId = process.env.EXPO_PUBLIC_USER_ID;
  if (userId && userId.trim().length > 0) return userId.trim();

  // Default: privacy-friendly per-install id.
  return await getInstallId();
}

function mimeToFilename(mimeType: SupportedImageMimeType): string {
  const ext =
    mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/webp'
        ? 'webp'
        : 'jpg';

  return `analysis_${Date.now()}.${ext}`;
}

function normalizeAuthenticity(label: string): 'AI-generated' | 'Real image' | string {
  if (label === 'AI-generated') return 'AI-generated';
  if (label === 'Real image') return 'Real image';
  if (label === 'Real photo') return 'Real image';

  const lower = label.toLowerCase();
  if (lower.includes('ai')) return 'AI-generated';
  if (lower.includes('real')) return 'Real image';
  return label;
}

export async function logAnalysisToExcelBackend(params: {
  imageUri: string;
  imageMimeType: SupportedImageMimeType;
  result: ImageAnalysisResult;
}): Promise<{ ok: boolean; row?: number; excel_path?: string } | null> {
  const backendUrl = getBackendUrl();
  if (!backendUrl) return null;

  const form = new FormData();

  form.append(
    'image',
    {
      uri: params.imageUri,
      name: mimeToFilename(params.imageMimeType),
      type: params.imageMimeType,
    } as any
  );

  form.append('user_id', await getUserId());
  form.append('authenticity', normalizeAuthenticity(params.result.authenticity.label));
  form.append('reasons', JSON.stringify(params.result.authenticity.reasons.slice(0, 3)));
  form.append('created_at', new Date().toISOString());

  const res = await fetch(`${backendUrl}/analysis`, {
    method: 'POST',
    body: form,
    // Do NOT set Content-Type manually for FormData in React Native.
  });

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // ignore
  }

  if (!res.ok) {
    const message = json?.detail || json?.message || `Backend error (${res.status})`;
    throw new Error(message);
  }

  return json;
}
