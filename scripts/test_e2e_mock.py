#!/usr/bin/env python3
"""End-to-End Smoke & Integration Test for Omnizart Studio.

Simulates the complete cloud pipeline:
1. Client audio generation & local validation (<35 MB, <=360s).
2. API job creation (POST /api/jobs) for Single-Instrument (Piano, Drum, Vocal)
   and MultiTrack models -> receives jobId and presigned R2 upload URL.
3. Audio upload to presigned R2 storage URL (HTTP PUT).
4. Client upload completion notification (POST /api/jobs/:id/uploaded) -> transitions to queued.
5. GitHub Actions worker runner execution (worker/transcribe_job.py):
   - Single-Instrument (Piano / Drum):
     - Streams audio from presigned download URL.
     - Runs model-specific transcription.
     - Extracts MIDI metrics.
     - Uploads MIDI to presigned output URL.
     - Authenticated HMAC/Bearer callback to API.
   - MultiTrack Pipeline:
     - Executes 3-pass transcription (Drum, Vocal, Pop).
     - Merges stems into Type 1 multitrack.mid.
     - Bundles individual stems into stems.zip.
     - Uploads multitrack MIDI and stems.zip to R2 presigned URLs.
     - Dispatches callback with multiTrackStats and trackMode='multitrack'.
6. Client polling loop (GET /api/jobs/:id) -> receives status 'done', download URLs, and stats.
7. Verification of outputs:
   - MIDI binaries: MThd header, MTrk chunks, channel routing (e.g. Channel 10 / 9 for drums).
   - MultiTrack ZIP archive: presence of drums.mid, vocals.mid, keys.mid, multitrack.mid with MThd headers.
   - Fault tolerance: instrumental tracks where vocal stem produces 0 notes succeed cleanly.
8. Validation and security negative tests:
   - File size ceiling (>35 MB) rejection (400).
   - Duration ceiling (>360s) rejection (400).
   - Invalid model rejection (400).
   - Unauthorized callback rejection (401 without valid Bearer token).
"""

from __future__ import annotations

import io
import json
from pathlib import Path
import random
import socket
import struct
import sys
import threading
import time
from typing import Any, Dict, Optional
from unittest.mock import patch
import wave
import zipfile

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import mido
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
ALLOWED_MODELS = ("Piano", "PianoV2", "Drum", "Vocal", "MultiTrack")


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
                if key.endswith(".audio"):
                    content_type = "audio/wav"
                elif key.endswith(".zip"):
                    content_type = "application/zip"
                else:
                    content_type = "audio/midi"
                self.send_header("Content-Type", content_type)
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

                response_body: Dict[str, Any] = {
                    "jobId": job["id"],
                    "status": job["status"],
                    "stageMessage": f"Job is {job['status']}",
                    "downloadMidiUrl": download_url,
                    "midiStats": job.get("midiStats"),
                }

                if job["status"] == "done":
                    if job.get("model") == "MultiTrack" or job.get("trackMode") == "multitrack":
                        response_body["downloadZipUrl"] = f"http://{host}/storage/stems/{job_id}.zip"
                        response_body["multiTrackStats"] = job.get("multiTrackStats")
                        response_body["trackMode"] = job.get("trackMode", "multitrack")
                    else:
                        response_body["trackMode"] = job.get("trackMode", "single")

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

            if model not in ALLOWED_MODELS:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "Invalid transcription model"}')
                return

            job_id = f"smoke-job-{int(time.time() * 1000)}-{random.randint(100, 999)}"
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
                job = self.jobs_db[job_id]
                job["status"] = "queued"
                host = self.headers.get("Host", "127.0.0.1")
                if job.get("model") == "MultiTrack":
                    job["trackMode"] = "multitrack"
                    job["zipPutUrl"] = f"http://{host}/storage/stems/{job_id}.zip"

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
                if "multiTrackStats" in body:
                    self.jobs_db[job_id]["multiTrackStats"] = body["multiTrackStats"]
                if "trackMode" in body:
                    self.jobs_db[job_id]["trackMode"] = body["trackMode"]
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
        raw_frames = bytearray()
        for i in range(num_samples):
            val = int(10000.0 * math.sin(2.0 * math.pi * 440.0 * (i / sample_rate)))
            raw_frames.extend(struct.pack("<h", val))
        wf.writeframes(raw_frames)
    return buf.getvalue()


