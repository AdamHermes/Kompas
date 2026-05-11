from __future__ import annotations

from math import sqrt
from pathlib import Path
from typing import Any

from google.cloud import firestore
from google.oauth2 import service_account

from .schemas import EmbeddedReviewDocument, RetrievedReview


def _coerce_float(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _cosine_similarity(left: list[float], right: list[float]) -> float:
    if not left or not right or len(left) != len(right):
        return 0.0
    left_norm = sqrt(sum(value * value for value in left))
    right_norm = sqrt(sum(value * value for value in right))
    if left_norm <= 0.0 or right_norm <= 0.0:
        return 0.0
    dot = sum(a * b for a, b in zip(left, right, strict=True))
    return dot / (left_norm * right_norm)


class FirestoreStore:
    def __init__(
        self,
        service_account_path: Path,
        collection_name: str,
        database_id: str | None = None,
    ) -> None:
        credentials = service_account.Credentials.from_service_account_file(
            str(service_account_path)
        )
        project_id = credentials.project_id
        if not project_id:
            raise ValueError("Service account file is missing project_id")

        kwargs: dict[str, Any] = {
            "project": project_id,
            "credentials": credentials,
        }
        if database_id:
            kwargs["database"] = database_id

        self._client = firestore.Client(**kwargs)
        self._collection = self._client.collection(collection_name)

    def ensure_collection(self) -> None:
        return None

    def upsert_documents(
        self,
        documents: list[EmbeddedReviewDocument],
        batch_size: int = 50,
    ) -> int:
        total = 0
        for start in range(0, len(documents), batch_size):
            batch = self._client.batch()
            chunk = documents[start : start + batch_size]
            for document in chunk:
                ref = self._collection.document(document.id)
                batch.set(ref, self._to_document(document))
            batch.commit()
            total += len(chunk)
        return total

    def search(self, query_embedding: list[float], top_k: int) -> list[RetrievedReview]:
        scored: list[tuple[float, dict[str, Any]]] = []
        for snapshot in self._collection.stream():
            data = snapshot.to_dict() or {}
            embedding = data.get("embedding")
            if not isinstance(embedding, list):
                continue
            try:
                candidate_embedding = [float(value) for value in embedding]
            except (TypeError, ValueError):
                continue
            score = _cosine_similarity(query_embedding, candidate_embedding)
            scored.append((score, data))

        scored.sort(key=lambda item: item[0], reverse=True)
        results: list[RetrievedReview] = []
        for score, data in scored:
            try:
                results.append(self._to_retrieved_review(score, data))
            except ValueError:
                continue
            if len(results) >= max(1, top_k):
                break
        return results

    def _to_document(self, document: EmbeddedReviewDocument) -> dict[str, Any]:
        return {
            "id": document.id,
            "poi_name": document.poi.name,
            "poi_address": document.poi.address or "",
            "poi_city": document.poi.city or "",
            "summary": document.summary or "",
            "evidence": document.evidence or "",
            "search_text": document.searchText,
            "lat": document.poi.location.lat,
            "lng": document.poi.location.lng,
            "video_url": document.poi.videoUrl or "",
            "video_id": document.poi.videoId or "",
            "image_url": document.poi.imageUrl or "",
            "embedding_model": document.embeddingModel,
            "embedding": document.embedding,
        }

    def _to_retrieved_review(self, score: float, data: dict[str, Any]) -> RetrievedReview:
        lat = _coerce_float(data.get("lat"))
        lng = _coerce_float(data.get("lng"))
        if lat is None or lng is None:
            raise ValueError("Firestore review document is missing valid coordinates")

        return RetrievedReview.model_validate(
            {
                "poi": {
                    "id": str(data.get("id") or ""),
                    "name": data.get("poi_name") or "",
                    "location": {
                        "lat": lat,
                        "lng": lng,
                    },
                    "address": data.get("poi_address") or None,
                    "city": data.get("poi_city") or None,
                    "imageUrl": data.get("image_url") or None,
                    "videoUrl": data.get("video_url") or None,
                    "videoId": data.get("video_id") or None,
                    "badges": ["Trending on TikTok"],
                },
                "summary": data.get("summary") or "",
                "evidence": data.get("evidence") or "",
                "score": score,
            }
        )
