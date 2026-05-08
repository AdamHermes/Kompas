from __future__ import annotations

import json

from .config import Settings
from .openai_client import OpenAIService
from .reviews import load_review_documents
from .schemas import EmbeddedReviewDocument


def build_embedded_documents() -> list[EmbeddedReviewDocument]:
    settings = Settings.from_env()
    if not settings.openai_api_key:
        raise RuntimeError("OPENAI_API_KEY is required for embedding generation")

    docs = load_review_documents(settings.review_data_path)
    openai_service = OpenAIService(
        api_key=settings.openai_api_key,
        embed_model=settings.openai_embedding_model,
        chat_model=settings.openai_chat_model,
    )

    embedded: list[EmbeddedReviewDocument] = []
    batch_size = 50
    for start in range(0, len(docs), batch_size):
        chunk = docs[start : start + batch_size]
        vectors = openai_service.embed_texts([doc.searchText for doc in chunk])
        for doc, vector in zip(chunk, vectors, strict=True):
            embedded.append(
                EmbeddedReviewDocument(
                    id=doc.id,
                    poi=doc.poi,
                    summary=doc.summary,
                    evidence=doc.evidence,
                    searchText=doc.searchText,
                    embeddingModel=openai_service.embed_model,
                    embedding=vector,
                )
            )
    return embedded


def write_embedded_documents(
    documents: list[EmbeddedReviewDocument],
) -> tuple[Settings, list[EmbeddedReviewDocument]]:
    settings = Settings.from_env()
    settings.embedded_review_path.parent.mkdir(parents=True, exist_ok=True)
    payload = [doc.model_dump(mode="json") for doc in documents]
    settings.embedded_review_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return settings, documents


def generate_review_embeddings() -> tuple[Settings, list[EmbeddedReviewDocument]]:
    documents = build_embedded_documents()
    return write_embedded_documents(documents)


def main() -> None:
    settings, embedded = generate_review_embeddings()
    print(
        f"Wrote {len(embedded)} embedded review documents to "
        f"{settings.embedded_review_path}."
    )


if __name__ == "__main__":
    main()
