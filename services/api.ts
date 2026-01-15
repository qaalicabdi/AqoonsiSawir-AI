// Backward-compatible exports.
// New work should use `services/gemini.ts` directly.
export {
    analyzeImageWithGemini,
    type AuthenticityLabel,
    type GeminiAnalyzeRequest,
    type GeminiHttpError,
    type ImageAnalysisResult,
    type SupportedImageMimeType
} from './gemini';

// Compatibility wrapper for older UI code.
// Returns the raw text so existing screens can keep rendering a single block if needed.
import type { GeminiAnalyzeRequest, ImageAnalysisResult } from './gemini';
import { analyzeImageWithGemini } from './gemini';

export interface GeminiClassifyResponse {
  text: string;
  raw?: unknown;
}

export async function classifyImageWithGemini(
  request: GeminiAnalyzeRequest
): Promise<GeminiClassifyResponse> {
  const res: ImageAnalysisResult = await analyzeImageWithGemini(request);
  return { text: res.rawText, raw: res.raw };
}
