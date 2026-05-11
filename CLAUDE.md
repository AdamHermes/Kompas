# Kompas / LotusHacks2026 Handoff

## What this project is

Kompas is a Ho Chi Minh City exploration app with 4 main product areas:

1. Discovery route planning
2. AI-assisted POI recommendation and guided route planning
3. Social meetup rooms with live participants + chat + nearby POI recommendations
4. UGC video upload and indexing pipeline for adding new place knowledge

Runtime architecture is split across 3 services:

- `frontend/`: React + TypeScript + Vite SPA
- `backend/`: Go HTTP API for routes, geocoding, social, asset serving, and UGC proxying
- `backend/services/`: FastAPI service for assistant APIs and UGC processing

Reverse proxy / local full-stack entry:

- `docker-compose.yml`: runs `frontend`, `backend`, `ai-service`, and `caddy`
- `Caddyfile`: routes `/api/assistant*` to FastAPI, `/api/*` and `/assets/*` to Go backend, everything else to Vite

Shared data source:

- `data/data.json`: core POI/review dataset used by both Go routing logic and Python assistant retrieval

Important constraint:

- Avoid large scans of `data/`, `.venv/`, `backend/services/venv/`, and `frontend/node_modules/`

## Top-level repo map

- `README.md`: decent high-level overview and local/docker setup
- `docs/`: UI design exports and visual references, not runtime code
- `frontend/`: client app
- `backend/`: Go API
- `backend/services/`: Python FastAPI service
- `data/`: runtime dataset, embeddings, uploaded media, job artifacts

## Service interactions

### 1. Frontend -> Go backend

Used for:

- geocoding search
- discovery route planning
- normal A->B routing
- connect-specific-POIs routing
- social sessions / chat / SSE / recommendations
- static assets under `/assets/*`
- UGC proxy under `/api/ugc/*`

Main file:

- `frontend/src/api/realClient.ts`

### 2. Frontend -> FastAPI assistant service

Used for:

- assistant chat / retrieval at `POST /api/assistant/messages`

The frontend can call FastAPI directly using `VITE_AI_API_BASE_URL`, or via Caddy if unset.

### 3. Go backend -> external geocoding / routing providers

Providers:

- OpenRouteService (preferred when key exists)
- Vietmap (fallback / alternate)
- OpenStreetMap Nominatim (final fallback for search/geocode)

Files:

- `backend/internal/geocode/geocode.go`
- `backend/internal/ors/directions.go`

### 4. Go backend -> FastAPI UGC service

Go does not implement UGC logic itself. It reverse-proxies UGC requests to the FastAPI service.

File:

- `backend/internal/httpapi/ugc_proxy.go`

### 5. FastAPI assistant -> OpenAI + Firestore or local dataset

Assistant modes:

- fallback: no OpenAI key, pure local rule-based retrieval over `data.json`
- openai-local-retrieval: OpenAI for embedding/chat, but retrieval still comes from local `data.json`
- openai-firestore: OpenAI embedding + chat, Firestore vector search over uploaded review embeddings

Files:

- `backend/services/app/main.py`
- `backend/services/app/chat_service.py`
- `backend/services/app/firestore_store.py`

### 6. FastAPI UGC -> storage + STT/OCR/judge + dataset + vector DB

UGC pipeline:

- store uploaded video on disk
- run speech-to-text
- optionally run OCR
- judge whether content is valid / extract characteristic text
- geocode metadata
- upsert shared dataset row into `data/data.json`
- index into Qdrant or Zilliz

Files:

- `backend/services/ugc/ugc/service.py`
- `backend/services/ugc/ugc/composition.py`

Important caveat:

- the current assistant runtime does **not** read from Qdrant or Zilliz
- assistant search currently uses Firestore vectors or local `data.json`
- so UGC indexing is ahead of the assistant path, not fully wired into live retrieval

## Frontend structure

Entrypoints:

- `frontend/src/main.tsx`: React boot + PWA registration in prod
- `frontend/src/App.tsx`: router map
- `frontend/src/stores/vibemapStore.ts`: Zustand store for routes, profile, preferences, assistant state

### Main frontend pages

- `frontend/src/pages/RoutePlanner.tsx`
  - Discovery planner UI
  - address autocomplete via `/api/geocode/search`
  - submits multi-stop planning to `POST /api/routes/plan`

