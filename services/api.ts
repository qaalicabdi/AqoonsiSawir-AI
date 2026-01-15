export type SupportedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface GeminiClassifyRequest {
  /** Base64 image data without the data: prefix. */
  base64Data: string;
  mimeType: SupportedImageMimeType;
  prompt?: string;
}

export interface GeminiClassifyResponse {
  text: string;
  raw?: unknown;
}

export interface GeminiHttpError extends Error {
  status?: number;
  statusText?: string;
  model?: string;
  apiVersion?: string;
  apiResponse?: unknown;
}

const DEFAULT_PROMPT = `You are a professional vision classifier.

Analyze the image and return ALL of the following sections, in this exact format:

Main objects:
- <object 1>
- <object 2>

Scene:
<1–2 sentences describing the scene>

Explanation:
<1–3 sentences explaining what is happening / why you think so>

Notes:
- Be specific and concise.
- If something is unclear, write "Unknown" rather than omitting a section.
`;

function getGeminiApiKey(): string {
  // Expo standard env support: variables prefixed with EXPO_PUBLIC_ are embedded at build time.
  // Do NOT hardcode secrets in source. Note: client-side apps cannot fully hide API keys.
  const key = process.env.EXPO_PUBLIC_GEMINI_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error(
      'Missing EXPO_PUBLIC_GEMINI_API_KEY. Add it to your .env file and restart Expo.'
    );
  }
  return key.trim();
}

function getGeminiModel(): string {
  // Keep configurable because model names can vary per project/key.
  // Example: EXPO_PUBLIC_GEMINI_MODEL=gemini-1.5-flash
  const model = process.env.EXPO_PUBLIC_GEMINI_MODEL;
  // Default to a modern model; some projects have 0 quota on older/free-tier metrics.
  return (model && model.trim().length > 0 ? model.trim() : 'gemini-2.5-flash');
}

function getGeminiApiVersion(): 'v1' | 'v1beta' {
  // Gemini API has both stable and beta versions. Some models are not available on v1beta.
  // Example: EXPO_PUBLIC_GEMINI_API_VERSION=v1
  const v = process.env.EXPO_PUBLIC_GEMINI_API_VERSION;
  return v?.trim() === 'v1beta' ? 'v1beta' : 'v1';
}

function buildGenerateContentUrl(apiVersion: string, model: string, apiKey: string): string {
  return `https://generativelanguage.googleapis.com/${apiVersion}/models/${model}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;
}

async function fetchWithTimeout(
  input: RequestInfo,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

function extractGeminiText(responseJson: any): string {
  const candidates = responseJson?.candidates;
  const parts = candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';

  const texts = parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean);

  return texts.join('\n').trim();
}

function isQuotaOrRateLimitError(status: number, message?: string): boolean {
  if (status === 429) return true;
  const m = (message || '').toLowerCase();
  return m.includes('quota') || m.includes('rate limit') || m.includes('resource_exhausted');
}

function uniqueAttempts(attempts: Array<{ apiVersion: 'v1' | 'v1beta'; model: string }>) {
  const seen = new Set<string>();
  return attempts.filter((a) => {
    const key = `${a.apiVersion}:${a.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function classifyImageWithGemini(
  request: GeminiClassifyRequest
): Promise<GeminiClassifyResponse> {
  const apiKey = getGeminiApiKey();

  // Model choice: fast, high-quality multimodal by default.
  // Override with EXPO_PUBLIC_GEMINI_MODEL / EXPO_PUBLIC_GEMINI_API_VERSION when needed.
  const preferredModel = getGeminiModel();
  const preferredVersion = getGeminiApiVersion();

  const prompt = request.prompt?.trim() || DEFAULT_PROMPT;

  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: request.mimeType,
              data: request.base64Data,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024,
    },
  };

  const attempts: Array<{ apiVersion: 'v1' | 'v1beta'; model: string }> = [];
  attempts.push({ apiVersion: preferredVersion, model: preferredModel });

  // Common fix for the exact error you saw: model missing on v1beta.
  if (preferredVersion === 'v1beta') {
    attempts.push({ apiVersion: 'v1', model: preferredModel });
  }

  // Fallback model if the chosen one is not available in the project.
  // Keep these aligned with common AI Studio models.
  attempts.push({ apiVersion: 'v1', model: 'gemini-2.5-flash' });
  attempts.push({ apiVersion: 'v1', model: 'gemini-2.0-flash' });
  attempts.push({ apiVersion: 'v1', model: 'gemini-2.5-pro' });
  attempts.push({ apiVersion: 'v1', model: 'gemini-1.5-flash' });

  const dedupedAttempts = uniqueAttempts(attempts);

  let lastError: unknown = null;
  for (const attempt of dedupedAttempts) {
    const url = buildGenerateContentUrl(attempt.apiVersion, attempt.model, apiKey);

    const startedAt = Date.now();
    if (__DEV__) {
      console.log(
        `[AqoonsiSawir AI] Requesting Gemini (${attempt.apiVersion}/${attempt.model})...`
      );
    }

    let res: Response;
    try {
      res = await fetchWithTimeout(
        url,
        {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
        },
        45_000
      );
    } catch (e: any) {
      const err: GeminiHttpError = new Error(
        e?.name === 'AbortError'
          ? 'Request timed out. Check your internet connection and try again.'
          : e?.message || 'Network request failed.'
      );
      err.model = attempt.model;
      err.apiVersion = attempt.apiVersion;
      lastError = err;
      // Network errors/timeouts: stop here (retrying usually won't help immediately).
      break;
    } finally {
      if (__DEV__) {
        console.log(
          `[AqoonsiSawir AI] Gemini request finished in ${Date.now() - startedAt}ms (${attempt.apiVersion}/${attempt.model})`
        );
      }
    }

    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // ignore
    }

    if (__DEV__) {
      console.log(
        `[AqoonsiSawir AI] Gemini responded ${res.status} (${attempt.apiVersion}/${attempt.model})`
      );
    }

    if (res.ok) {
      const text = extractGeminiText(json);
      if (!text) {
        throw new Error('Gemini returned an empty response. Try a different image.');
      }
      return { text, raw: json };
    }

    const messageFromApi = json?.error?.message;
    const base = messageFromApi || `Gemini request failed (${res.status} ${res.statusText})`;
    const hint =
      res.status === 404
        ? ` Model or endpoint not found. Current: ${attempt.apiVersion}/${attempt.model}. Try setting EXPO_PUBLIC_GEMINI_API_VERSION and EXPO_PUBLIC_GEMINI_MODEL in .env and restart Expo.`
        : isQuotaOrRateLimitError(res.status, messageFromApi)
          ? ' Quota/rate limit exceeded. Check your Google AI Studio plan/billing and rate limits, then try again later.'
          : res.status === 401
            ? ' API key unauthorized. Verify your Gemini API key.'
            : res.status === 403
              ? ' Request forbidden. Ensure the Gemini API is enabled for this key/project.'
              : '';

    const err: GeminiHttpError = new Error(`${base}${hint}`.trim());
    err.status = res.status;
    err.statusText = res.statusText;
    err.model = attempt.model;
    err.apiVersion = attempt.apiVersion;
    err.apiResponse = json;

    lastError = err;

    // Retry across models for common "try another model" errors.
    // - 404: model not found / method not supported
    // - 429 or quota messages: rate limit / quota exhausted (may differ per model)
    const shouldTryNextModel = res.status === 404 || isQuotaOrRateLimitError(res.status, messageFromApi);
    if (!shouldTryNextModel) break;
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to classify image.');
}
