# Omnizart Studio 🎹🥁🎤

> A zero-cost, cloud-native web service for automated polyphonic multi-instrument and multi-track audio-to-MIDI transcription powered by Omnizart deep neural networks, with an interactive in-browser canvas DAW, track mixer, and multi-timbral Web Audio synthesizer.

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

    User->>API: POST /api/jobs (metadata, Turnstile, model)
    API->>D1: Insert job ('created')
    API->>R2: Generate Presigned Audio PUT URL
    API-->>User: Return jobId & uploadUrl

    User->>R2: HTTP PUT Audio (<35 MB, <=360s)
    User->>API: POST /api/jobs/:id/uploaded
    API->>D1: Update status ('queued')
    API->>R2: Generate Presigned MIDI PUT & Stems ZIP PUT (if MultiTrack)
    API->>GHA: Workflow Dispatch (audioUrl, midiPutUrl, zipPutUrl, model, callback)

    Note over GHA: Runner boots ephemeral Docker / Omnizart container
    GHA->>API: POST /callback { status: 'running' }
    GHA->>R2: Download audio from presigned URL

    alt MultiTrack Model (Full Band Arrangement)
        GHA->>GHA: 3-Pass Transcription: Drum, Vocal, and Pop/Keys models
        GHA->>GHA: Merge stems into multitrack.mid (Type 1) & bundle stems.zip
        GHA->>R2: HTTP PUT multitrack.mid
        GHA->>R2: HTTP PUT stems.zip
        GHA->>API: POST /callback { status: 'done', midiStats, multiTrackStats, trackMode: 'multitrack' }
    else Single-Instrument Model (Piano, Drum, Vocal)
        GHA->>GHA: Execute target model transcription (e.g. Drum -> General MIDI Ch 10)
        GHA->>R2: HTTP PUT MIDI binary
        GHA->>API: POST /callback { status: 'done', midiStats, trackMode: 'single' }
    end

    loop Status Polling (every 2.5s)
        User->>API: GET /api/jobs/:id
        API-->>User: { status: 'done', downloadMidiUrl, downloadZipUrl, multiTrackStats, trackMode }
    end

    User->>R2: Download combined .MID and/or stems.zip
    Note over User: In-browser canvas DAW: Unified / Stacked Viewports, Track Mixer (Mute/Solo), Multi-Timbral Synth
