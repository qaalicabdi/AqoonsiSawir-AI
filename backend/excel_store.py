from __future__ import annotations

import json
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional, Sequence

from openpyxl import Workbook, load_workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter
from PIL import Image


SHEET_NAME = "Image Analysis"

# Columns (1-indexed)
COL_IMAGE = 1
COL_USER_ID = 2
COL_AUTHENTICITY = 3
COL_REASONS = 4
COL_CREATED_AT = 5


@dataclass(frozen=True)
class AnalysisEntry:
    user_id: str
    authenticity: str
    reasons: List[str]
    created_at_iso: str


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def parse_reasons_field(reasons_raw: Optional[str]) -> List[str]:
    """Parse the incoming `reasons` form field.

    Supported formats:
      - JSON array string: '["reason 1", "reason 2"]'
      - Comma-separated: 'reason 1, reason 2'
      - Plain string: 'reason 1'

    Returns a list of 0..n short reasons.
    """
    if not reasons_raw:
        return []

    reasons_raw = reasons_raw.strip()
    if not reasons_raw:
        return []

    # Try JSON first.
    try:
        parsed = json.loads(reasons_raw)
        if isinstance(parsed, list):
            return [str(item).strip() for item in parsed if str(item).strip()]
        if isinstance(parsed, str):
            return [parsed.strip()] if parsed.strip() else []
    except json.JSONDecodeError:
        pass

    # Fallback: comma-separated.
    if "," in reasons_raw:
        return [part.strip() for part in reasons_raw.split(",") if part.strip()]

    return [reasons_raw]


def _ensure_workbook(path: Path) -> None:
    """Create a new Excel file with header + formatting if it doesn't exist."""
    path.parent.mkdir(parents=True, exist_ok=True)

    if path.exists():
        return

    wb = Workbook()
    ws = wb.active
    ws.title = SHEET_NAME

    headers = [
        "Image",
        "User ID",
        "Authenticity",
        "Reasons",
        "Created At",
    ]

    ws.append(headers)

    # Header styling
    for col_idx, header in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = Font(bold=True)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws.freeze_panes = "A2"

    # Column widths tuned for readability.
    # Image column set wide enough to show a 180px thumbnail comfortably.
    ws.column_dimensions["A"].width = 28
    ws.column_dimensions["B"].width = 20
    ws.column_dimensions["C"].width = 18
    ws.column_dimensions["D"].width = 52
    ws.column_dimensions["E"].width = 26

    # Slightly taller header row.
    ws.row_dimensions[1].height = 24

    wb.save(path)


def _open_sheet(path: Path):
    wb = load_workbook(path)
    if SHEET_NAME in wb.sheetnames:
        ws = wb[SHEET_NAME]
    else:
        # If file exists but sheet is missing, create it.
        ws = wb.create_sheet(SHEET_NAME)
    return wb, ws


def _fit_thumbnail_to_square(src_path: Path, out_path: Path, size_px: int = 180) -> None:
    """Create a square thumbnail with preserved aspect ratio.

    - Resizes the original image to fit within size_px x size_px.
    - Places it on a white square canvas.

    This produces consistent thumbnails for Excel cells.
    """
    with Image.open(src_path) as img:
        img = img.convert("RGB")

        thumb = img.copy()
        thumb.thumbnail((size_px, size_px), Image.Resampling.LANCZOS)

        canvas = Image.new("RGB", (size_px, size_px), color=(255, 255, 255))
        left = (size_px - thumb.width) // 2
        top = (size_px - thumb.height) // 2
        canvas.paste(thumb, (left, top))

        # PNG is lossless for thumbnails and tends to be safe across Excel viewers.
        canvas.save(out_path, format="PNG")


def append_entry_with_image(
    *,
    excel_path: Path,
    tmp_dir: Path,
    uploaded_image_path: Path,
    entry: AnalysisEntry,
    thumbnail_px: int = 180,
) -> int:
    """Append a new row to the Excel file and embed the image thumbnail.

    Returns the 1-based row number where the entry was written.

    Notes:
    - `uploaded_image_path` is expected to be a file on disk.
    - The thumbnail is created in `tmp_dir` and may be deleted after saving.
    """
    _ensure_workbook(excel_path)

    wb, ws = _open_sheet(excel_path)

    # Determine the next row. We append after the last non-empty row.
    next_row = ws.max_row + 1

    # Build a consistent thumbnail.
    tmp_dir.mkdir(parents=True, exist_ok=True)
    thumb_path = tmp_dir / f"thumb_{uuid.uuid4().hex}.png"
    _fit_thumbnail_to_square(uploaded_image_path, thumb_path, size_px=thumbnail_px)

    # Insert the row values (image column stays blank; the image itself will be anchored there).
    reasons_text = "\n".join(entry.reasons[:3])  # 2–3 short reasons

    ws.cell(row=next_row, column=COL_USER_ID, value=entry.user_id)
    ws.cell(row=next_row, column=COL_AUTHENTICITY, value=entry.authenticity)
    ws.cell(row=next_row, column=COL_REASONS, value=reasons_text)
    ws.cell(row=next_row, column=COL_CREATED_AT, value=entry.created_at_iso)

    # Make text readable.
    ws.cell(row=next_row, column=COL_REASONS).alignment = Alignment(
        vertical="top", wrap_text=True
    )
    ws.cell(row=next_row, column=COL_CREATED_AT).alignment = Alignment(
        vertical="top", wrap_text=True
    )
    ws.cell(row=next_row, column=COL_USER_ID).alignment = Alignment(
        vertical="top", wrap_text=True
    )
    ws.cell(row=next_row, column=COL_AUTHENTICITY).alignment = Alignment(
        vertical="top", wrap_text=True
    )

    # Insert the image anchored to A{row}.
    xl_img = XLImage(str(thumb_path))
    xl_img.width = thumbnail_px
    xl_img.height = thumbnail_px
    xl_img.anchor = f"A{next_row}"
    ws.add_image(xl_img)

    # Adjust row height to fit ~180px.
    # Excel row height is in points; 1 px ≈ 0.75 pt (approx).
    ws.row_dimensions[next_row].height = max(140, int(thumbnail_px * 0.75) + 10)

    # Ensure the image column stays wide.
    ws.column_dimensions[get_column_letter(COL_IMAGE)].width = max(
        ws.column_dimensions["A"].width or 0, 28
    )

    # Save and cleanup temp thumbnail.
    wb.save(excel_path)

    try:
        thumb_path.unlink(missing_ok=True)
    except Exception:
        # If cleanup fails, leave it; it's in tmp.
        pass

    return next_row


def build_entry(
    *,
    user_id: str,
    authenticity: str,
    reasons: Sequence[str],
    created_at_iso: Optional[str] = None,
) -> AnalysisEntry:
    created_at = (created_at_iso or _now_iso()).strip()

    # Minimal validation; caller can enforce stricter rules if desired.
    user_id = user_id.strip()
    authenticity = authenticity.strip()

    return AnalysisEntry(
        user_id=user_id,
        authenticity=authenticity,
        reasons=[str(r).strip() for r in reasons if str(r).strip()],
        created_at_iso=created_at,
    )
