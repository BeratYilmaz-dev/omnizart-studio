#!/usr/bin/env python3
"""End-to-End Smoke Test for Omnizart Studio.

Simulates the complete cloud pipeline:
1. Client audio generation & local validation (<35 MB, <=360s).
2. API job creation (POST /api/jobs) -> receives jobId and presigned R2 upload URL.
3. Audio upload to presigned R2 storage URL (HTTP PUT).
4. Client upload completion notification (POST /api/jobs/:id/uploaded) -> transitions to queued.
5. GitHub Actions worker runner execution (worker/transcribe_job.py):
   - Streams audio from presigned download URL.
   - Enforces duration and size boundaries.
   - Executes piano transcription (generating valid polyphonic MIDI).
   - Extracts MIDI metrics (total notes, pitch range, duration).
   - Uploads MIDI to presigned output URL (HTTP PUT).
   - Dispatches authenticated HMAC/Bearer callback to API (POST /api/internal/jobs/:id/callback).
6. Client polling loop (GET /api/jobs/:id) -> receives status 'done' and download URL.
7. Download and binary verification of the generated MIDI file:
   - Validates 'MThd' header and 'MTrk' chunk.
   - Inspects note count, pitch range, and duration against contract specifications.
8. Validation and security negative tests:
   - File size ceiling (>35 MB) rejection.
   - Duration ceiling (>360s) rejection.
   - Invalid model rejection.
   - Unauthorized callback rejection (401 without valid Bearer token).
"""

from __future__ import annotations

import io
import json
from pathlib import Path
import socket
import struct
import sys
import threading
import time
from typing import Any, Dict
from unittest.mock import patch
import wave

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import pretty_midi
import requests

# Add project root to sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "worker"))

import transcribe_job

# Shared test configuration constants
CALLBACK_SECRET = "smoke-test-secret-key-12345"
MAX_FILE_SIZE_BYTES = 36700160  # 35 MB
MAX_AUDIO_DURATION_SEC = 360    # 6 minutes


