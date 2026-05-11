"""Firestore vector indexer adapter for assistant search documents."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from google.cloud import firestore
from google.oauth2 import service_account
from openai import OpenAI

from ..config import UGCConfig
from ..errors import IndexingError
from ..types import CharacteristicRow, IndexResult, TikTokDataRecord


class FirestoreVectorIndexer:
    """Vector indexer that writes review-style documents into Firestore."""

    def __init__(self, cfg: UGCConfig) -> None:
        self._service_account_path = cfg.firestore_service_account_path
        self._database_id = cfg.firestore_database_id
        self._collection = cfg.firestore_collection
        self._openai_api_key = cfg.openai_api_key
        self._embed_model = cfg.openai_embedding_model
        self._client: firestore.Client | None = None
        self._openai: OpenAI | None = None

    def index_characteristic(
        self,
        row: CharacteristicRow,
        record: TikTokDataRecord | None = None,
    ) -> IndexResult:
        if not self._service_account_path:
            return IndexResult(
                collection=self._collection,
                doc_id="",
                point_id="",
                indexed=False,
                error="Firestore is not configured",
            )
        if not self._openai_api_key:
            return IndexResult(
                collection=self._collection,
                doc_id="",
                point_id="",
                indexed=False,
                error="OPENAI_API_KEY is not configured for Firestore embeddings",
            )
        if record is None:
            return IndexResult(
                collection=self._collection,
                doc_id="",
                point_id="",
                indexed=False,
                error="Dataset record is required for Firestore indexing",
            )

        doc_id = str(record.video_id).strip()
        if not doc_id:
            return IndexResult(
                collection=self._collection,
                doc_id="",
                point_id="",
                indexed=False,
                error="video_id is required for Firestore indexing",
            )

        search_text = self._build_search_text(record)
        if not search_text:
            return IndexResult(
                collection=self._collection,
                doc_id=doc_id,
                point_id=doc_id,
                indexed=False,
                error="search_text is empty",
            )

        try:
            embedding = self._embed(search_text)
            self._client_or_raise().collection(self._collection).document(doc_id).set(
                {
                    "id": doc_id,
                    "poi_name": record.poi_name or "",
                    "poi_address": record.poi_address or "",
                    "poi_city": record.poi_city or "",
                    "summary": record.characteristic_vi or "",
                    "evidence": record.evidence or "",
                    "search_text": search_text,
                    "lat": self._parse_coordinate(record.lat),
                    "lng": self._parse_coordinate(record.lng),
                    "video_url": record.video_url or "",
                    "video_id": doc_id,
                    "image_url": record.image_url or "",
                    "embedding_model": self._embed_model,
                    "embedding": embedding,
                    "provider_map": row.provider_map,
                    "pipeline_version": row.pipeline_version,
                    "source": row.source,
                    "created_at": row.created_at or "",
                }
            )
            return IndexResult(
                collection=self._collection,
                doc_id=doc_id,
                point_id=doc_id,
                indexed=True,
            )
        except Exception as e:
            return IndexResult(
                collection=self._collection,
                doc_id=doc_id,
                point_id=doc_id,
                indexed=False,
                error=f"Firestore upsert failed: {e}",
            )

    def _build_search_text(self, record: TikTokDataRecord) -> str:
        parts = [
            record.poi_name.strip(),
            record.poi_address.strip(),
            record.poi_city.strip(),
            record.characteristic_vi.strip(),
            record.evidence.strip(),
        ]
        return "\n".join(part for part in parts if part)

    def _embed(self, text: str) -> list[float]:
        client = self._openai_or_raise()
        response = client.embeddings.create(model=self._embed_model, input=[text])
        if not response.data:
            raise IndexingError("No embedding data in OpenAI response")
        return list(response.data[0].embedding)

    def _parse_coordinate(self, raw: str) -> float:
        try:
            return float(raw)
        except (TypeError, ValueError):
            return 0.0

    def _client_or_raise(self) -> firestore.Client:
        if self._client is None:
            if not self._service_account_path:
                raise IndexingError("Firestore is not configured")
            credentials = service_account.Credentials.from_service_account_file(
                str(self._service_account_path)
            )
            project_id = credentials.project_id
            if not project_id:
                raise IndexingError("Service account file is missing project_id")
            kwargs: dict[str, Any] = {
                "project": project_id,
                "credentials": credentials,
            }
            if self._database_id:
                kwargs["database"] = self._database_id
            self._client = firestore.Client(**kwargs)
        return self._client

    def _openai_or_raise(self) -> OpenAI:
        if self._openai is None:
            if not self._openai_api_key:
                raise IndexingError("OPENAI_API_KEY is not configured")
            self._openai = OpenAI(api_key=self._openai_api_key)
        return self._openai
