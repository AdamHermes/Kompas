from __future__ import annotations

from .review_embedding import generate_review_embeddings


def main() -> None:
    settings, embedded = generate_review_embeddings()
    print(
        f"Wrote {len(embedded)} embedded review documents to "
        f"{settings.embedded_review_path}. Use app.upload_review_embeddings_firestore "
        "to upload this local file later."
    )


if __name__ == "__main__":
    main()