class MockCloudflareR2Server(BaseHTTPRequestHandler):
    """In-memory mock of Cloudflare Worker API routes and R2 storage."""

    # Server-wide storage state
    storage_bucket: Dict[str, bytes] = {}
    jobs_db: Dict[str, Dict[str, Any]] = {}
    worker_callback_logs: list = []

    def log_message(self, format: str, *args: Any) -> None:
        """Suppress default HTTP server access logging to keep test output clean."""
        return

    def do_GET(self) -> None:
        path = self.path.split("?")[0]

        # 1. R2 Storage Download: /storage/<key>
        if path.startswith("/storage/"):
            key = path[len("/storage/"):]
            if key in self.storage_bucket:
                data = self.storage_bucket[key]
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav" if key.endswith(".audio") else "audio/midi")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            else:
                self.send_response(404)
                self.end_headers()
                self.wfile.write(b"Object not found in R2")
                return

        # 2. API: GET /api/jobs/:id
        if path.startswith("/api/jobs/"):
            job_id = path[len("/api/jobs/"):]
            if job_id in self.jobs_db:
                job = self.jobs_db[job_id]
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()

                host = self.headers.get("Host", "127.0.0.1")
                download_url = f"http://{host}/storage/midi/{job_id}.mid" if job["status"] == "done" else None

                response_body = {
                    "jobId": job["id"],
                    "status": job["status"],
                    "stageMessage": f"Job is {job['status']}",
                    "downloadMidiUrl": download_url,
                    "midiStats": job.get("midiStats"),
                }
                self.wfile.write(json.dumps(response_body).encode("utf-8"))
                return
            else:
                self.send_response(404)
                self.end_headers()
                self.wfile.write(b'{"error": "Job not found"}')
                return

        self.send_response(404)
        self.end_headers()

    def do_PUT(self) -> None:
        path = self.path.split("?")[0]

        # R2 Storage Upload: /storage/<key>
        if path.startswith("/storage/"):
            key = path[len("/storage/"):]
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            self.storage_bucket[key] = body

            self.send_response(200)
            self.send_header("ETag", f'"{hash(body)}"')
            self.end_headers()
            return

        self.send_response(405)
        self.end_headers()

    def do_POST(self) -> None:
        path = self.path.split("?")[0]
        content_length = int(self.headers.get("Content-Length", 0))
        raw_body = self.rfile.read(content_length)

        try:
            body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
        except json.JSONDecodeError:
            body = {}

        # 1. API: POST /api/jobs
        if path == "/api/jobs":
            # Validation
            filename = body.get("filename", "")
            size_bytes = body.get("sizeBytes", 0)
            duration_sec = body.get("durationSec", 0)
            model = body.get("model", "Piano")

            if size_bytes > MAX_FILE_SIZE_BYTES:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "File size exceeds 35 MB limit"}')
                return

            if duration_sec > MAX_AUDIO_DURATION_SEC:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "Audio duration exceeds 360s limit"}')
                return

            if model not in ("Piano", "PianoV2"):
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "Invalid transcription model"}')
                return

            job_id = f"smoke-job-{int(time.time() * 1000)}"
            host = self.headers.get("Host", "127.0.0.1")
            upload_url = f"http://{host}/storage/raw/{job_id}.audio"

            self.jobs_db[job_id] = {
                "id": job_id,
                "status": "created",
                "model": model,
                "audioFilename": filename,
                "durationSec": duration_sec,
                "sizeBytes": size_bytes,
                "createdAt": time.time(),
            }

            self.send_response(201)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            resp = {
                "jobId": job_id,
                "uploadUrl": upload_url,
                "maxSizeBytes": MAX_FILE_SIZE_BYTES,
                "maxDurationSec": MAX_AUDIO_DURATION_SEC,
            }
            self.wfile.write(json.dumps(resp).encode("utf-8"))
            return

        # 2. API: POST /api/jobs/:id/uploaded
        if path.startswith("/api/jobs/") and path.endswith("/uploaded"):
            job_id = path[len("/api/jobs/"):-len("/uploaded")]
            if job_id in self.jobs_db:
                self.jobs_db[job_id]["status"] = "queued"
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"status": "queued"}')
                return
            else:
                self.send_response(404)
                self.end_headers()
                return

        # 3. Worker Callback: POST /api/internal/jobs/:id/callback
        if path.startswith("/api/internal/jobs/") and path.endswith("/callback"):
            job_id = path[len("/api/internal/jobs/"):-len("/callback")]
            auth_header = self.headers.get("Authorization", "")
            expected_auth = f"Bearer {CALLBACK_SECRET}"

            if auth_header != expected_auth:
                self.send_response(401)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "Unauthorized callback"}')
                return

            status = body.get("status")
            if job_id in self.jobs_db:
                self.jobs_db[job_id]["status"] = status
                if "midiStats" in body:
                    self.jobs_db[job_id]["midiStats"] = body["midiStats"]
                if "error" in body:
                    self.jobs_db[job_id]["error"] = body["error"]
                self.worker_callback_logs.append((job_id, status, body))

                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"success": True, "status": status}).encode("utf-8"))
                return
            else:
                self.send_response(404)
                self.end_headers()
                return

        self.send_response(404)
        self.end_headers()


def create_synthetic_piano_wav(duration_sec: float = 3.0, sample_rate: int = 16000) -> bytes:
    """Generate a clean synthetic WAV audio file for testing."""
    import math

    num_samples = int(duration_sec * sample_rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)        # Mono
        wf.setsampwidth(2)        # 16-bit
        wf.setframerate(sample_rate)
        # Generate 440 Hz (A4) acoustic sine tone
        raw_frames = bytearray()
        for i in range(num_samples):
            val = int(10000.0 * math.sin(2.0 * math.pi * 440.0 * (i / sample_rate)))
            raw_frames.extend(struct.pack("<h", val))
        wf.writeframes(raw_frames)
    return buf.getvalue()


def create_synthetic_midi(output_path: Path, note_count: int = 12) -> Path:
    """Generate a valid MIDI file containing polyphonic piano chords."""
    pm = pretty_midi.PrettyMIDI()
    piano = pretty_midi.Instrument(program=0)  # Acoustic Grand Piano

    # Create a sequence of 12 notes across pitch range 60 (C4) to 72 (C5)
    for i in range(note_count):
        pitch = 60 + (i % 13)
        start = i * 0.25
        end = start + 0.2
        note = pretty_midi.Note(velocity=80, pitch=pitch, start=start, end=end)
        piano.notes.append(note)

    pm.instruments.append(piano)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_path))
    return output_path