- `frontend/src/pages/RouteResults.tsx`
  - displays route map, itinerary, current leg, TikTok panel
  - reads route from Zustand
  - can jump to assistant vibe check for a selected POI

- `frontend/src/pages/AiAssistant.tsx`
  - two modes: `Ask POI` and `Plan Route`
  - sends prompt to assistant service
  - for Ask POI, can call normal A->B routing
  - for Plan Route, can call connect-specific-POIs routing

- `frontend/src/pages/SocialHub.tsx`
  - live meetup rooms
  - SSE subscription for room snapshots/messages
  - geolocation sharing
  - nearby recommendations based on active participants
  - can send recommended POIs into assistant for vibe check

- `frontend/src/pages/UgcUpload.tsx`
  - uploads a video and metadata to `/api/ugc/videos`
  - receives synchronous job result/status payload

- `frontend/src/pages/VibeCheck.tsx`
  - thin redirect helper that forwards route-selected POIs into `/assistant`

- `frontend/src/pages/ProfileSettings.tsx`
  - local user/profile/preferences settings

### Shared frontend pieces

- `frontend/src/api/types.ts`: contract types mirrored from backend
- `frontend/src/components/map/MapCanvas.tsx`: route map rendering
- `frontend/src/components/social/SocialMap.tsx`: social live map
- `frontend/src/components/layout/*`: app shell and nav

## Go backend structure

Entrypoint:

- `backend/cmd/api/main.go`

Startup behavior:

- loads `.env`
- loads POIs from `data/data.json` through repository
- seeds in-memory social store
- builds chi router

### Go backend modules

- `backend/internal/config/`
  - environment parsing for Go service

- `backend/internal/api/types.go`
  - shared Go request/response structs

- `backend/internal/pois/repository.go`
  - reads `data/data.json`
  - converts raw rows into normalized POIs
  - exposes POI list to route planner and social recommendation logic

- `backend/internal/httpapi/handler.go`
  - main router and handlers
  - routes:
    - `/api/geocode/search`
    - `/api/routes/plan`
    - `/api/routes/normal`
    - `/api/routes/connect-pois`
    - `/api/social/...`
    - `/api/ugc...` proxy
    - `/assets/*`

- `backend/internal/routes/service.go`
  - all route planning logic
  - geocodes origin/destination
  - uses knapsack stop selection for discovery planning
  - calls ORS for directions when possible
  - falls back to estimated legs when ORS fails

- `backend/internal/geocode/geocode.go`
  - geocode and search provider orchestration
  - bounds results to Ho Chi Minh City

- `backend/internal/ors/directions.go`
  - OpenRouteService directions integration

- `backend/internal/social/store.go`
  - in-memory social rooms, participants, messages

- `backend/internal/httpapi/recommendations.go`
  - group-nearest POI ranking for social rooms

- `backend/internal/httpapi/assets.go`
  - serves dataset images via `/assets/*`

## FastAPI assistant structure

Entrypoint:

- `backend/services/app/main.py`

Router:

- `backend/services/app/assistant_router.py`

Core files:

- `backend/services/app/chat_service.py`
- `backend/services/app/reviews.py`
- `backend/services/app/review_embedding.py`
- `backend/services/app/firestore_store.py`
- `backend/services/app/openai_client.py`
- `backend/services/app/schemas.py`
- `backend/services/app/threads.py`

### Assistant retrieval model

Raw review docs are built from `data/data.json` by `load_review_documents()` in:

- `backend/services/app/reviews.py`

For each dataset row it builds:

- `poi`
- `summary` from `characteristic_vi`
- `evidence` from `evidence`
- `searchText`

`searchText` is the important retrieval field. It is a newline-joined combination of:

- POI name
- address
- city
- summary (`characteristic_vi`)
- evidence

So embeddings are **not** generated from transcript only.

They are generated from a combined search document built from multiple structured fields.

Embedding generation:

- `backend/services/app/review_embedding.py`
- OpenAI embeds `doc.searchText`
- output goes to `data/review_embeddings.json`

Firestore vector payload:

- stored in collection `review_embeddings` by default
- vector field name is `embedding`
- document also carries `poi`, `summary`, `evidence`, `searchText`, `embeddingModel`

