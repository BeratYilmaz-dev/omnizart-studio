# Omnizart Studio 🎹

> A zero-cost, cloud-native web service for automated polyphonic piano-to-MIDI transcription powered by Omnizart deep neural networks, with an interactive in-browser canvas DAW and Web Audio synthesizer.

---

## 1. Architectural Overview

Omnizart Studio operates under a **$0.00 compute and infrastructure cost** model with **zero local PC compute requirement**. All neural network inference is offloaded to ephemeral cloud runners via GitHub Actions, orchestrated by Cloudflare Workers, Cloudflare D1, and Cloudflare R2.

```mermaid
sequenceDiagram
    autonumber
    actor User as Client Browser
    participant API as Cloudflare Worker API
    participant D1 as Cloudflare D1 (SQLite)
    participant R2 as Cloudflare R2 Storage
    participant GHA as GitHub Actions Runner (Omnizart)

    User->>API: POST /api/jobs (metadata, Turnstile)
    API->>D1: Insert job ('created')
    API->>R2: Generate Presigned PUT URL
    API-->>User: Return jobId & uploadUrl

    User->>R2: HTTP PUT Audio (<35 MB, <=360s)
    User->>API: POST /api/jobs/:id/uploaded
    API->>D1: Update status ('queued')
    API->>GHA: Workflow Dispatch (audio presigned GET, MIDI PUT, callback token)

    Note over GHA: Runner boots ephemeral Docker / Omnizart container
    GHA->>API: POST /callback { status: 'running' }
    GHA->>R2: Download audio from presigned URL
    GHA->>GHA: Execute Omnizart polyphonic piano transcription
    GHA->>R2: HTTP PUT MIDI binary
    GHA->>API: POST /callback { status: 'done', midiStats }

    loop Status Polling (every 2.5s)
        User->>API: GET /api/jobs/:id
        API-->>User: { status: 'done', downloadMidiUrl, midiStats }
    end

    User->>R2: Download .MID file
    Note over User: In-browser canvas piano roll renders notes & Web Audio plays synth
```

---

## 2. Key Features

- **Polyphonic Piano Note Detection:** Transcribes acoustic piano performances (complex chords, polyphony, pedaling, dynamics) into standard Type 0/1 MIDI.
- **Dual Model Engine:**
  - `Standard`: Optimized for solo acoustic piano performances.
  - `Enhanced`: High-complexity polyphony with intricate voicing and dense harmonic textures.
- **Zero Local Hardware Requirement:** Runs entirely in cloud environments; clients only need a modern web browser.
- **Interactive In-Browser DAW:**
  - High-performance HTML5 Canvas piano roll with note pitch labels, velocities, and beat grids.
  - Polyphonic Web Audio synthesizer with real-time playhead scrubbing and spacebar playback.
  - Horizontal zoom controls (+ / -) and live timecode display.
- **Aesthetic & Localization:**
  - Bespoke acoustic studio design system (Obsidian / Titanium / Acoustic Brass Amber).
  - Instant theme switching: Dark Studio mode vs. Crisp Gallery Light mode.
  - Full English (EN) and Turkish (TR) internationalization with zero layout shift.
- **Production Guardrails:**
  - Hard limit of 35 MB audio file size.
  - 360 seconds (6 minutes) duration ceiling.
  - Cloudflare Turnstile bot verification.
  - IP-based rate limiting (5 jobs per IP per hour).
  - Concurrency caps: 2 concurrent runners, maximum 5 queued jobs.

---

## 3. Repository Structure

```text
omnizart-studio/
├── contract/             # Shared TypeScript types, schemas, and validation logic
│   ├── types.ts          # Core domain models and constants
│   ├── validation.ts     # Request/response validation routines
│   └── tests/            # Contract unit test suite
├── worker/               # Ephemeral cloud transcription runner
│   ├── transcribe_job.py # Worker pipeline daemon (download, Docker/CLI, upload, callback)
│   ├── requirements.txt  # Python runner dependencies (requests, pretty_midi)
│   └── tests/            # Runner unit and mock tests
├── api/                  # Cloudflare Worker API backend (Hono + TypeScript)
│   ├── src/
│   │   ├── index.ts      # Cloudflare Worker entrypoint and middleware
│   │   ├── routes/       # API endpoints (/api/jobs, /api/internal/jobs/:id/callback)
│   │   ├── db/           # Cloudflare D1 SQLite repository with migrations
│   │   ├── storage/      # Cloudflare R2 S3-compatible client
│   │   └── services/     # GitHub workflow dispatcher & Turnstile verifier
│   └── tests/            # Integration and route unit tests
├── frontend/             # High-performance static web application
│   ├── index.html        # Main upload deck and interactive DAW workspace
│   ├── demo.html         # Standalone Chopin Nocturne DAW showcase
│   ├── css/
│   │   ├── style.css     # Bespoke acoustic hardware design tokens & layout
│   │   └── pianoroll.css # Canvas viewport and transport styling
│   ├── js/
│   │   ├── app.js        # Controller coordinating audio upload, polling, and UI
│   │   ├── i18n.js       # Turkish & English dictionary and theme manager
│   │   ├── client.js     # HTTP client for Cloudflare Worker API
│   │   ├── audio_validator.js # Browser-side file size and audio duration checks
│   │   ├── midi_parser.js     # Standard MIDI File (SMF) binary chunk parser
│   │   ├── pianoroll.js       # High-FPS canvas piano roll renderer
│   │   └── audio_synth.js     # Web Audio polyphonic synthesizer engine
│   └── tests/            # Frontend unit and i18n validation tests
├── scripts/
│   └── test_e2e_mock.py  # End-to-end integration smoke test suite
└── .github/
    └── workflows/
        └── omnizart-transcribe.yml # Ephemeral cloud runner GitHub Actions workflow
```

