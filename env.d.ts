// Type declarations for Expo public environment variables.
// Keep this file committed so TypeScript knows about process.env fields.

declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_GEMINI_API_KEY?: string;
  }
}