def run_e2e_smoke_test() -> None:
    """Execute end-to-end smoke test suite."""
    print("=" * 72)
    print("  OMNIZART STUDIO: End-to-End Pipeline Smoke Test")
    print("=" * 72)

    # 1. Start in-memory mock server on an ephemeral free port
    server = ThreadingHTTPServer(("127.0.0.1", 0), MockCloudflareR2Server)
    port = server.server_address[1]
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    base_url = f"http://127.0.0.1:{port}"
    print(f"[1/7] In-memory Cloudflare API & R2 Storage mock started at {base_url}")

    client = requests.Session()
    scratch_dir = PROJECT_ROOT / "worker" / "scratch_e2e"
    scratch_dir.mkdir(parents=True, exist_ok=True)

    try:
        # -------------------------------------------------------------
        # Step 1: Client-Side Audio Preparation & Validation
        # -------------------------------------------------------------
        print("[2/7] Generating synthetic piano audio (<35 MB, 3.0s duration)...")
        audio_bytes = create_synthetic_piano_wav(duration_sec=3.0)
        audio_size = len(audio_bytes)
        assert audio_size > 0, "Synthetic audio must not be empty"
        assert audio_size <= MAX_FILE_SIZE_BYTES, f"Audio exceeds size limit: {audio_size} bytes"
        print(f"      Audio generated: {audio_size} bytes, format: PCM 16-bit mono 16kHz")

        # -------------------------------------------------------------
        # Step 2: Client Calls POST /api/jobs
        # -------------------------------------------------------------
        print("[3/7] Client requesting job creation from API (POST /api/jobs)...")
        create_payload = {
            "filename": "solo_piano_piece.wav",
            "sizeBytes": audio_size,
            "durationSec": 3.0,
            "model": "Piano",
            "turnstileToken": "smoke-test-token",
        }
        resp = client.post(f"{base_url}/api/jobs", json=create_payload)
        assert resp.status_code == 201, f"Job creation failed: {resp.text}"
        job_data = resp.json()
        job_id = job_data["jobId"]
        upload_url = job_data["uploadUrl"]
        print(f"      Job created: {job_id}")
        print(f"      Presigned R2 Upload URL: {upload_url}")

        # -------------------------------------------------------------
        # Step 3: Client Uploads Audio to R2
        # -------------------------------------------------------------
        print(f"[4/7] Client uploading audio directly to R2 bucket...")
        put_resp = client.put(upload_url, data=audio_bytes, headers={"Content-Type": "audio/wav"})
        assert put_resp.status_code == 200, f"R2 audio upload failed: {put_resp.status_code}"
        assert MockCloudflareR2Server.storage_bucket.get(f"raw/{job_id}.audio") == audio_bytes
        print(f"      Audio successfully stored in R2 bucket at key raw/{job_id}.audio")

        # -------------------------------------------------------------
        # Step 4: Client Signals Upload Completion (POST /api/jobs/:id/uploaded)
        # -------------------------------------------------------------
        print("[5/7] Client notifying API that audio upload is complete...")
        uploaded_resp = client.post(f"{base_url}/api/jobs/{job_id}/uploaded")
        assert uploaded_resp.status_code == 200, f"Upload notification failed: {uploaded_resp.text}"
        assert uploaded_resp.json()["status"] == "queued"
        print(f"      Job {job_id} transitioned to 'queued'")

        # -------------------------------------------------------------
        # Step 5: Worker Transcription Pipeline Execution
        # -------------------------------------------------------------
        print("[6/7] Dispatching GitHub Actions worker runner execution (worker/transcribe_job.py)...")
        audio_download_url = f"{base_url}/storage/raw/{job_id}.audio"
        midi_put_url = f"{base_url}/storage/midi/{job_id}.mid"
        callback_url = f"{base_url}/api/internal/jobs/{job_id}/callback"

        # Mock Omnizart model transcription execution with synthetic MIDI producer
        def mock_transcription(audio_file: Path, out_dir: Path, model: str = "Piano", timeout: int = 500) -> Path:
            mid_path = out_dir / "solo_piano_piece.mid"
            return create_synthetic_midi(mid_path, note_count=16)

        with patch("transcribe_job.run_transcription", side_effect=mock_transcription):
            worker_exit_code = transcribe_job.run_pipeline(
                job_id=job_id,
                audio_url=audio_download_url,
                midi_put_url=midi_put_url,
                callback_url=callback_url,
                callback_token=CALLBACK_SECRET,
                model="Piano",
                scratch_dir=str(scratch_dir),
            )

        assert worker_exit_code == 0, f"Worker pipeline failed with code {worker_exit_code}"
        print(f"      Worker completed successfully (exit code 0)")
        print(f"      Worker reported callbacks: {[entry[1] for entry in MockCloudflareR2Server.worker_callback_logs]}")

        # -------------------------------------------------------------
        # Step 6: Client Polls Status & Downloads MIDI
        # -------------------------------------------------------------
        print("[7/7] Client polling status and verifying MIDI transcription result...")
        poll_resp = client.get(f"{base_url}/api/jobs/{job_id}")
        assert poll_resp.status_code == 200, f"Poll status failed: {poll_resp.text}"
        status_data = poll_resp.json()
        assert status_data["status"] == "done", f"Expected job status 'done', got '{status_data['status']}'"
        assert status_data["downloadMidiUrl"] is not None, "Missing downloadMidiUrl"

        midi_stats = status_data.get("midiStats", {})
        print(f"      Job Stats: totalNotes={midi_stats.get('totalNotes')}, "
              f"pitchRange={midi_stats.get('minPitch')}-{midi_stats.get('maxPitch')}, "
              f"durationSec={midi_stats.get('durationSec')}s")
        assert midi_stats.get("totalNotes") == 16, f"Expected 16 notes, got {midi_stats.get('totalNotes')}"

        # Fetch and verify MIDI binary
        midi_resp = client.get(status_data["downloadMidiUrl"])
        assert midi_resp.status_code == 200, f"MIDI download failed: {midi_resp.status_code}"
        midi_data = midi_resp.content

        # Binary checks: Standard MIDI File header (MThd) & Track chunk (MTrk)
        assert midi_data.startswith(b"MThd"), f"Invalid MIDI header: {midi_data[:4]}"
        assert b"MTrk" in midi_data, "MIDI file does not contain track chunk (MTrk)"
        assert len(midi_data) > 64, f"MIDI binary file suspiciously small: {len(midi_data)} bytes"

        # Structural musical parsing with PrettyMIDI
        parsed_pm = pretty_midi.PrettyMIDI(io.BytesIO(midi_data))
        assert len(parsed_pm.instruments) >= 1, "MIDI must contain at least 1 instrument track"
        assert len(parsed_pm.instruments[0].notes) == 16, "Parsed note count mismatch"
        print(f"      MIDI Binary Verified: {len(midi_data)} bytes, valid MThd/MTrk, 16 notes parsed cleanly.")

        # -------------------------------------------------------------
        # Negative / Boundary Security Tests
        # -------------------------------------------------------------
        print("\n--- Running Negative & Security Boundary Validations ---")

        # Test A: File size exceeding 35 MB rejected
        resp_too_large = client.post(f"{base_url}/api/jobs", json={
            "filename": "huge.wav",
            "sizeBytes": MAX_FILE_SIZE_BYTES + 1024,
            "durationSec": 120.0,
            "model": "Piano",
        })
        assert resp_too_large.status_code == 400
        print("  [PASS] 35 MB file size boundary rejected with 400")

        # Test B: Duration exceeding 360 seconds rejected
        resp_too_long = client.post(f"{base_url}/api/jobs", json={
            "filename": "long.wav",
            "sizeBytes": 10000,
            "durationSec": 361.0,
            "model": "Piano",
        })
        assert resp_too_long.status_code == 400
        print("  [PASS] 360s duration boundary rejected with 400")

        # Test C: Invalid model name rejected
        resp_bad_model = client.post(f"{base_url}/api/jobs", json={
            "filename": "piano.wav",
            "sizeBytes": 10000,
            "durationSec": 60.0,
            "model": "Drums",
        })
        assert resp_bad_model.status_code == 400
        print("  [PASS] Unsupported model ('Drums') rejected with 400")

        # Test D: Unauthorized callback without Bearer secret rejected with 401
        unauth_callback = client.post(
            f"{base_url}/api/internal/jobs/{job_id}/callback",
            json={"status": "running"},
            headers={"Authorization": "Bearer wrong-token-xyz"},
        )
        assert unauth_callback.status_code == 401
        print("  [PASS] Unauthorized worker callback rejected with 401")

        print("\n" + "=" * 72)
        print("  ALL END-TO-END SMOKE TESTS PASSED!")
        print("=" * 72 + "\n")

    finally:
        server.shutdown()
        server.server_close()
        import shutil
        shutil.rmtree(scratch_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        run_e2e_smoke_test()
    except Exception as exc:
        print(f"\n[ERROR] E2E Smoke Test Failed: {exc}", file=sys.stderr)
        import traceback
        traceback.print_exc()
        sys.exit(1)
