"""The app's own settings (see app_settings.py): the interface language of this computer and the languages to choose from."""

from fastapi import APIRouter, HTTPException, Request

from . import app_settings, i18n

router = APIRouter()


def _current() -> dict:
    return {"ui_language": i18n.active_language(), "languages": i18n.languages()}


@router.get("/api/app-settings")
def get_app_settings():
    return _current()


@router.put("/api/app-settings")
async def put_app_settings(request: Request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Settings must be an object")
    if "ui_language" in body and not i18n.is_available(body["ui_language"]):
        raise HTTPException(status_code=400, detail="Unknown interface language")
    app_settings.update_settings(body)
    return _current()