```

---

## 2. Key Features

### Multi-Instrument Transcription Engine
- **Single-Instrument Modes (~1–2 min turnaround)**:
  - 🎹 **Piano (Standard & Enhanced)**: Transcribes acoustic piano performances (complex chords, polyphony, pedaling, dynamics) into standard Type 0/1 MIDI.
  - 🥁 **Drums**: Percussive onset detection classifying kicks, snares, and cymbals routed to standard General MIDI Channel 10.
  - 🎤 **Vocals**: Monophonic vocal melody and pitch extraction.
- **Full Multi-Track Band Mode (~15–20s turnaround via YourMT3 GPU)**:
  - High-speed single-pass sequence-to-sequence neural network transcription extracting **Drums**, **Vocals**, and **Keys/Accompaniment** simultaneously in ~15–20 seconds on NVIDIA GPU.
  - Automatically splits and normalizes stems into standard Type 1 multi-track MIDI with independent channels (Keys on Ch 0, Vocals on Ch 1, Drums on Ch 9/10).
  - Bundles all individual stem MIDI files into a downloadable `stems.zip` archive.
  - **Fault-Tolerant Synthesis**: Gracefully handles instrumental tracks (e.g. 0 vocal notes detected) without crashing or aborting the job.

### Interactive In-Browser DAW & Synthesizer
- **Track Mixer Strip**:
  - Dedicated mixer channels for **Keys**, **Vocals**, and **Drums**.
  - Independent **Mute (M)** and **Solo (S)** toggles per track.
  - Live note count badges and active timbre indicators.
- **Dual Viewports**:
  - **Unified Roll**: Overlaid color-coded notes (Amber for Keys, Cyan for Vocals, Coral for Drums) on a responsive 88-key piano roll canvas.
  - **Stacked Lanes**: Discrete vertical track viewports for focused stem inspection and editing.
- **Multi-Timbral Web Audio Synthesizer**:
  - **Acoustic Piano**: Multi-oscillator envelope-shaped acoustic piano synthesis.
  - **Synthesizer Voice**: Resonant bandpass vocal tone with subtle vibrato.
  - **Percussion Engine**: Custom physical-modeled percussion synthesis featuring snappy bandpass Snares, low-frequency sine-sweep Kicks, and high-frequency noise-burst Hi-Hats.
  - Real-time playhead scrubbing, spacebar transport, horizontal zoom (+ / -), and live timecode display.
- **Dual Export Actions**:
  - **Download Combined MIDI**: Standard Type 1 multi-track `.mid` file ready to drag-and-drop into any DAW (Ableton, Logic, FL Studio, Reaper, Pro Tools).
  - **Download Stems (.zip)**: Complete ZIP archive containing `drums.mid`, `vocals.mid`, `keys.mid`, and `multitrack.mid`.

### Aesthetic, Localization & Guardrails
- **Bespoke Acoustic Studio Design System**: Obsidian, Titanium, and Acoustic Brass Amber styling with instant Dark / Crisp Gallery Light theme switching.
- **Internationalization (i18n)**: Full English (EN) and Turkish (TR) language parity with zero layout shift.
- **Production Guardrails**:
  - 35 MB maximum audio file size limit.
  - 360 seconds (6 minutes) duration ceiling.
  - Cloudflare Turnstile bot verification.
  - IP-based rate limiting (5 jobs per IP per hour).
  - Concurrency caps: 2 concurrent runners, maximum 5 queued jobs.

---

## 3. Repository Structure

```text
omnizart-studio/
├── contract/             # Shared TypeScript types, schemas, and validation logic
│   ├── types.ts          # Core domain models (MultiTrackStats, TrackMode, JobRecord)
│   ├── validation.ts     # Request/response validation routines
│   └── tests/            # Contract unit test suite
├── worker/               # Ephemeral cloud transcription runner
│   ├── transcribe_job.py # Worker pipeline daemon (download, Docker/CLI, upload, callback)
│   ├── merge_stems.py    # MultiTrack stem merger (Type 1 MIDI assembly & stems.zip packaging)
│   ├── requirements.txt  # Python runner dependencies (requests, pretty_midi, mido, pytest)
│   └── tests/            # Runner unit and stem merger test suite
├── api/                  # Cloudflare Worker API backend (Hono + TypeScript)
│   ├── src/
│   │   ├── index.ts      # Cloudflare Worker entrypoint and middleware
│   │   ├── routes/       # API endpoints (/api/jobs, /api/internal/jobs/:id/callback)
│   │   ├── db/           # Cloudflare D1 SQLite repository with migrations
│   │   ├── storage/      # Cloudflare R2 S3-compatible client (audio, midi, stems)
│   │   └── services/     # GitHub workflow dispatcher & Turnstile verifier
│   └── tests/            # Integration and route unit tests
├── frontend/             # High-performance static web application
│   ├── index.html        # Main upload deck and interactive DAW workspace
│   ├── demo.html         # Standalone Chopin Nocturne DAW showcase
│   ├── css/
│   │   ├── style.css     # Bespoke acoustic hardware design tokens & layout
│   │   └── pianoroll.css # Canvas viewport, track mixer strip, and transport styling
│   ├── js/
│   │   ├── app.js        # Controller coordinating audio upload, polling, and UI
│   │   ├── i18n.js       # Turkish & English dictionary and theme manager
│   │   ├── api-client.js # HTTP client, audio validator, and multi-channel MIDI parser
│   │   ├── pianoroll.js  # High-FPS canvas piano roll renderer (Unified & Stacked lanes)
│   │   └── synth.js      # Multi-timbral Web Audio synthesizer (Piano, Voice, Drums)
│   └── tests/            # Frontend unit, mixer, parser, and i18n validation tests
├── scripts/
│   └── test_e2e_mock.py  # End-to-end integration smoke test suite
└── .github/
    └── workflows/
        └── transcribe.yml # Ephemeral cloud runner GitHub Actions workflow
