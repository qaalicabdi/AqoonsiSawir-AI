from __future__ import annotations

import os
import threading
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from excel_store import append_entry_with_image, build_entry, parse_reasons_field


app = FastAPI(title="AqoonsiSawir AI - Image Analysis Backend")

# A simple in-process lock to avoid concurrent writes corrupting the .xlsx.
# If you deploy with multiple workers/processes, use a file lock instead.
_excel_write_lock = threading.Lock()


def _get_paths() -> tuple[Path, Path]:
    """Resolve paths from environment variables (no hardcoded credentials)."""
    default_excel = Path("./data/image_analysis.xlsx")
    try:
        desktop_dir = Path.home() / "Desktop"
        if desktop_dir.exists() and desktop_dir.is_dir():
            default_excel = desktop_dir / "image_analysis.xlsx"
    except Exception:
        # If HOME isn't set or isn't accessible, keep the local ./data default.
        pass

    excel_path = Path(os.getenv("EXCEL_PATH", str(default_excel)))
    tmp_dir = Path(os.getenv("TMP_DIR", "./data/tmp"))
    return excel_path, tmp_dir


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/analysis")
async def create_analysis_row(
    image: UploadFile = File(...),
    user_id: str = Form(...),
    authenticity: str = Form(...),
    reasons: Optional[str] = Form(None),
    created_at: Optional[str] = Form(None),
):
    """Receive an image + analysis results and append them to an Excel workbook.

    Expected fields (multipart/form-data):
      - image: the uploaded image file
      - user_id: string
      - authenticity: "AI-generated" or "Real image" (your client should send one)
      - reasons: JSON array string OR comma-separated string (optional)
      - created_at: ISO timestamp (optional; server time used if omitted)

    The Excel file will contain the actual embedded thumbnail image.
    """

    if not user_id.strip():
        raise HTTPException(status_code=400, detail="user_id is required")

    if not authenticity.strip():
        raise HTTPException(status_code=400, detail="authenticity is required")

    if not image.filename:
        raise HTTPException(status_code=400, detail="image file is required")

    excel_path, tmp_dir = _get_paths()
    tmp_dir.mkdir(parents=True, exist_ok=True)

    # Store the upload temporarily on disk before embedding into Excel.
    # We do NOT keep uploads long-term by default.
    upload_ext = Path(image.filename).suffix.lower() or ".jpg"
    upload_path = tmp_dir / f"upload_{uuid.uuid4().hex}{upload_ext}"

    try:
        content = await image.read()
        upload_path.write_bytes(content)

        parsed_reasons = parse_reasons_field(reasons)
        entry = build_entry(
            user_id=user_id,
            authenticity=authenticity,
            reasons=parsed_reasons,
            created_at_iso=created_at,
        )

        with _excel_write_lock:
            row_num = append_entry_with_image(
                excel_path=excel_path,
                tmp_dir=tmp_dir,
                uploaded_image_path=upload_path,
                entry=entry,
                thumbnail_px=180,
            )

        return {
            "ok": True,
            "excel_path": str(excel_path),
            "row": row_num,
        }

    finally:
        # Cleanup the temporary upload file.
        # The Excel file already embeds the image bytes.
        try:
            upload_path.unlink(missing_ok=True)
        except Exception:
            pass