---

## 4. Verification & Testing

Every subsystem includes automated test suites with 100% pass rates:

```bash
# 1. Run Shared Contract tests (23 tests)
npm test --prefix contract

# 2. Run Python Worker Runner tests (21 tests)
pytest worker/tests

# 3. Run Cloudflare Worker API tests (52 tests)
npm test --prefix api

# 4. Run Frontend client, i18n, and parser tests (26 tests)
npm test --prefix frontend

# 5. Run Complete End-to-End Pipeline Smoke Test
python scripts/test_e2e_mock.py
```

---

## 5. Deployment Guide

### Prerequisites
- [Node.js](https://nodejs.org/) v18+ and [npm](https://www.npmjs.com/)
- [Python](https://www.python.org/) 3.10+
- [Cloudflare Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/): `npm install -g wrangler`
- A GitHub repository with GitHub Actions enabled

---

### Step 1: Cloudflare D1 Database Setup
Create the D1 SQLite database for job state tracking:

```bash
# Create database
wrangler d1 create omnizart-db

# Run schema migrations
wrangler d1 execute omnizart-db --file=api/src/db/schema.sql
```

Note the `database_id` output from Wrangler and ensure it is updated in `api/wrangler.toml`.

---

### Step 2: Cloudflare R2 Bucket Setup
Create the R2 object storage bucket for temporary audio and MIDI files:

```bash
# Create R2 bucket
wrangler r2 bucket create omnizart-audio
```

Configure a **Lifecycle Rule** on the bucket to automatically purge objects after **24 hours** to prevent storage accumulation:
- Rule: Delete objects with prefix `raw/` after 1 day.
- Rule: Delete objects with prefix `midi/` after 1 day.

---

### Step 3: Configure Cloudflare Worker Secrets
Generate strong secrets and set them in your Cloudflare Worker:

```bash
cd api

# Shared callback secret between GHA runner and Cloudflare Worker
wrangler secret put CF_CALLBACK_SECRET

# GitHub Personal Access Token (PAT) with repo/workflow dispatch permissions
wrangler secret put GITHUB_TOKEN

# Cloudflare Turnstile Secret Key (for CAPTCHA verification)
wrangler secret put TURNSTILE_SECRET_KEY

# S3 Presigned URL credentials for R2
wrangler secret put R2_ACCESS_KEY_ID
wrangler secret put R2_SECRET_ACCESS_KEY
```

Deploy the API:

```bash
npm run deploy --prefix api
```

---

### Step 4: Configure GitHub Actions Secrets
In your GitHub repository settings under **Settings > Secrets and variables > Actions**, add the following repository secrets:

| Secret Name | Description |
| :--- | :--- |
| `CF_CALLBACK_SECRET` | Matches the value set in Cloudflare Worker `CF_CALLBACK_SECRET`. |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 API token access key ID. |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 API token secret access key. |

---

### Step 5: Deploy Frontend
The frontend consists of zero-dependency static files (`index.html`, `demo.html`, `css/`, `js/`). Deploy directly to **Cloudflare Pages** or **GitHub Pages**:

```bash
# Example Cloudflare Pages deployment
npx wrangler pages deploy frontend --project-name=omnizart-studio
```

---

## 6. Security & Privacy

1. **Ephemeral Processing:** Uploaded audio files are stored in isolated R2 storage buckets with 24-hour automatic expiration policies.
2. **Zero Retention:** Audio and MIDI data are never used for training or retained beyond transient transcription needs.
3. **Signed Callback Authentication:** The worker runner communicates state transitions exclusively over HTTPS with Bearer token authentication validated by the Cloudflare Worker API.
4. **Boundary Validation:** File sizes (>35 MB) and durations (>360s) are validated on the client, verified on the API, and strictly enforced on the runner before transcription execution.

---

## 7. License

Distributed under the MIT License. See `LICENSE` for more information.
Omnizart is an open-source research project developed by the Music and Culture Technology Lab (MCTLab) at Academia Sinica.
