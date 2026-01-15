# Image Analysis Backend (Python)

Receives an image + AI analysis results from the mobile app and appends them into an Excel `.xlsx` workbook with the image embedded in the sheet.

## What it saves per row

Sheet name: **Image Analysis**

Columns:
1) Image (embedded thumbnail ~180×180)
2) User ID
3) Authenticity (`AI-generated` or `Real image`)
4) Reasons (2–3 short lines)
5) Created At (ISO timestamp)

## Setup

From the repo root:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Run

```bash
cd backend
source .venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Health check:

```bash
curl http://localhost:8000/health
```

## Excel output

By default the backend writes to your Desktop if it exists:

- `~/Desktop/image_analysis.xlsx`

If your environment has no Desktop folder, it falls back to:

- `backend/data/image_analysis.xlsx`

You can override paths with environment variables:

- `EXCEL_PATH` (default: `./data/image_analysis.xlsx`)
- `TMP_DIR` (default: `./data/tmp`)

Example:

```bash
EXCEL_PATH=./data/my_report.xlsx TMP_DIR=./data/tmp uvicorn main:app --reload
```

## API

### `POST /analysis`

Content-Type: `multipart/form-data`

Fields:
- `image` (file) **required**
- `user_id` (string) **required**
- `authenticity` (string) **required** (send one of: `AI-generated`, `Real image`)
- `reasons` (string) optional
  - JSON array string: `["reason 1", "reason 2"]`
  - or comma-separated: `reason 1, reason 2`
- `created_at` (string) optional ISO timestamp; server time used if omitted

Example curl:

```bash
curl -X POST http://localhost:8000/analysis \
  -F "image=@/path/to/photo.jpg" \
  -F "user_id=user_123" \
  -F "authenticity=Real image" \
  -F 'reasons=["Natural lighting","Consistent shadows","No GAN artifacts"]'
```

Response:

```json
{ "ok": true, "excel_path": "./data/image_analysis.xlsx", "row": 2 }
```

## React Native (Expo) example request

```ts
const form = new FormData();

form.append('image', {
  uri: imageUri,            // e.g. from expo-image-picker
  name: 'upload.jpg',
  type: 'image/jpeg',
} as any);

form.append('user_id', 'user_123');
form.append('authenticity', 'AI-generated');
form.append('reasons', JSON.stringify([
  'Detected synthetic texture patterns',
  'Inconsistent lighting across face',
  'Unnatural background blur',
]));
form.append('created_at', new Date().toISOString());

const res = await fetch('http://YOUR_SERVER_IP:8000/analysis', {
  method: 'POST',
  body: form,
  // NOTE: Do NOT manually set Content-Type for FormData in React Native.
});

const json = await res.json();
console.log(json);
```

## Notes

- Images are only stored temporarily on disk during the request; the workbook embeds the image bytes.
- If you deploy with multiple worker processes, add a file-lock (the current code uses an in-process lock).