### Assistant response behavior

`AssistantChatService.handle_message()`:

1. stores user message in in-memory thread store
2. checks whether prompt matches route mode
3. vector-searches reviews using embedded query
4. enriches missing metadata from local fallback docs
5. sends retrieved contexts to OpenAI chat
6. returns:
   - `messages`
   - `suggestedPois`
   - optional `suggestedPlan.requiredPoiIds`
   - canned follow-ups

Route-mode detection is currently heuristic and narrow:

- it only flips into route mode if the prompt contains phrases like
  - `"suggest a destination and route vibe"`
  - `"backend planner will create stops between"`

That means the frontend prompt wrapper in `AiAssistant.tsx` is important; it intentionally injects those phrases.

## FastAPI UGC structure

Entrypoints:

- `backend/services/ugc/app.py`
- `backend/services/ugc/ugc/router.py`

Core files:

- `backend/services/ugc/ugc/service.py`
- `backend/services/ugc/ugc/composition.py`
- `backend/services/ugc/ugc/config.py`
- `backend/services/ugc/ugc/contracts.py`
- `backend/services/ugc/ugc/types.py`

Adapters:

- STT:
  - `stt_interfaze.py`
  - `stt_groq.py`
  - `stt_fallback.py`
- OCR:
  - `ocr_interfaze.py`
  - `ocr_mistral.py`
  - `ocr_noop.py`
- judging:
  - `judge_interfaze.py`
  - `judge_mistral.py`
- dataset persistence:
  - `dataset_json.py`
- vector indexing:
  - `index_qdrant.py`
  - `index_zilliz.py`
- storage:
  - `storage_fs.py`
- job persistence:
  - `repo_json.py`
- geocoding:
  - `geocode_http.py`
- row formatting:
  - `serializer.py`

### UGC pipeline flow

Upload request:

- frontend posts multipart form to `/api/ugc/videos`
- Go backend proxies to FastAPI UGC router

Pipeline in `UGCService`:

1. validate file size/type
2. create job + persist metadata
3. store video on disk
4. transcribe audio
5. run OCR if enabled
6. combine evidence
7. judge/extract `characteristic_vi`
8. serialize characteristic row
9. geocode metadata
10. upsert record into `data/data.json`
11. optionally index into Qdrant or Zilliz
12. return completed/failed job status

Important practical note:

- UGC writes fresh rows into `data/data.json`
- but Firestore embeddings are not auto-regenerated from that file
- so new UGC items may appear in local fallback retrieval sooner than in Firestore vector retrieval, depending on deployment mode

## End-to-end feature flows

### Discovery planner flow

1. User opens `/plan`
2. `RoutePlanner.tsx` searches addresses with `/api/geocode/search`
3. User submits origin, destination, budget, transport mode, trending toggle
4. frontend calls `POST /api/routes/plan`
5. Go route service:
   - geocodes endpoints
   - chooses candidate POIs via knapsack using `video_playcount` / trending weighting
   - gets directions from ORS if possible
   - falls back to estimated geometry if not
6. route saved in Zustand
7. user navigates to `/results/:routeId`

### Ask POI flow

1. User opens `/assistant` in Ask POI mode
2. frontend wraps input as:
   - `"Recommend the single best matching place for this request and explain why: ..."`
3. frontend posts to `POST /api/assistant/messages`
4. assistant retrieves matching reviews
5. assistant returns `suggestedPois`
6. UI shows POI cards
7. clicking `Show route there` calls `POST /api/routes/normal`
8. Go backend builds direct A->B route only
9. results page shows start/end route with no intermediate POIs

### Plan Route flow

1. User opens `/assistant` in Plan Route mode
2. frontend wraps input as:
   - `"Suggest a destination and route vibe for this request. The backend planner will create stops between the user's start and destination: ..."`
3. assistant treats it as route mode
4. assistant retrieves more results (`top_k=12`) then compresses to ~3 compact nearby POIs
5. assistant returns:
   - `suggestedPois`
   - `suggestedPlan.requiredPoiIds`
6. UI shows route-stop cards
7. clicking `Show route for this plan` calls `POST /api/routes/connect-pois`
8. Go backend connects the exact returned POIs from the typed origin
9. route is saved and shown in `/results/:routeId`

Important:

