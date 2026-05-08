from __future__ import annotations

from .config import Settings
from .firestore_store import FirestoreReviewStore


def upload_review_embeddings() -> tuple[Settings, int]:
    settings = Settings.from_env()
    if settings.firebase_service_account_path is None:
        raise RuntimeError("FIREBASE_SERVICE_ACCOUNT_PATH is required for Firestore upload")
    if not settings.firebase_service_account_path.exists():
        raise RuntimeError(
            "FIREBASE_SERVICE_ACCOUNT_PATH does not exist: "
            f"{settings.firebase_service_account_path}"
        )
    if not settings.embedded_review_path.exists():
        raise RuntimeError(
            "Embedded review file not found. Generate it first: "
            f"{settings.embedded_review_path}"
        )

    store = FirestoreReviewStore(
        service_account_path=settings.firebase_service_account_path,
        collection_name=settings.firebase_review_collection,
        distance_measure=settings.firebase_vector_distance,
    )
    documents = store.load_embedded_documents(settings.embedded_review_path)
    uploaded = store.upload_documents(documents)
    return settings, uploaded


def main() -> None:
    settings, uploaded = upload_review_embeddings()
    print(
        f"Uploaded {uploaded} embedded review documents from "
        f"{settings.embedded_review_path} to Firestore collection "
        f"{settings.firebase_review_collection}."
    )


if __name__ == "__main__":
    main()