def create_synthetic_midi(output_path: Path, note_count: int = 12, program: int = 0) -> Path:
    """Generate a valid MIDI file containing pitched notes (e.g. Piano/Keys)."""
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=program, is_drum=False, name="Keys & Accompaniment")

    for i in range(note_count):
        pitch = 60 + (i % 13)
        start = i * 0.25
        end = start + 0.2
        note = pretty_midi.Note(velocity=80, pitch=pitch, start=start, end=end)
        inst.notes.append(note)

    pm.instruments.append(inst)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_path))
    return output_path


def create_synthetic_drum_midi(output_path: Path, note_count: int = 8) -> Path:
    """Generate a valid MIDI file containing drum/percussion notes on Channel 10."""
    pm = pretty_midi.PrettyMIDI()
    drum = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")

    # Standard General MIDI drum notes: 36 (Bass Drum), 38 (Snare), 42 (Closed Hi-Hat), 46 (Open Hi-Hat)
    drum_pitches = [36, 38, 42, 46]
    for i in range(note_count):
        pitch = drum_pitches[i % len(drum_pitches)]
        start = i * 0.3
        end = start + 0.15
        note = pretty_midi.Note(velocity=100, pitch=pitch, start=start, end=end)
        drum.notes.append(note)

    pm.instruments.append(drum)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_path))
    return output_path


def create_synthetic_vocal_midi(output_path: Path, note_count: int = 8) -> Path:
    """Generate a valid MIDI file containing vocal melody notes."""
    pm = pretty_midi.PrettyMIDI()
    vocal = pretty_midi.Instrument(program=54, is_drum=False, name="Lead Vocals")

    for i in range(note_count):
        pitch = 67 + (i % 8)  # G4 to G5 melody range
        start = i * 0.35
        end = start + 0.3
        note = pretty_midi.Note(velocity=85, pitch=pitch, start=start, end=end)
        vocal.notes.append(note)

    pm.instruments.append(vocal)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_path))
    return output_path


def create_empty_midi(output_path: Path) -> Path:
    """Generate an empty MIDI file containing 0 notes (e.g. for instrumental tracks)."""
    pm = pretty_midi.PrettyMIDI()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(output_path))
    return output_path


# ---------------------------------------------------------------------------
# Individual Test Scenario Implementations
# ---------------------------------------------------------------------------

def test_piano_pipeline(base_url: str, client: requests.Session, scratch_dir: Path) -> None:
    """End-to-End Test: Single-Instrument Piano Transcription Pipeline."""
    print("\n--- [Scenario 1] Single-Instrument Piano Transcription Pipeline ---")
    audio_bytes = create_synthetic_piano_wav(duration_sec=3.0)

    # 1. Job Creation
    create_resp = client.post(f"{base_url}/api/jobs", json={
        "filename": "solo_piano.wav",
        "sizeBytes": len(audio_bytes),
        "durationSec": 3.0,
        "model": "Piano",
        "turnstileToken": "smoke-test-token",
    })
    assert create_resp.status_code == 201, f"Piano job creation failed: {create_resp.text}"
    job_info = create_resp.json()
    job_id = job_info["jobId"]
    upload_url = job_info["uploadUrl"]

    # 2. Upload Audio
    put_resp = client.put(upload_url, data=audio_bytes, headers={"Content-Type": "audio/wav"})
    assert put_resp.status_code == 200, "Audio upload failed"

    # 3. Notify Uploaded
    notify_resp = client.post(f"{base_url}/api/jobs/{job_id}/uploaded")
    assert notify_resp.status_code == 200, "Upload notification failed"

    # 4. Worker Execution
    def mock_piano_transcription(audio_file: Path, out_dir: Path, model: str = "Piano", timeout: int = 500) -> Path:
        return create_synthetic_midi(out_dir / "piano.mid", note_count=16)

    with patch("transcribe_job.run_transcription", side_effect=mock_piano_transcription):
        code = transcribe_job.run_pipeline(
            job_id=job_id,
            audio_url=f"{base_url}/storage/raw/{job_id}.audio",
            midi_put_url=f"{base_url}/storage/midi/{job_id}.mid",
            callback_url=f"{base_url}/api/internal/jobs/{job_id}/callback",
            callback_token=CALLBACK_SECRET,
            model="Piano",
            scratch_dir=str(scratch_dir / job_id),
        )
    assert code == 0, f"Worker pipeline exited with code {code}"

    # 5. Poll Status
    poll_resp = client.get(f"{base_url}/api/jobs/{job_id}")
    assert poll_resp.status_code == 200
    status_data = poll_resp.json()
    assert status_data["status"] == "done"
    assert status_data.get("trackMode") == "single"
    assert status_data.get("downloadZipUrl") is None
    assert status_data["midiStats"]["totalNotes"] == 16

    # 6. Binary MIDI Verification
    midi_resp = client.get(status_data["downloadMidiUrl"])
    assert midi_resp.status_code == 200
    midi_bytes = midi_resp.content
    assert midi_bytes.startswith(b"MThd")
    assert b"MTrk" in midi_bytes

    pm = pretty_midi.PrettyMIDI(io.BytesIO(midi_bytes))
    assert len(pm.instruments[0].notes) == 16
    print("  [PASS] Piano pipeline completed successfully with 16 parsed notes.")


