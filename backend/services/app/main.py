from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from ugc.ugc.router import create_ugc_router

from .assistant_router import create_assistant_router
from .chat_service import AssistantChatService, RuleBasedAssistantService
from .config import Settings
from .firestore_store import FirestoreStore
from .openai_client import OpenAIService


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("assistant")
settings = Settings.from_env()
logger.info(
    "Assistant config loaded: openai_key_set=%s firestore_key_set=%s review_data_path=%s",
    bool(settings.openai_api_key),
    bool(settings.firestore_service_account_path),
    settings.review_data_path,
)
app = FastAPI(title="Kompas Backend Services")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins or ["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
images_dir = settings.review_data_path.parent / "images"
if images_dir.is_dir():
    app.mount("/data/images", StaticFiles(directory=str(images_dir)), name="review-images-data")
    app.mount("/images", StaticFiles(directory=str(images_dir)), name="review-images")

def build_assistant_service() -> AssistantChatService | RuleBasedAssistantService:
    if not settings.openai_api_key:
        # Fallback mode keeps /api/assistant usable even when external AI credentials are absent.
        logger.warning("Assistant mode=fallback (missing OPENAI_API_KEY)")
        return RuleBasedAssistantService.from_review_file(settings.review_data_path, settings.vector_top_k)

    try:
        openai_service = OpenAIService(
            api_key=settings.openai_api_key,
            embed_model=settings.openai_embedding_model,
            chat_model=settings.openai_chat_model,
        )
    except Exception:
        logger.exception("Assistant mode=fallback (failed to initialize OpenAI client)")
        return RuleBasedAssistantService.from_review_file(settings.review_data_path, settings.vector_top_k)

    if not settings.firestore_service_account_path:
        logger.info("Assistant mode=openai-local-retrieval (OPENAI_API_KEY set, Firestore missing)")
        return RuleBasedAssistantService.from_review_file(
            settings.review_data_path,
            settings.vector_top_k,
            openai_service=openai_service,
        )
    logger.info("Assistant mode=openai-firestore (OPENAI_API_KEY + Firestore set)")
    try:
        firestore_store = FirestoreStore(
            service_account_path=settings.firestore_service_account_path,
            collection_name=settings.firestore_collection,
            database_id=settings.firestore_database_id,
        )
    except Exception:
        logger.exception("Assistant mode=openai-local-retrieval (failed to initialize Firestore client)")
        return RuleBasedAssistantService.from_review_file(
            settings.review_data_path,
            settings.vector_top_k,
            openai_service=openai_service,
        )
    local_fallback = RuleBasedAssistantService.from_review_file(
        settings.review_data_path,
        settings.vector_top_k,
        openai_service=openai_service,
    )
    return AssistantChatService(
        openai_service,
        firestore_store,
        settings.vector_top_k,
        fallback_search_service=local_fallback,
    )


assistant_service: AssistantChatService | RuleBasedAssistantService | None = None


def get_assistant_service() -> AssistantChatService | RuleBasedAssistantService:
    global assistant_service
    if assistant_service is None:
        assistant_service = build_assistant_service()
    return assistant_service

app.include_router(create_ugc_router(), prefix="/api")
app.include_router(create_assistant_router(get_assistant_service))


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


@app.get("/healthz/assistant")
def healthz_assistant() -> dict[str, object]:
    service = get_assistant_service()
    if isinstance(service, AssistantChatService):
        mode = "openai-firestore"
    elif settings.openai_api_key:
        mode = "openai-local-retrieval"
    else:
        mode = "fallback"
    return {
        "ok": True,
        "mode": mode,
        "openai_key_set": bool(settings.openai_api_key),
        "firestore_key_set": bool(settings.firestore_service_account_path),
        "chat_model": settings.openai_chat_model if settings.openai_api_key else "",
        "embedding_model": settings.openai_embedding_model if settings.openai_api_key else "",
        "review_data_path": str(settings.review_data_path),
    }
