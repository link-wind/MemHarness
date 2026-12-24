"""REST routes for workspace-scoped multimodal composer attachments."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse

from memcanvas_server.coding.attachments import (
    MAX_ATTACHMENT_BYTES,
    ComposerAttachment,
    delete_attachment,
    load_attachment,
    store_attachment,
)
from memcanvas_server.routers.common import _ensure_canvas_role, _read_upload_limited
from memcanvas_server.state import ServerState


def router(state: ServerState, workspace_change_lock: asyncio.Lock) -> APIRouter:
    api = APIRouter()

    @api.post(
        "/api/canvases/{canvas_id}/composer-attachments",
        response_model=ComposerAttachment,
    )
    async def upload_composer_attachment(
        canvas_id: str,
        file: Annotated[UploadFile, File(...)],
    ) -> ComposerAttachment:
        data = await _read_upload_limited(file, MAX_ATTACHMENT_BYTES)

        def _store() -> ComposerAttachment:
            _ensure_canvas_role(state.workspace, "human", canvas_id, "write")
            return store_attachment(
                state.project_dir,
                canvas_id,
                filename=file.filename,
                content_type=file.content_type,
                data=data,
            )

        async with workspace_change_lock:
            return await asyncio.to_thread(_store)

    @api.get("/api/canvases/{canvas_id}/composer-attachments/{attachment_id}")
    def get_composer_attachment(canvas_id: str, attachment_id: str) -> FileResponse:
        ws = state.workspace
        _ensure_canvas_role(ws, "human", canvas_id, "read")
        resolved = load_attachment(state.project_dir, attachment_id, canvas_id=canvas_id)
        return FileResponse(
            path=resolved.path,
            media_type=resolved.media_type,
            filename=resolved.name,
            headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"},
        )

    @api.delete("/api/canvases/{canvas_id}/composer-attachments/{attachment_id}")
    async def remove_composer_attachment(
        canvas_id: str, attachment_id: str
    ) -> dict[str, bool | str]:
        def _delete() -> dict[str, bool | str]:
            _ensure_canvas_role(state.workspace, "human", canvas_id, "write")
            deleted = delete_attachment(state.project_dir, attachment_id, canvas_id=canvas_id)
            return {"id": attachment_id, "deleted": deleted}

        async with workspace_change_lock:
            return await asyncio.to_thread(_delete)

    return api
