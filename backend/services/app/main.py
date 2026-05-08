from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ugc.ugc.router import create_ugc_router

from .assistant_router import create_assistant_router
from .chat_service import AssistantChatService, RuleBasedAssistantService
from .config import Settings
from .firestore_store import FirestoreReviewStore
from .openai_client import OpenAIService


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("assistant")
settings = Settings.from_env()
logger.info(
    "Assistant config loaded: openai_key_set=%s firebase_service_account_set=%s review_data_path=%s",
    bool(settings.openai_api_key),
    bool(settings.firebase_service_account_path),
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

    local_fallback = RuleBasedAssistantService.from_review_file(
        settings.review_data_path,
        settings.vector_top_k,
        openai_service=openai_service,
    )

    if settings.firebase_service_account_path is None:
        logger.info("Assistant mode=openai-local-retrieval (OPENAI_API_KEY set, Firestore missing)")
        return RuleBasedAssistantService.from_review_file(
            settings.review_data_path,
            settings.vector_top_k,
            openai_service=openai_service,
        )
    if not settings.firebase_service_account_path.exists():
        logger.warning(
            "Assistant mode=openai-local-retrieval (FIREBASE_SERVICE_ACCOUNT_PATH missing on disk: %s)",
            settings.firebase_service_account_path,
        )
        return local_fallback

    logger.info("Assistant mode=openai-firestore (OPENAI_API_KEY + Firestore set)")
    try:
        firestore_store = FirestoreReviewStore(
            service_account_path=settings.firebase_service_account_path,
            collection_name=settings.firebase_review_collection,
            distance_measure=settings.firebase_vector_distance,
        )
    except Exception:
        logger.exception("Assistant mode=openai-local-retrieval (failed to initialize Firestore client)")
        return local_fallback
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
        "firebase_service_account_set": bool(settings.firebase_service_account_path),
        "firebase_service_account_exists": (
            bool(settings.firebase_service_account_path)
            and settings.firebase_service_account_path.exists()
        ),
        "firebase_review_collection": settings.firebase_review_collection,
        "firebase_vector_distance": settings.firebase_vector_distance,
        "chat_model": settings.openai_chat_model if settings.openai_api_key else "",
        "embedding_model": settings.openai_embedding_model if settings.openai_api_key else "",
        "review_data_path": str(settings.review_data_path),
    }
