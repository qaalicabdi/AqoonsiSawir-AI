export type SupportedImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export type AuthenticityLabel =
  | "AI-generated"
  | "Real photo"
  | "Real image"
  | "Unknown";

export interface GeminiAnalyzeRequest {
  /** Base64 image data without the data: prefix. */
  base64Data: string;
  mimeType: SupportedImageMimeType;
}

export interface ImageAnalysisResult {
  objects: string[];
  scene: string;
  authenticity: {
    label: AuthenticityLabel;
    reasons: string[];
  };
  /** Raw text returned by Gemini (for debugging / sharing). */
  rawText: string;
  raw?: unknown;
}

export interface GeminiHttpError extends Error {
  status?: number;
  statusText?: string;
  model?: string;
  apiVersion?: string;
  apiResponse?: unknown;
}

// Required by spec: include this prompt when calling Gemini.
const REQUIRED_PROMPT =
  "Analyze this image and return three items:\n\n1. The main objects in the image\n\n2. The scene description\n\n3. Whether the image is AI-generated or a real photo. Answer clearly as ‘AI-generated’ or ‘Real photo’ and explain 2–3 reasons.";

// User-requested strict authenticity prompt to avoid ambiguous/missing labels.
const AUTHENTICITY_STRICT_PROMPT = `Analyze the uploaded image and determine whether it is AI-generated or a real photograph.

Respond in this exact format:
- Authenticity: AI-generated OR Real image
- Reason 1:
- Reason 2:
- Reason 3 (optional)

Base your decision on visual artifacts, lighting consistency, textures, shadows, symmetry, details like hands or text, and overall realism. Be concise and professional.`;

// To make parsing reliable across models/versions, request a strict plain-text shape.
// (Some Gemini REST endpoints reject JSON-specific response config fields.)
const FORMAT_INSTRUCTIONS = `\n\nReturn your answer in EXACTLY this format (no markdown):\nObject:\n- <object 1>\n- <object 2>\nScene:\n<2–4 sentences>\nAuthenticity: <AI-generated or Real photo>\nReasons:\n- <reason 1>\n- <reason 2>\n- <reason 3>`;

// Add stricter guidance to reduce "Unknown" and improve detail.
const DETAIL_RULES = `\n\nRules:\n- Object: include 6–12 items when possible (most important first).\n- Scene: write 2–4 sentences including indoor/outdoor and setting (e.g., room, street, landscape), plus notable context (lighting, viewpoint, materials/text) if visible.\n- Authenticity: ALWAYS choose exactly one label: AI-generated or Real photo.\n- Reasons: ALWAYS provide exactly 3 short, concrete reasons (visual cues). If you are unsure, still pick the most likely label and include a reason indicating low confidence.`;

const REPAIR_INSTRUCTIONS = `\n\nYour last answer may have missed some sections.\nNow output ALL sections again in the exact required format.\nIf you are uncertain about Scene or Authenticity, make the best guess (do not write Unknown for Authenticity) and include a reason mentioning low confidence.`;

function getGeminiApiKey(): string {
  // Expo env support: EXPO_PUBLIC_* is embedded at build time.
  // Do NOT hardcode secrets in source.
  const key = process.env.EXPO_PUBLIC_GEMINI_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error(
      "Missing EXPO_PUBLIC_GEMINI_API_KEY. Add it to your .env file and restart Expo.",
    );
  }
  return key.trim();
}

function getGeminiModel(): string {
  // Keep configurable because model names and availability can vary.
  // Example: EXPO_PUBLIC_GEMINI_MODEL=gemini-2.0-flash
  const model = process.env.EXPO_PUBLIC_GEMINI_MODEL;
  return model && model.trim().length > 0 ? model.trim() : "gemini-2.0-flash";
}

function getGeminiApiVersion(): "v1" | "v1beta" {
  const v = process.env.EXPO_PUBLIC_GEMINI_API_VERSION;
  return v?.trim() === "v1beta" ? "v1beta" : "v1";
}

function getGeminiTimeoutMs(): number {
  const raw = process.env.EXPO_PUBLIC_GEMINI_TIMEOUT_MS;
  const parsed = Number(raw);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 90_000;
  }

  // Keep sane operational bounds: 15s .. 3min
  return Math.min(180_000, Math.max(15_000, Math.floor(parsed)));
}