- in assistant Plan Route mode, the Go backend is **not** choosing stops with knapsack
- it is only connecting the exact POIs selected by the assistant
- the standalone `/plan` page is the feature that uses knapsack stop selection

### Social hub flow

1. User opens `/social`
2. frontend loads sessions from `/api/social/sessions`
3. join/create room
4. subscribe to `/api/social/sessions/{id}/stream` via SSE
5. browser geolocation updates sent to `/location`
6. Go backend recomputes room recommendations from participant locations
7. messages posted to `/messages`
8. nearby recommendation card can send a POI into assistant vibe-check mode

### UGC upload flow

1. User opens `/ugc`
2. submits video + POI metadata
3. frontend posts multipart form to `/api/ugc/videos`
4. request reaches FastAPI UGC service through Go proxy
5. UGC service processes synchronously
6. response includes job id, video id, status, and extraction/indexing result details

## How `plan route` and `ask POI` actually work

Short answer:

- your understanding is only partially correct
- yes, the assistant uses OpenAI embeddings for semantic retrieval in some modes
- but it does **not** embed only transcript review text
- and the actual route-building step is separate from semantic retrieval

### Ask POI

Current implementation:

1. assistant embeds the full user query
2. assistant searches embedded review documents
3. each embedded review document was built from:
   - POI name
   - POI address
   - POI city
   - `characteristic_vi`
   - `evidence`
4. assistant returns matching POIs
5. if user clicks route, frontend asks Go backend for a normal direct route to that chosen place

So Ask POI is:

- semantic POI retrieval first
- direct routing second

### Plan Route

Current assistant-backed route flow:

1. assistant embeds the wrapped route query
2. assistant retrieves many review docs
3. assistant keeps a compact nearby subset
4. assistant returns exact `requiredPoiIds`
5. frontend calls `/api/routes/connect-pois`
6. Go backend only connects those exact POIs in order

So Plan Route in the assistant screen is:

- semantic POI retrieval first
- exact-POI route connection second

It is **not** the same as the discovery planner page `/plan`, which uses Go-only POI selection logic based on budget and POI value.

### What fields are embedded?

For assistant Firestore/local review embeddings, the embedded text is:

- `searchText = poi_name + poi_address + poi_city + characteristic_vi + evidence`

Not just transcript.

Also note:

- the dataset row does not expose a raw full transcript field in the assistant review loader
- transcript-derived content may influence `evidence` and `characteristic_vi` through the UGC pipeline
- but the live assistant embedding source is the assembled `searchText` document

### What database is actually searched?

Depends on deployment mode:

- `openai-firestore`: Firestore vector search on `review_embeddings.embedding`
- `openai-local-retrieval`: local in-memory scoring on `data/data.json`, no vector DB
- `fallback`: local lexical scoring on `data/data.json`, no OpenAI

Notably:

- Qdrant/Zilliz indexing from the UGC pipeline is not currently used by `POST /api/assistant/messages`

## Key implementation gotchas

1. Assistant route mode depends on frontend-injected phrasing. If Claude changes prompt wrappers, route mode can silently stop working.
2. New UGC rows are written into `data/data.json`, but Firestore embeddings are not auto-refreshed by that upload path.
3. Social data is in-memory only in Go. Restarting the backend loses sessions/messages/participants.
4. Route results rely on Zustand/localStorage, so deep-link reloads can fail if route state was not previously stored.
5. Discovery planner `/plan` and assistant `Plan Route` are different systems and should not be confused.

## Files to read first when resuming work

If you only have a few minutes, read these in order:

1. `README.md`
2. `frontend/src/pages/AiAssistant.tsx`
3. `backend/services/app/chat_service.py`
4. `backend/services/app/reviews.py`
5. `backend/internal/routes/service.go`
6. `frontend/src/pages/RoutePlanner.tsx`
7. `frontend/src/pages/SocialHub.tsx`
8. `backend/services/ugc/ugc/service.py`

## Recommended mental model for future edits

- Treat `data/data.json` as the canonical shared POI/review dataset
- Treat Go backend as map/routing/social orchestration
- Treat FastAPI assistant as retrieval + response generation
- Treat FastAPI UGC as ingestion/indexing pipeline
- Treat assistant route planning and discovery route planning as separate product flows with different selection logic
