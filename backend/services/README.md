# Backend Services

Unified FastAPI service for:

- UGC endpoints
- AI assistant endpoints

## Install

```powershell
cd D:\LotusHack2026\LotusHacks2026\backend\services
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## Configure

```powershell
Copy-Item .env.example .env
```

When running with Docker Compose in this repo, put these values in `backend/.env`
because Compose loads `./backend/.env` for `backend` and `ai-service`.

Fill in:

- `OPENAI_API_KEY`
- `FIREBASE_SERVICE_ACCOUNT_PATH` when you want Firestore upload and assistant vector search
- `FIREBASE_REVIEW_COLLECTION` if you want a collection name other than `review_embeddings`
- `FIREBASE_VECTOR_DISTANCE` if you want a distance other than `COSINE`
- `INTERFAZE_API_KEY` for UGC upload processing
- `OPENAI_API_KEY` and `QDRANT_URL` if you want UGC indexing enabled
- `ORS_API_KEY` or `VIETMAP_API_KEY` if you want uploaded records geocoded into `data/data.json`

## Generate review embeddings locally

```powershell
python -m app.review_embedding
```

This writes `AI_EMBEDDED_REVIEW_PATH` locally and does not upload anywhere.

`python -m app.ingest_reviews` is kept as a compatibility alias for the same local-only generation flow.

## Upload generated embeddings to Firestore

```powershell
python -m app.upload_review_embeddings_firestore
```

This uploads into `FIREBASE_REVIEW_COLLECTION` and stores the embedding field as a
Firestore vector. Create a Firestore vector index on the `embedding` field before
using assistant vector search in the app.

## Run one FastAPI server

```powershell
uvicorn app.main:app --reload --port 8090
```

## Dedicated assistant testing

```powershell
.\test_assistant.ps1 -BaseUrl http://localhost:8090 -Query "I want a chill coffeeshop"
```

Assistant runtime diagnostics:

```powershell
Invoke-RestMethod http://localhost:8090/healthz/assistant
```