function estimateBase64Bytes(base64Data: string): number {
  const clean = (base64Data || "").replace(/\s+/g, "");
  if (!clean) return 0;

  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

function buildGenerateContentUrl(
  apiVersion: string,
  model: string,
  apiKey: string,
): string {
  return `https://generativelanguage.googleapis.com/${apiVersion}/models/${model}:generateContent?key=${encodeURIComponent(
    apiKey,
  )}`;
}

function buildListModelsUrl(apiVersion: string, apiKey: string): string {
  return `https://generativelanguage.googleapis.com/${apiVersion}/models?key=${encodeURIComponent(
    apiKey,
  )}`;
}

async function fetchWithTimeout(
  input: RequestInfo,
  init: RequestInit,
  timeoutMs: number,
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
  const parts = responseJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";

  const texts = parts
    .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
    .filter(Boolean);

  return texts.join("\n").trim();
}

function stripCodeFences(s: string): string {
  const trimmed = s.trim();
  // Remove ```json ... ``` or ``` ... ``` wrappers if the model returns them.
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function normalizeBullets(s: string): string {
  return s.replace(/\r\n/g, "\n");
}

function extractJsonObjectString(s: string): string {
  const text = stripCodeFences(s);
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return text;
  return text.slice(first, last + 1);
}

function normalizeAuthenticityLabel(label: unknown): AuthenticityLabel {
  const v = typeof label === "string" ? label.trim() : "";
  if (v === "AI-generated") return "AI-generated";
  if (v === "Real photo") return "Real photo";
  if (v === "Real image") return "Real image";
  // Be forgiving for minor variations.
  const lower = v.toLowerCase();
  if (lower.includes("ai")) return "AI-generated";
  if (lower.includes("real")) {
    // Prefer the wording the user requested.
    return lower.includes("image") ? "Real image" : "Real photo";
  }
  return "Unknown";
}

function parseAuthenticityOnly(textRaw: string): {
  label: AuthenticityLabel;
  reasons: string[];
} {
  const text = normalizeBullets(stripCodeFences(textRaw));

  const labelLine =
    text.match(/^\s*-\s*authenticity\s*:\s*(.+)$/im)?.[1]?.trim() ??
    text.match(/^\s*authenticity\s*:\s*(.+)$/im)?.[1]?.trim() ??
    "";

  const label = normalizeAuthenticityLabel(
    labelLine ||
      text.match(/\b(ai\s*[- ]?generated|real\s*image|real\s*photo)\b/i)?.[0],
  );

  const reason1 =
    text.match(/^\s*-?\s*reason\s*1\s*:\s*(.*)$/im)?.[1]?.trim() ?? "";
  const reason2 =
    text.match(/^\s*-?\s*reason\s*2\s*:\s*(.*)$/im)?.[1]?.trim() ?? "";
  const reason3 =
    text
      .match(/^\s*-?\s*reason\s*3\s*(?:\(optional\))?\s*:\s*(.*)$/im)?.[1]
      ?.trim() ?? "";

  const reasons = [reason1, reason2, reason3]
    .map(stripBulletPrefix)
    .filter(Boolean)
    .slice(0, 3);

  // Fallback: capture up to 3 bullet lines after a Reasons header.
  if (reasons.length < 2) {
    const bulletReasons = extractSectionLines(text, /^reasons?\s*[:\-]?\s*$/i)
      .map(stripBulletPrefix)
      .filter(Boolean)
      .slice(0, 3);
    if (bulletReasons.length > reasons.length) {
      return { label, reasons: bulletReasons };
    }
  }

  return { label, reasons };
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter((x) => x.length > 0);
}

function asStringArrayLoose(v: unknown): string[] {
  if (Array.isArray(v)) return asStringArray(v);
  if (typeof v === "string") {
    // Sometimes the model returns a comma-separated string.
    return v
      .split(/\s*,\s*/g)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

function getCaseInsensitive(obj: any, key: string): any {
  if (!obj || typeof obj !== "object") return undefined;
  if (key in obj) return obj[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower) return obj[k];
  }
  return undefined;
}

function parseFromLabeledText(
  textRaw: string,
): Omit<ImageAnalysisResult, "raw" | "rawText"> {
  const text = normalizeBullets(stripCodeFences(textRaw));

  // Support both single-line and multi-line section variants.
  const objectLine =
    text.match(/^objects?\s*(?:[:\-])\s*(.+)$/im)?.[1]?.trim() ??
    text.match(/^main\s+objects?\s*(?:[:\-])\s*(.+)$/im)?.[1]?.trim() ??
    "";

  const objectLinesBlock = extractSectionLines(text, /^objects?\s*[:\-]?\s*$/i)
    .map(stripBulletPrefix)
    .filter(Boolean);

  const sceneLine =
    text
      .match(/^scene(?:\s+description)?\s*(?:[:\-])\s*(.+)$/im)?.[1]
      ?.trim() ??
    text.match(/^setting\s*(?:[:\-])\s*(.+)$/im)?.[1]?.trim() ??
    "";

  const sceneLinesBlock = extractSectionLines(
    text,
    /^(scene(?:\s+description)?|setting)\s*[:\-]?\s*$/i,
  )
    .map(stripBulletPrefix)
    .filter(Boolean);

  const authLine =
    text
      .match(/^authenticity(?:\s+check)?\s*(?:[:\-])\s*(.+)$/im)?.[1]
      ?.trim() ??
    text
      .match(
        /^(verdict|ai\s*detector|classification)\s*(?:[:\-])\s*(.+)$/im,
      )?.[2]
      ?.trim() ??
    "";

  const objectsFromLine = objectLine
    ? objectLine
        .split(/\s*,\s*/g)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.toLowerCase() !== "unknown")
    : [];

  const objects = (
    objectLinesBlock.length > 0 ? objectLinesBlock : objectsFromLine
  ).slice(0, 20);

  const sceneFromBlock =
    sceneLinesBlock.length > 0 ? sceneLinesBlock.join(" ") : "";
  const sceneCandidate = sceneFromBlock || sceneLine;
  const scene =
    sceneCandidate && sceneCandidate.toLowerCase() !== "unknown"
      ? sceneCandidate
      : "Unknown";
  const labelFromLine = normalizeAuthenticityLabel(authLine);
  const labelFromAnywhere = normalizeAuthenticityLabel(
    text.match(/\b(ai\s*[- ]?generated|real\s*photo)\b/i)?.[0],
  );
  const label = labelFromLine !== "Unknown" ? labelFromLine : labelFromAnywhere;

  const reasonsBlock = extractSectionLines(text, /^reasons\s*:/i)
    .map(stripBulletPrefix)
    .filter(Boolean)
    .slice(0, 3);

  return {
    objects,
    scene,
    authenticity: {
      label,
      reasons: reasonsBlock,
    },
  };
}

function extractSectionLines(text: string, header: RegExp): string[] {
  const lines = normalizeBullets(text).split("\n");
  const startIdx = lines.findIndex((l) => header.test(l.trim()));
  if (startIdx === -1) return [];

  const out: string[] = [];
  let started = false;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();

    // stop if next header-like section begins
    if (
      /^(objects?|main objects?|scene(?:\s+description)?|setting|authenticity(?:\s+check)?|verdict|ai\s*image\s*detection|ai\s*detector|classification|reasons?)\s*[:\-]/i.test(
        line,
      )
    ) {
      break;
    }

    // Some responses include an empty line immediately after the header.
    // Skip leading blanks; once we started, a blank ends the section.
    if (!line) {
      if (started) break;
      continue;
    }

    started = true;
    out.push(line);
  }
  return out;
}

function isResultIncomplete(
  parsed: Omit<ImageAnalysisResult, "raw" | "rawText">,
): boolean {
  // Objects often parse fine; we mainly care that Scene and Authenticity are present.
  if (!parsed.scene || parsed.scene === "Unknown") return true;
  if (parsed.authenticity.label === "Unknown") return true;
  if (!parsed.authenticity.reasons || parsed.authenticity.reasons.length < 2)
    return true;
  return false;
}

function isAuthenticityIncomplete(
  parsed: Omit<ImageAnalysisResult, "raw" | "rawText">,
): boolean {
  if (parsed.authenticity.label === "Unknown") return true;
  if (!parsed.authenticity.reasons || parsed.authenticity.reasons.length < 2)
    return true;
  return false;
}

function stripBulletPrefix(line: string): string {
  return line.replace(/^[-•*\u2022]+\s*/g, "").trim();
}

function parseAnalysisFromText(
  rawText: string,
): Omit<ImageAnalysisResult, "raw" | "rawText"> {
  // First try strict labeled text parsing (most reliable across endpoints).
  const labeled = parseFromLabeledText(rawText);
  const labeledLooksUseful =
    labeled.objects.length > 0 ||
    labeled.scene !== "Unknown" ||
    labeled.authenticity.label !== "Unknown" ||
    labeled.authenticity.reasons.length > 0;
  if (labeledLooksUseful) return labeled;

  const jsonString = extractJsonObjectString(rawText);

  let parsed: any = null;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    // Non-JSON fallback parser: try to extract info from a plain-text response.
    const text = normalizeBullets(rawText);

    const objectsLines = extractSectionLines(
      text,
      /^(objects?|main objects?)\s*:/i,
    )
      .map(stripBulletPrefix)
      .filter(Boolean);

    const sceneLines = extractSectionLines(text, /^scene\s*:/i)
      .map(stripBulletPrefix)
      .filter(Boolean);

    const reasonsLines = extractSectionLines(text, /^reasons?\s*:/i)
      .map(stripBulletPrefix)
      .filter(Boolean)
      .slice(0, 3);

    const labelMatch = text.match(/\b(ai\s*[- ]?generated|real\s*photo)\b/i);
    const label = normalizeAuthenticityLabel(labelMatch?.[0]);

    const scene = sceneLines.length > 0 ? sceneLines.join(" ") : "Unknown";
    const objects = objectsLines.length > 0 ? objectsLines : [];

    // If no explicit reasons section, try to pick 2-3 bullet lines near authenticity.
    let reasons = reasonsLines;
    if (reasons.length === 0) {
      const authLines = extractSectionLines(text, /^authenticity\s*:/i);
      reasons = authLines
        .map(stripBulletPrefix)
        .filter(
          (l) =>
            l.length > 0 && !/\b(ai\s*[- ]?generated|real\s*photo)\b/i.test(l),
        )
        .slice(0, 3);
    }

    return {
      objects,
      scene,
      authenticity: {
        label,
        reasons,
      },
    };
  }

  const objects = asStringArrayLoose(
    getCaseInsensitive(parsed, "objects") ??
      getCaseInsensitive(parsed, "object") ??
      getCaseInsensitive(parsed, "main_objects") ??
      getCaseInsensitive(parsed, "mainObjects"),
  );

  const sceneRaw =
    getCaseInsensitive(parsed, "scene") ??
    getCaseInsensitive(parsed, "scene_description") ??
    getCaseInsensitive(parsed, "sceneDescription");
  const scene =
    typeof sceneRaw === "string" && sceneRaw.trim()
      ? sceneRaw.trim()
      : "Unknown";

  const authRaw =
    getCaseInsensitive(parsed, "authenticity") ??
    getCaseInsensitive(parsed, "auth");
  const label = normalizeAuthenticityLabel(
    typeof authRaw === "string"
      ? authRaw
      : getCaseInsensitive(authRaw, "label"),
  );
  const reasons = asStringArrayLoose(
    getCaseInsensitive(authRaw, "reasons") ??
      getCaseInsensitive(parsed, "reasons"),
  ).slice(0, 3);

  return {
    objects,
    scene,
    authenticity: {
      label,
      reasons,
    },
  };
}