def test_drum_pipeline(base_url: str, client: requests.Session, scratch_dir: Path) -> None:
    """End-to-End Test: Single-Instrument Drum Transcription Pipeline."""
    print("\n--- [Scenario 2] Single-Instrument Drum Transcription Pipeline ---")
    audio_bytes = create_synthetic_piano_wav(duration_sec=2.5)

    # 1. Job Creation with model='Drum'
    create_resp = client.post(f"{base_url}/api/jobs", json={
        "filename": "solo_drums.wav",
        "sizeBytes": len(audio_bytes),
        "durationSec": 2.5,
        "model": "Drum",
        "turnstileToken": "smoke-test-token",
    })
    assert create_resp.status_code == 201, f"Drum job creation failed: {create_resp.text}"
    job_info = create_resp.json()
    job_id = job_info["jobId"]
    upload_url = job_info["uploadUrl"]

    # 2. Upload Audio
    put_resp = client.put(upload_url, data=audio_bytes, headers={"Content-Type": "audio/wav"})
    assert put_resp.status_code == 200

    # 3. Notify Uploaded
    notify_resp = client.post(f"{base_url}/api/jobs/{job_id}/uploaded")
    assert notify_resp.status_code == 200

    # 4. Worker Execution with model='Drum'
    def mock_drum_transcription(audio_file: Path, out_dir: Path, model: str = "Drum", timeout: int = 500) -> Path:
        return create_synthetic_drum_midi(out_dir / "solo_drums.mid", note_count=10)

    with patch("transcribe_job.run_transcription", side_effect=mock_drum_transcription):
        code = transcribe_job.run_pipeline(
            job_id=job_id,
            audio_url=f"{base_url}/storage/raw/{job_id}.audio",
            midi_put_url=f"{base_url}/storage/midi/{job_id}.mid",
            callback_url=f"{base_url}/api/internal/jobs/{job_id}/callback",
            callback_token=CALLBACK_SECRET,
            model="Drum",
            scratch_dir=str(scratch_dir / job_id),
        )
    assert code == 0

    # 5. Poll Status
    poll_resp = client.get(f"{base_url}/api/jobs/{job_id}")
    assert poll_resp.status_code == 200
    status_data = poll_resp.json()
    assert status_data["status"] == "done"
    assert status_data.get("trackMode") == "single"
    assert status_data.get("downloadZipUrl") is None
    assert status_data["midiStats"]["totalNotes"] == 10

    # 6. Binary MIDI Verification & Channel 10 (0-indexed 9) Routing Check
    midi_resp = client.get(status_data["downloadMidiUrl"])
    assert midi_resp.status_code == 200
    midi_bytes = midi_resp.content
    assert midi_bytes.startswith(b"MThd")

    # Mido inspection: verify note messages on Channel 9 (MIDI Channel 10)
    mid = mido.MidiFile(file=io.BytesIO(midi_bytes))
    channels = {msg.channel for trk in mid.tracks for msg in trk if hasattr(msg, "channel")}
    assert 9 in channels, f"Expected Channel 10 (0-indexed 9) for drums, got {channels}"

    # PrettyMIDI inspection: verify is_drum is True
    pm = pretty_midi.PrettyMIDI(io.BytesIO(midi_bytes))
    assert len(pm.instruments) >= 1
    assert pm.instruments[0].is_drum is True, "PrettyMIDI instrument should have is_drum=True"
    assert len(pm.instruments[0].notes) == 10
    print("  [PASS] Drum pipeline completed successfully: 10 notes routed to MIDI Channel 10.")


