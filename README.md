# AqoonsiSawir AI

Professional React Native (Expo) mobile app that lets you pick an image (camera or gallery), sends it to Google Gemini (multimodal), and renders a clean result card with:

- Objects detected
- Scene description
- Authenticity check (AI-generated vs Real photo + 2–3 reasons)

## Requirements

- Node.js + npm
- Expo CLI (via `npx expo` is fine)
- A Google Gemini API key

## Setup

1) Install dependencies

```bash
npm install
```

2) Configure your API key

- Copy `.env.example` to `.env`
- Set `EXPO_PUBLIC_GEMINI_API_KEY`

```bash
cp .env.example .env
```

3) Start the app

```bash
npx expo start
```

Open in Expo Go or a simulator/emulator.

## Notes on API keys

This app runs on-device, so any client-side API key can be extracted from the app bundle. For production use, put Gemini behind your own backend (or use short-lived tokens / proxy) and enforce auth + rate limits.

## Project structure

- `app/` Expo Router routes
- `screens/` Screen-level UI
- `components/` Reusable UI components
- `services/` API client (Gemini)

## Troubleshooting

- If you change `.env`, restart the Expo dev server so `process.env.EXPO_PUBLIC_*` is refreshed.

## Backend (Excel audit log)

This repo also includes a small Python backend that accepts image uploads + AI analysis results and appends them to an Excel `.xlsx` file with the image embedded as a thumbnail.

- Backend docs: `backend/README.md`
- API endpoint: `POST /analysis` (multipart/form-data)

## Build an Android APK (recommended)

Expo Go will NOT show your real launcher icon/splash the same way an installed app does. To generate an APK:

```bash
npm i -g eas-cli
eas login
eas build -p android --profile preview
```

Download the APK from the EAS link and install it on your phone.
