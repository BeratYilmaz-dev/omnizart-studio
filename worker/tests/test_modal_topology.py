"""Unit tests for Modal GPU topology, image definitions, and dual-task orchestration."""

import sys
from pathlib import Path
from unittest.mock import MagicMock, patch
import pytest

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import modal_app


def test_modal_worker_classes_exist():
    """Verify both worker classes exist in modal_app."""
    assert hasattr(modal_app, "OmnizartGPUWorker")
    assert hasattr(modal_app, "YourMT3GPUWorker")
    mt3_worker = modal_app.YourMT3GPUWorker()
    assert hasattr(mt3_worker, "transcribe_multitrack")


def test_process_transcription_request_multitrack(tmp_path: Path):
    """Verify process_transcription_request executes pipeline for MultiTrack."""
    payload = {
        "job_id": "test_job_123",
        "audio_url": "https://r2.example.com/audio.wav",
        "midi_put_url": "https://r2.example.com/midi.mid",
        "zip_put_url": "https://r2.example.com/stems.zip",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret_token",
        "model": "MultiTrack",
    }

    with patch("modal_app.run_pipeline") as mock_pipeline:
        res = modal_app.process_transcription_request(payload)
        assert res["success"] is True
        assert res["job_id"] == "test_job_123"
        assert res["model"] == "MultiTrack"
        assert mock_pipeline.called
        assert mock_pipeline.call_args.kwargs["model"] == "MultiTrack"


def test_run_gpu_job_routing_multitrack():
    """Verify run_gpu_job dispatches MultiTrack to YourMT3GPUWorker."""
    payload = {
        "job_id": "job_mt3_route",
        "model": "MultiTrack",
        "audio_url": "https://r2.example.com/audio.wav",
        "midi_put_url": "https://r2.example.com/midi.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "token",
    }

    mock_mt3_worker = MagicMock()
    mock_mt3_worker.transcribe_multitrack.remote.return_value = {"success": True, "job_id": "job_mt3_route"}
    mock_mt3_worker.transcribe_multitrack.return_value = {"success": True, "job_id": "job_mt3_route"}

    with patch("modal_app.YourMT3GPUWorker", return_value=mock_mt3_worker):
        call_fn = getattr(modal_app.run_gpu_job, "local", modal_app.run_gpu_job)
        result = call_fn(payload)
        assert result["success"] is True
        assert mock_mt3_worker.transcribe_multitrack.remote.called or mock_mt3_worker.transcribe_multitrack.called


def test_run_gpu_job_multitrack_fallback_to_omnizart():
    """Verify run_gpu_job falls back to Omnizart when YourMT3 worker fails."""
    payload = {
        "job_id": "job_mt3_fb",
        "model": "MultiTrack",
        "audio_url": "https://r2.example.com/audio.wav",
        "midi_put_url": "https://r2.example.com/midi.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "token",
    }

    mock_mt3_worker = MagicMock()
    # Simulate remote error in YourMT3 worker
    mock_mt3_worker.transcribe_multitrack.remote.side_effect = RuntimeError("GPU OOM in YourMT3")
    mock_mt3_worker.transcribe_multitrack.side_effect = RuntimeError("GPU OOM in YourMT3")

    with patch("modal_app.YourMT3GPUWorker", return_value=mock_mt3_worker), \
         patch("modal_app.process_multitrack_parallel", return_value={"success": True, "fallback": True}) as mock_parallel:
        call_fn = getattr(modal_app.run_gpu_job, "local", modal_app.run_gpu_job)
        res = call_fn(payload)
        assert res["success"] is True
        assert mock_parallel.called