def test_multitrack_pipeline(base_url: str, client: requests.Session, scratch_dir: Path) -> None:
    """End-to-End Test: Full MultiTrack Band Pipeline with Stems ZIP & Type 1 MIDI."""
    print("\n--- [Scenario 3] Full MultiTrack Band Pipeline with Stems ZIP ---")
    audio_bytes = create_synthetic_piano_wav(duration_sec=3.0)

    # 1. Job Creation with model='MultiTrack'
    create_resp = client.post(f"{base_url}/api/jobs", json={
        "filename": "full_band_track.wav",
        "sizeBytes": len(audio_bytes),
        "durationSec": 3.0,
        "model": "MultiTrack",
        "turnstileToken": "smoke-test-token",
    })
    assert create_resp.status_code == 201, f"MultiTrack job creation failed: {create_resp.text}"
    job_info = create_resp.json()
    job_id = job_info["jobId"]
    upload_url = job_info["uploadUrl"]

    # 2. Upload Audio
    put_resp = client.put(upload_url, data=audio_bytes, headers={"Content-Type": "audio/wav"})
    assert put_resp.status_code == 200

    # 3. Notify Uploaded
    notify_resp = client.post(f"{base_url}/api/jobs/{job_id}/uploaded")
    assert notify_resp.status_code == 200

    # 4. Worker Execution with 3 passes (Drum, Vocal, Pop/Keys) and stems.zip generation
    zip_put_url = f"{base_url}/storage/stems/{job_id}.zip"

    def mock_multitrack_transcription(audio_file: Path, out_dir: Path, model: str = "Piano", timeout: int = 500) -> Path:
        if model == "Drum":
            return create_synthetic_drum_midi(out_dir / "drums.mid", note_count=8)
        elif model == "Vocal":
            return create_synthetic_vocal_midi(out_dir / "vocals.mid", note_count=6)
        elif model in ("Piano", "Pop"):
            return create_synthetic_midi(out_dir / "keys.mid", note_count=12)
        return create_synthetic_midi(out_dir / f"{model.lower()}.mid", note_count=12)

    with patch("transcribe_job.run_transcription", side_effect=mock_multitrack_transcription):
        code = transcribe_job.run_pipeline(
            job_id=job_id,
            audio_url=f"{base_url}/storage/raw/{job_id}.audio",
            midi_put_url=f"{base_url}/storage/midi/{job_id}.mid",
            callback_url=f"{base_url}/api/internal/jobs/{job_id}/callback",
            callback_token=CALLBACK_SECRET,
            model="MultiTrack",
            scratch_dir=str(scratch_dir / job_id),
            zip_put_url=zip_put_url,
        )
    assert code == 0, f"Worker pipeline exited with code {code}"

    # 5. Poll Status
    poll_resp = client.get(f"{base_url}/api/jobs/{job_id}")
    assert poll_resp.status_code == 200
    status_data = poll_resp.json()
    assert status_data["status"] == "done"
    assert status_data.get("trackMode") == "multitrack"
    assert status_data.get("downloadMidiUrl") is not None
    assert status_data.get("downloadZipUrl") is not None

    stats = status_data.get("multiTrackStats", {})
    assert stats.get("drums", {}).get("totalNotes") == 8
    assert stats.get("vocals", {}).get("totalNotes") == 6
    assert stats.get("keys", {}).get("totalNotes") == 12
    assert status_data["midiStats"]["totalNotes"] == 26  # 8 + 6 + 12

    # 6. Verify Combined MultiTrack MIDI Binary (Type 1, Channels 0, 1, 9)
    midi_resp = client.get(status_data["downloadMidiUrl"])
    assert midi_resp.status_code == 200
    midi_bytes = midi_resp.content
    assert midi_bytes.startswith(b"MThd")
    assert b"MTrk" in midi_bytes

    mid = mido.MidiFile(file=io.BytesIO(midi_bytes))
    assert mid.type == 1, f"Expected Type 1 multi-track MIDI, got Type {mid.type}"
    channels = {msg.channel for trk in mid.tracks for msg in trk if hasattr(msg, "channel")}
    assert 0 in channels, "MultiTrack MIDI must contain Channel 0 (Keys)"
    assert 1 in channels, "MultiTrack MIDI must contain Channel 1 (Vocals)"
    assert 9 in channels, "MultiTrack MIDI must contain Channel 9 (Drums / Channel 10)"

    # 7. Verify Stems ZIP Archive (all 4 files present with valid MThd headers)
    zip_resp = client.get(status_data["downloadZipUrl"])
    assert zip_resp.status_code == 200
    assert zip_resp.headers.get("Content-Type") == "application/zip"

    with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
        namelist = zf.namelist()
        expected_files = {"drums.mid", "vocals.mid", "keys.mid", "multitrack.mid"}
        for exp in expected_files:
            assert exp in namelist, f"Missing stem '{exp}' in stems.zip (present: {namelist})"
            content = zf.read(exp)
            assert content.startswith(b"MThd"), f"Stem '{exp}' does not have a valid MThd header"
            assert len(content) > 32, f"Stem '{exp}' is suspiciously small: {len(content)} bytes"

    print("  [PASS] MultiTrack pipeline completed: valid Type 1 MIDI (ch 0, 1, 9) and verified stems.zip (4 stems).")


