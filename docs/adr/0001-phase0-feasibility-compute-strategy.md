# ADR 0001: Phase 0 Feasibility, Hosting Verification, and Compute Strategy

## Status
Accepted

## Date
2026-11-05

## Context
The goal of the Omnizart Web Service is to provide a public, zero-cost ($0/month) automatic music transcription service (starting with Piano transcription). The core challenge is that machine learning inference is compute-heavy.

In the initial plan (`omnizart-service-plan.md`), the proposed architecture evaluated:
- Primary candidate: Hugging Face Spaces (Docker, CPU Basic, 2 vCPU / 16 GB RAM).
- Fallback candidate: Self-hosted laptop / home PC worker via pull-based queue.

Phase 0 required verifying free-tier terms, testing local environment dependencies, measuring actual CPU inference performance and peak memory across 1-minute, 3-minute, and 5-minute clips, and resolving the decision gate regarding processing wait times and song length limits.

## Findings & Empirical Evidence

### 1. Cloud Provider Policy Verification (Hugging Face Spaces)
- **Hugging Face Policy Change:** Hugging Face now restricts Docker and standard Gradio Spaces to paid plans (Hugging Face PRO at ~$9/month or Team/Enterprise plans). Generic CPU-Basic Docker containers can no longer be deployed on free tier accounts.
- **Alternative Free Container Hosts:** Other container platforms (Koyeb, Render) cap free RAM at 512 MB (insufficient for Omnizart's ~2.7 GB peak footprint) or mandate credit card entry with non-failing-closed billing.
- **Consequence:** Cloud-hosted Docker on $0 free tiers is either unavailable or violates our fail-closed / $0 budget principle.

### 2. Checkpoint and Dependency Discovery
- The official Docker image `mctlab/omnizart:latest` was pulled and verified.
- Python 3.11 with pre-configured Cython/C audio libraries (`madmom`, `vamp`, `libsndfile`, `portaudio`) runs out-of-the-box.
- All pre-trained checkpoints (`music_piano`, `music_piano-v2`, `music_pop`, `music_note_stream`, `chord`, `drum`, `vocal`, `beat`) are already baked into the image under `/usr/local/lib/python3.11/dist-packages/omnizart/checkpoints`. No dynamic checkpoint download is needed.

### 3. Empirical Benchmark Results (Constrained 2-vCPU / 16 GB Profile)
Benchmarks were executed on standardized audio slices from Sophia Liu's classical solo piano recording (*Tchaikovsky/Pletnev Pas de Deux*):

| Clip Duration | Model | Model Init | Transcribe Time | Total Wall-Clock | Peak RSS Memory | MIDI Notes Extracted | Audio / Compute Ratio |
|---|---|---|---|---|---|---|---|
| **1 minute** (60s) | Piano | 3.92 s | 35.84 s | **39.76 s** | 1,672 MB (~1.67 GB) | 480 notes | ~1.7x real-time |
| **1 minute** (60s) | PianoV2 | 4.25 s | 40.44 s | **44.69 s** | 2,434 MB (~2.43 GB) | 442 notes | ~1.5x real-time |
| **3 minutes** (180s) | Piano | 3.55 s | 77.96 s | **81.51 s** (~1m 21s) | 2,074 MB (~2.07 GB) | 1,391 notes | ~2.3x real-time |
| **5 minutes** (300s) | Piano | 4.16 s | 111.32 s | **115.49 s** (~1m 55s) | 2,691 MB (~2.69 GB) | 2,431 notes | **~2.7x real-time** |

Key Observations:
- **Feature Extraction:** Over 60% of transcribe time is Librosa feature extraction (CQT/STFT), while neural network batch prediction is fast (12-59 batches take only ~6s to ~30s).
- **Linear Scaling:** Compute time scales sub-linearly with song length due to fixed overhead (~40s for 1m, ~81s for 3m, ~115s for 5m).
- **Memory Consumption:** Peak memory remains below 2.7 GB even on a full 5-minute song.
- **Piano vs PianoV2:** `Piano` is slightly faster, uses ~750 MB less RAM, and captures richer note density on polyphonic piano acoustics.

## Decisions

1. **Compute Worker Model: Pull-Based Worker on PC / Local Host (Option B as Primary)**
   - Because HF Spaces Docker is now paid-only, the worker will run as a lightweight pull daemon on the user's PC/laptop (or any available machine with Docker).
   - Because the worker is **pull-based**, it connects outbound to Cloudflare D1/KV queue; no public inbound IP, no domain, and no open router ports are required.
   - The worker container runs using `mctlab/omnizart:latest` with zero code modifications needed to the ML core.

2. **Song Length Limit and Processing SLA**
   - Retain the **5-minute maximum duration** (~300s). The empirical test proved that a 5-minute song completes in under 2 minutes (115s) with 2.69 GB RAM footprint.
   - Adjust the user-facing SLA from "~30s" to:
     - 1-minute songs: ~40 seconds
     - 3-minute songs: ~1 minute 20 seconds
     - 5-minute songs: ~1 minute 55 seconds
   - The UI will display an honest, real-time stage progress indicator ("Analyzing audio features...", "Inferring notes...", "Generating MIDI...") so users are informed throughout the ~1–2 minute window.

3. **Primary Model for v1**
   - Ship with `Piano` as the primary default model (faster, lower memory footprint, high note fidelity).
   - Keep `PianoV2` selectable via advanced settings in the UI.

4. **Frontend Reuse**
   - Adapt the rich Web Audio and piano roll frontend from `D:\basicpitch-studio` (`pianoroll.js`, `synth.js`, transport bar, and canvas visualizer) for Phase 3 on Cloudflare Pages.

## Consequences
- **Positive:** True $0 infrastructure cost. Completely immune to cloud GPU/container price hikes or quota changes. No credit card required.
- **Positive:** 5-minute song duration is preserved without memory issues.
- **Negative / Trade-off:** The service processes jobs only when the host worker process is running. When offline, the Cloudflare Worker API will gracefully inform users ("Worker asleep / queue paused").

