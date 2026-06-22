// Type declarations for Expo public environment variables.
// Keep this file committed so TypeScript knows about process.env fields.

declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_GEMINI_API_KEY?: string;
    EXPO_PUBLIC_GEMINI_MODEL?: string;
    EXPO_PUBLIC_GEMINI_API_VERSION?: "v1" | "v1beta" | string;
    EXPO_PUBLIC_GEMINI_TIMEOUT_MS?: string;
    EXPO_PUBLIC_BACKEND_URL?: string;
    EXPO_PUBLIC_USER_ID?: string;
  }
}
