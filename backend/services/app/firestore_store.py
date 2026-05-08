from __future__ import annotations

import json
from pathlib import Path

from google.cloud import firestore
from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
from google.cloud.firestore_v1.vector import Vector
from google.oauth2 import service_account

from .schemas import EmbeddedReviewDocument, RetrievedReview


class FirestoreReviewStore:
    def __init__(
        self,
        service_account_path: Path,
        collection_name: str,
        distance_measure: str = "COSINE",
    ) -> None:
        credentials = service_account.Credentials.from_service_account_file(
            str(service_account_path)
        )
        self._client = firestore.Client(
            project=credentials.project_id,
            credentials=credentials,
        )
        self._collection = self._client.collection(collection_name)
        self._distance_measure = self._resolve_distance_measure(distance_measure)

    def upload_documents(
        self,
        documents: list[EmbeddedReviewDocument],
        batch_size: int = 200,
    ) -> int:
        written = 0
        batch = self._client.batch()
        for index, document in enumerate(documents, start=1):
            batch.set(
                self._collection.document(document.id),
                self._to_firestore_payload(document),
            )
            if index % batch_size == 0:
                batch.commit()
                batch = self._client.batch()
            written += 1

        if written % batch_size != 0:
            batch.commit()
        return written

    def load_embedded_documents(
        self,
        embedded_review_path: Path,
    ) -> list[EmbeddedReviewDocument]:
        raw = embedded_review_path.read_text(encoding="utf-8")
        payload = json.loads(raw)
        return [EmbeddedReviewDocument.model_validate(item) for item in payload]

    def search(self, query_embedding: list[float], top_k: int) -> list[RetrievedReview]:
        query = self._collection.find_nearest(
            vector_field="embedding",
            query_vector=Vector(query_embedding),
            distance_measure=self._distance_measure,
            limit=top_k,
            distance_result_field="vector_distance",
        )

        results: list[RetrievedReview] = []
        for doc in query.stream():
            payload = doc.to_dict() or {}
            results.append(self._to_retrieved_review(payload))
        return results

    def _to_firestore_payload(self, document: EmbeddedReviewDocument) -> dict[str, object]:
        data = document.model_dump(mode="python")
        data["embedding"] = Vector(document.embedding)
        return data

    def _to_retrieved_review(self, payload: dict[str, object]) -> RetrievedReview:
        score = payload.get("vector_distance", 0.0)
        if not isinstance(score, (float, int)):
            score = 0.0
        return RetrievedReview.model_validate(
            {
                "poi": payload.get("poi", {}),
                "summary": payload.get("summary") or "",
                "evidence": payload.get("evidence") or "",
                "score": float(score),
            }
        )

    @staticmethod
    def _resolve_distance_measure(raw: str) -> DistanceMeasure:
        value = raw.strip().upper()
        options = {
            "COSINE": DistanceMeasure.COSINE,
            "DOT_PRODUCT": DistanceMeasure.DOT_PRODUCT,
            "EUCLIDEAN": DistanceMeasure.EUCLIDEAN,
        }
        if value not in options:
            raise ValueError(
                "FIREBASE_VECTOR_DISTANCE must be one of COSINE, DOT_PRODUCT, or EUCLIDEAN"
            )
        return options[value]