```

---

## 4. Verification & Testing

Every subsystem includes automated test suites with 100% pass rates:

```bash
# 1. Run Shared Contract tests (30 tests)
npm test --prefix contract

# 2. Run Python Worker Runner tests (35 tests)
pytest worker

# 3. Run Cloudflare Worker API tests (61 tests)
npm test --prefix api

# 4. Run Frontend client, i18n, and parser tests (37 tests)
npm test --prefix frontend

# 5. Run Complete Multi-Instrument & MultiTrack End-to-End Integration Suite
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

Ensure the output `database_id` is updated in `api/wrangler.toml`.

---

### Step 2: Cloudflare R2 Bucket Setup
Create the R2 object storage bucket for temporary audio, MIDI, and stems archive files:

```bash
# Create R2 bucket
wrangler r2 bucket create omnizart-audio
```

Configure a **Lifecycle Rule** on the bucket to automatically purge objects after **24 hours** to prevent storage accumulation:
- Rule: Delete objects with prefix `raw/` after 1 day.
- Rule: Delete objects with prefix `midi/` after 1 day.
- Rule: Delete objects with prefix `stems/` after 1 day.

---

### Step 3: Configure Cloudflare Worker Secrets
Generate strong secrets and configure them in your Cloudflare Worker:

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

### Step 4 (Optional): High-Speed GPU Worker (Modal.com)
By default, the platform dispatches jobs to GitHub Actions hosted runners at $0.00 cost. For sub-second cold starts and ~25s transcription times on an Nvidia T4 GPU (free within Modal's $30/month tier):

```bash
# 1. Deploy Modal worker
pip install modal
modal setup
modal deploy worker/modal_app.py

# 2. Add the generated Modal webhook URL to your Cloudflare Worker:
cd api
wrangler secret put MODAL_WEBHOOK_URL
```

See [worker/README_MODAL.md](worker/README_MODAL.md) for full details.

---

### Step 5: Configure GitHub Actions Secrets & Dispatch
In your GitHub repository settings under **Settings > Secrets and variables > Actions**, add the following repository secrets:

| Secret Name | Description |
| :--- | :--- |
| `CF_CALLBACK_SECRET` | Matches the value set in Cloudflare Worker `CF_CALLBACK_SECRET`. |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 API token access key ID. |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 API token secret access key. |

The GitHub Actions workflow (`.github/workflows/transcribe.yml`) is dispatched via repository dispatch API from the Cloudflare Worker with inputs:
- `job_id`: Unique identifier for the transcription job.
- `audio_url`: Presigned R2 GET URL for input audio.
- `midi_put_url`: Presigned R2 PUT URL for output MIDI binary.
- `zip_put_url`: Presigned R2 PUT URL for output stems ZIP archive (automatically passed for `MultiTrack` jobs).
- `callback_url`: Cloudflare Worker callback endpoint (`/api/internal/jobs/:id/callback`).
- `callback_token`: Bearer authentication token.
- `model`: Selected transcription model (`Piano`, `PianoV2`, `Drum`, `Vocal`, `MultiTrack`).

---

### Step 5: Deploy Frontend
The frontend consists of zero-dependency static files (`index.html`, `demo.html`, `css/`, `js/`). Deploy directly to **Cloudflare Pages** or **GitHub Pages**:

```bash
# Example Cloudflare Pages deployment
npx wrangler pages deploy frontend --project-name=omnizart-studio
```

---

## 6. Security & Privacy

1. **Ephemeral Processing:** Uploaded audio files and output stems are stored in isolated R2 storage buckets with 24-hour automatic expiration policies.
2. **Zero Retention:** Audio, MIDI data, and stem archives are never used for training or retained beyond transient transcription needs.
3. **Signed Callback Authentication:** The worker runner communicates state transitions exclusively over HTTPS with Bearer token authentication validated by the Cloudflare Worker API.
4. **Boundary Validation:** File sizes (>35 MB) and durations (>360s) are validated on the client, verified on the API, and strictly enforced on the runner before neural network inference begins.

---

## 7. License

Distributed under the MIT License. See `LICENSE` for more information.
Omnizart is an open-source research project developed by the Music and Culture Technology Lab (MCTLab) at Academia Sinica.