function isQuotaOrRateLimitError(status: number, message?: string): boolean {
  if (status === 429) return true;
  const m = (message || "").toLowerCase();
  return (
    m.includes("quota") ||
    m.includes("rate limit") ||
    m.includes("resource_exhausted")
  );
}

function isOverloadedOrTransientError(
  status: number,
  message?: string,
): boolean {
  // Gemini sometimes returns 503 + "model is overloaded".
  // Treat this as transient and try another model or retry briefly.
  if (status === 503) return true;
  const m = (message || "").toLowerCase();
  return (
    m.includes("overloaded") ||
    m.includes("unavailable") ||
    m.includes("try again later") ||
    m.includes("temporarily")
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function isModelNotFoundError(status: number, message?: string): boolean {
  if (status !== 404) return false;
  const m = (message || "").toLowerCase();
  return (
    m.includes("not found") ||
    m.includes("is not supported") ||
    m.includes("call listmodels")
  );
}

function uniqueAttempts(
  attempts: Array<{ apiVersion: "v1" | "v1beta"; model: string }>,
) {
  const seen = new Set<string>();
  return attempts.filter((a) => {
    const key = `${a.apiVersion}:${a.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function listModelsForGenerateContent(apiKey: string): Promise<string[]> {
  // ListModels is best-effort and may not be enabled on some keys/projects.
  // We only use it as a fallback when a configured model isn't found.
  const url = buildListModelsUrl("v1", apiKey);
  const res = await fetchWithTimeout(url, { method: "GET" }, 15_000);
  if (!res.ok) return [];

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    return [];
  }

  const models = Array.isArray(json?.models) ? json.models : [];
  const names: string[] = [];

  for (const m of models) {
    const name = typeof m?.name === "string" ? m.name : "";
    if (!name) continue;

    // Filter to Gemini family models; exclude embeddings and text-only helpers when possible.
    const lower = name.toLowerCase();
    if (!lower.includes("gemini")) continue;
    if (lower.includes("embedding")) continue;

    // supportedGenerationMethods typically includes generateContent.
    const methods = Array.isArray(m?.supportedGenerationMethods)
      ? m.supportedGenerationMethods
      : Array.isArray(m?.supported_generation_methods)
        ? m.supported_generation_methods
        : [];

    if (!methods.includes("generateContent")) continue;

    // API returns names like "models/gemini-1.5-flash"; we want the short id.
    const shortName = name.startsWith("models/")
      ? name.slice("models/".length)
      : name;
    names.push(shortName);
  }

  return names;
}

function buildBody(
  apiVersion: "v1" | "v1beta",
  req: GeminiAnalyzeRequest,
  promptOverride?: string,
): Record<string, unknown> {
  const prompt =
    promptOverride ?? `${REQUIRED_PROMPT}${FORMAT_INSTRUCTIONS}${DETAIL_RULES}`;

  // Use the same shape as the previously working implementation on this project.
  // generativelanguage v1 expects snake_case inline_data.
  const imagePart = {
    inline_data: {
      mime_type: req.mimeType,
      data: req.base64Data,
    },
  };

  return {
    contents: [
      {
        role: "user",
        parts: [{ text: prompt }, imagePart],
      },
    ],
    generationConfig: {
      temperature: 0.0,
      // Reduce max tokens to speed up model response time for shorter, structured replies.
      maxOutputTokens: 400,
    },
  };
}

export async function analyzeImageWithGemini(
  request: GeminiAnalyzeRequest,
): Promise<ImageAnalysisResult> {
  const apiKey = getGeminiApiKey();
  const preferredModel = getGeminiModel();
  const preferredVersion = getGeminiApiVersion();
  const timeoutMs = getGeminiTimeoutMs();

  const approxBytes = estimateBase64Bytes(request.base64Data);
  const maxBytes = 10 * 1024 * 1024;
  if (approxBytes > maxBytes) {
    throw new Error(
      "Selected image is too large for reliable mobile/web upload. Please choose a smaller image (about 10MB or less) and try again.",
    );
  }

  async function runAttempts(
    attempts: Array<{ apiVersion: "v1" | "v1beta"; model: string }>,
  ): Promise<ImageAnalysisResult | null> {
    const dedupedAttempts = uniqueAttempts(attempts);
    let lastError: unknown = null;

    for (const attempt of dedupedAttempts) {
      const url = buildGenerateContentUrl(
        attempt.apiVersion,
        attempt.model,
        apiKey,
      );
      const body = buildBody(attempt.apiVersion, request);

      // Retry a couple of times on transient overload before moving on to other models.
      const maxTransientRetries = 2;
      let transientTry = 0;

      while (true) {
        let res: Response;
        try {
          res = await fetchWithTimeout(
            url,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            },
            timeoutMs,
          );
        } catch (e: any) {
          const message =
            typeof e?.message === "string" ? e.message.toLowerCase() : "";
          const isLikelyNetworkFetchFailure =
            message.includes("failed to fetch") ||
            message.includes("network request failed") ||
            message.includes("load failed");

          const err: GeminiHttpError = new Error(
            e?.name === "AbortError"
              ? `Request timed out after ${Math.round(timeoutMs / 1000)}s. Check internet quality, try a smaller image, or set EXPO_PUBLIC_GEMINI_TIMEOUT_MS to a higher value.`
              : isLikelyNetworkFetchFailure
                ? "Network fetch failed before Gemini responded. Check internet/VPN/ad-block/proxy settings and try again."
                : e?.message || "Network request failed.",
          );
          err.model = attempt.model;
          err.apiVersion = attempt.apiVersion;
          lastError = err;
          // Network errors/timeouts: stop trying further attempts (usually not model-specific).
          throw err;
        }

        let json: any = null;
        try {
          json = await res.json();
        } catch {
          // ignore
        }

        if (res.ok) {
          const rawText = extractGeminiText(json);
          if (!rawText) {
            throw new Error(
              "Gemini returned an empty response. Try a different image.",
            );
          }

          const parsed = parseAnalysisFromText(rawText);

          // If the main response missed authenticity, run a strict authenticity-only pass
          // using the user-requested format, then merge it back.
          if (isAuthenticityIncomplete(parsed)) {
            try {
              const authBody = buildBody(
                attempt.apiVersion,
                request,
                AUTHENTICITY_STRICT_PROMPT,
              );
              const authRes = await fetchWithTimeout(
                url,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(authBody),
                },
                timeoutMs,
              );

              let authJson: any = null;
              try {
                authJson = await authRes.json();
              } catch {
                // ignore
              }

              if (authRes.ok) {
                const authText = extractGeminiText(authJson);
                if (authText) {
                  const authParsed = parseAuthenticityOnly(authText);
                  if (
                    authParsed.label !== "Unknown" &&
                    authParsed.reasons.length >= 2
                  ) {
                    const merged = {
                      ...parsed,
                      authenticity: {
                        label: authParsed.label,
                        reasons: authParsed.reasons,
                      },
                    };

                    // If everything is now complete, return merged without needing a repair pass.
                    if (!isResultIncomplete(merged)) {
                      return {
                        ...merged,
                        rawText,
                        raw: json,
                      };
                    }
                  }
                }
              }
            } catch {
              // Ignore auth-only errors and continue with repair/model fallback.
            }
          }

          // If Gemini omitted Scene/Authenticity, do a one-time repair pass with a stricter prompt.
          if (isResultIncomplete(parsed)) {
            try {
              const repairPrompt = `${REQUIRED_PROMPT}${FORMAT_INSTRUCTIONS}${DETAIL_RULES}${REPAIR_INSTRUCTIONS}\n\nPrevious answer:\n${rawText}`;
              const repairBody = buildBody(
                attempt.apiVersion,
                request,
                repairPrompt,
              );
              const repairRes = await fetchWithTimeout(
                url,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(repairBody),
                },
                timeoutMs,
              );

              let repairJson: any = null;
              try {
                repairJson = await repairRes.json();
              } catch {
                // ignore
              }

              if (repairRes.ok) {
                const repairText = extractGeminiText(repairJson);
                if (repairText) {
                  const repairedParsed = parseAnalysisFromText(repairText);
                  if (!isResultIncomplete(repairedParsed)) {
                    return {
                      ...repairedParsed,
                      rawText: repairText,
                      raw: repairJson,
                    };
                  }
                }
              }
            } catch {
              // Ignore repair errors and continue trying other models.
            }

            // Continue to next model instead of returning incomplete data.
            break;
          }

          return {
            ...parsed,
            rawText,
            raw: json,
          };
        }

        const messageFromApi = json?.error?.message;
        const base =
          messageFromApi ||
          `Gemini request failed (${res.status} ${res.statusText})`;
        const hint =
          res.status === 404
            ? ` Model or endpoint not found. Current: ${attempt.apiVersion}/${attempt.model}. Try setting EXPO_PUBLIC_GEMINI_API_VERSION and EXPO_PUBLIC_GEMINI_MODEL in .env and restart Expo.`
            : isQuotaOrRateLimitError(res.status, messageFromApi)
              ? " Quota/rate limit exceeded. Check your Google AI Studio plan/billing and rate limits, then try again later."
              : isOverloadedOrTransientError(res.status, messageFromApi)
                ? " Model is busy/overloaded. Retrying and/or trying another model..."
                : res.status === 401
                  ? " API key unauthorized. Verify your Gemini API key."
                  : res.status === 403
                    ? " Request forbidden. Ensure the Gemini API is enabled for this key/project."
                    : "";

        const err: GeminiHttpError = new Error(`${base}${hint}`.trim());
        err.status = res.status;
        err.statusText = res.statusText;
        err.model = attempt.model;
        err.apiVersion = attempt.apiVersion;
        err.apiResponse = json;

        lastError = err;

        const shouldTryNextModel =
          res.status === 404 ||
          isQuotaOrRateLimitError(res.status, messageFromApi) ||
          isOverloadedOrTransientError(res.status, messageFromApi);

        if (!shouldTryNextModel) {
          throw err;
        }

        // If transient overload, retry the same model a couple times with short backoff.
        if (
          isOverloadedOrTransientError(res.status, messageFromApi) &&
          transientTry < maxTransientRetries
        ) {
          const backoffMs = 600 * Math.pow(2, transientTry); // 600ms, 1200ms
          transientTry += 1;
          await sleep(backoffMs);
          continue;
        }

        // Move on to next model/version.
        break;
      }
    }

    if (lastError)
      throw lastError instanceof Error
        ? lastError
        : new Error("Gemini request failed.");
    return null;
  }

  // Pass 1: try preferred model/version first, then v1 fallbacks.
  const attempts1: Array<{ apiVersion: "v1" | "v1beta"; model: string }> = [];
  attempts1.push({ apiVersion: preferredVersion, model: preferredModel });

  // If user chose v1beta, try v1 automatically (common availability mismatch).
  if (preferredVersion === "v1beta") {
    attempts1.push({ apiVersion: "v1", model: preferredModel });
  }

  // Static v1 fallbacks (avoid v1beta fallbacks unless explicitly chosen).
  attempts1.push({ apiVersion: "v1", model: "gemini-2.5-flash" });
  attempts1.push({ apiVersion: "v1", model: "gemini-2.0-flash" });
  attempts1.push({ apiVersion: "v1", model: "gemini-2.5-pro" });
  attempts1.push({ apiVersion: "v1", model: "gemini-1.5-flash" });
  attempts1.push({ apiVersion: "v1", model: "gemini-1.5-pro" });

  try {
    const r1 = await runAttempts(attempts1);
    if (r1) return r1;
  } catch (e: any) {
    // If the error is a model-not-found scenario, we do a best-effort ListModels fallback.
    const status = typeof e?.status === "number" ? e.status : undefined;
    const message = typeof e?.message === "string" ? e.message : undefined;
    if (!isModelNotFoundError(status ?? 0, message)) {
      throw e;
    }

    const available = await listModelsForGenerateContent(apiKey);
    if (available.length === 0) throw e;

    // Prefer known vision-capable models if present, otherwise try whatever ListModels returned.
    const preferredOrder = [
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-1.5-flash",
      "gemini-1.5-pro",
      "gemini-2.5-pro",
    ];

    const ordered = [
      ...preferredOrder.filter((m) => available.includes(m)),
      ...available.filter((m) => !preferredOrder.includes(m)),
    ].slice(0, 8);

    const attempts2 = ordered.map((model) => ({
      apiVersion: "v1" as const,
      model,
    }));
    return await runAttempts(attempts2).then((r) => r as ImageAnalysisResult);
  }

  throw new Error("Failed to analyze image.");
}