def test_multitrack_empty_vocal_pipeline(base_url: str, client: requests.Session, scratch_dir: Path) -> None:
    """End-to-End Test: Fault Tolerance for Instrumental Tracks with 0 Vocal Notes."""
    print("\n--- [Scenario 4] Fault-Tolerant Instrumental MultiTrack (0 Vocal Notes) ---")
    audio_bytes = create_synthetic_piano_wav(duration_sec=3.0)

    # 1. Job Creation
    create_resp = client.post(f"{base_url}/api/jobs", json={
        "filename": "instrumental_track.wav",
        "sizeBytes": len(audio_bytes),
        "durationSec": 3.0,
        "model": "MultiTrack",
        "turnstileToken": "smoke-test-token",
    })
    assert create_resp.status_code == 201
    job_id = create_resp.json()["jobId"]
    upload_url = create_resp.json()["uploadUrl"]

    # 2. Upload Audio & Notify
    client.put(upload_url, data=audio_bytes, headers={"Content-Type": "audio/wav"})
    client.post(f"{base_url}/api/jobs/{job_id}/uploaded")

    # 3. Worker Execution where Vocal pass produces 0 notes
    zip_put_url = f"{base_url}/storage/stems/{job_id}.zip"

    def mock_instrumental_transcription(audio_file: Path, out_dir: Path, model: str = "Piano", timeout: int = 500) -> Path:
        if model == "Drum":
            return create_synthetic_drum_midi(out_dir / "drums.mid", note_count=10)
        elif model == "Vocal":
            return create_empty_midi(out_dir / "vocals.mid")  # 0 notes
        elif model in ("Piano", "Pop"):
            return create_synthetic_midi(out_dir / "keys.mid", note_count=14)
        return create_synthetic_midi(out_dir / f"{model.lower()}.mid", note_count=14)

    with patch("transcribe_job.run_transcription", side_effect=mock_instrumental_transcription):
        code = transcribe_job.run_pipeline(
            job_id=job_id,
            audio_url=f"{base_url}/storage/raw/{job_id}.audio",
            midi_put_url=f"{base_url}/storage/midi/{job_id}.mid",
            callback_url=f"{base_url}/api/internal/jobs/{job_id}/callback",
            callback_token=CALLBACK_SECRET,
            model="MultiTrack",
            scratch_dir=str(scratch_dir / job_id),
            zip_put_url=zip_put_url,
        )
    assert code == 0, f"Worker pipeline exited with code {code}"

    # 4. Poll Status & Verify multiTrackStats
    poll_resp = client.get(f"{base_url}/api/jobs/{job_id}")
    assert poll_resp.status_code == 200
    status_data = poll_resp.json()
    assert status_data["status"] == "done"
    assert status_data.get("trackMode") == "multitrack"

    stats = status_data.get("multiTrackStats", {})
    assert stats.get("vocals", {}).get("totalNotes") == 0, "Vocals totalNotes must be 0"
    assert stats.get("keys", {}).get("totalNotes") == 14
    assert stats.get("drums", {}).get("totalNotes") == 10
    assert status_data["midiStats"]["totalNotes"] == 24  # 14 + 10

    # 5. Combined MIDI contains Keys and Drums
    midi_resp = client.get(status_data["downloadMidiUrl"])
    assert midi_resp.status_code == 200
    pm = pretty_midi.PrettyMIDI(io.BytesIO(midi_resp.content))
    total_notes = sum(len(inst.notes) for inst in pm.instruments)
    assert total_notes == 24

    # 6. Verify stems.zip still contains all 4 stems (with empty vocals.mid included)
    zip_resp = client.get(status_data["downloadZipUrl"])
    assert zip_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
        namelist = zf.namelist()
        for exp in ("multitrack.mid", "keys.mid", "vocals.mid", "drums.mid"):
            assert exp in namelist, f"Expected '{exp}' in stems.zip (found: {namelist})"
            assert zf.read(exp).startswith(b"MThd"), f"{exp} missing MThd header"

    print("  [PASS] Instrumental track handled cleanly: vocals report 0 notes, keys+drums intact.")


def test_security_boundaries(base_url: str, client: requests.Session) -> None:
    """Security Boundary Tests: Verify input rejections and unauthorized callbacks."""
    print("\n--- [Scenario 5] Security & Validation Boundary Tests ---")

    # 1. File size exceeding 35 MB rejected
    resp_too_large = client.post(f"{base_url}/api/jobs", json={
        "filename": "huge.wav",
        "sizeBytes": MAX_FILE_SIZE_BYTES + 1024,
        "durationSec": 120.0,
        "model": "Piano",
    })
    assert resp_too_large.status_code == 400
    assert "35 MB" in resp_too_large.text
    print("  [PASS] File size ceiling (>35 MB) rejected with 400.")

    # 2. Duration exceeding 360 seconds rejected
    resp_too_long = client.post(f"{base_url}/api/jobs", json={
        "filename": "long.wav",
        "sizeBytes": 10000,
        "durationSec": 361.0,
        "model": "MultiTrack",
    })
    assert resp_too_long.status_code == 400
    assert "360s" in resp_too_long.text
    print("  [PASS] Duration ceiling (>360s) rejected with 400.")

    # 3. Invalid model name rejected
    resp_bad_model = client.post(f"{base_url}/api/jobs", json={
        "filename": "audio.wav",
        "sizeBytes": 10000,
        "durationSec": 60.0,
        "model": "Guitar",
    })
    assert resp_bad_model.status_code == 400
    assert "Invalid transcription model" in resp_bad_model.text
    print("  [PASS] Unsupported model ('Guitar') rejected with 400.")

    # 4. Unauthorized callback without Bearer secret rejected with 401
    unauth_callback = client.post(
        f"{base_url}/api/internal/jobs/test-unauth-job/callback",
        json={"status": "running"},
        headers={"Authorization": "Bearer invalid-token-xyz"},
    )
    assert unauth_callback.status_code == 401
    print("  [PASS] Unauthorized worker callback rejected with 401.")


# ---------------------------------------------------------------------------
# Main Test Suite Runner
# ---------------------------------------------------------------------------

def run_e2e_smoke_test() -> None:
    """Execute the comprehensive end-to-end integration test suite."""
    print("=" * 76)
    print("  OMNIZART STUDIO: Multi-Instrument & MultiTrack E2E Integration Suite")
    print("=" * 76)

    # 1. Start in-memory mock server on an ephemeral free port
    server = ThreadingHTTPServer(("127.0.0.1", 0), MockCloudflareR2Server)
    port = server.server_address[1]
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    base_url = f"http://127.0.0.1:{port}"
    print(f"[*] In-memory Cloudflare API & R2 Storage mock started at {base_url}")

    client = requests.Session()
    scratch_dir = PROJECT_ROOT / "worker" / "scratch_e2e"
    scratch_dir.mkdir(parents=True, exist_ok=True)

    try:
        test_piano_pipeline(base_url, client, scratch_dir)
        test_drum_pipeline(base_url, client, scratch_dir)
        test_multitrack_pipeline(base_url, client, scratch_dir)
        test_multitrack_empty_vocal_pipeline(base_url, client, scratch_dir)
        test_security_boundaries(base_url, client)

        print("\n" + "=" * 76)
        print("  ALL END-TO-END SMOKE & INTEGRATION TESTS PASSED (100% SUCCESS)!")
        print("=" * 76 + "\n")

    finally:
        server.shutdown()
        server.server_close()
        import shutil
        shutil.rmtree(scratch_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        run_e2e_smoke_test()
    except Exception as exc:
        print(f"\n[ERROR] E2E Integration Suite Failed: {exc}", file=sys.stderr)
        import traceback
        traceback.print_exc()
        sys.exit(1)
