import os
import sys
from pathlib import Path
from unittest.mock import patch, MagicMock
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from modal_app import process_transcription_request, validate_webhook_auth

def test_process_transcription_request_success():
    payload = {
        "job_id": "test-job-123",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/out.mid",
        "zip_put_url": "https://example.com/stems.zip",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "Piano",
    }
    with patch("modal_app.run_pipeline", return_value=0) as mock_pipeline:
        with patch("modal_app.shutil.rmtree") as mock_rm:
            result = process_transcription_request(payload)
            assert result["success"] is True
            assert result["job_id"] == "test-job-123"
            mock_pipeline.assert_called_once_with(
                job_id="test-job-123",
                audio_url="https://example.com/audio.wav",
                midi_put_url="https://example.com/out.mid",
                callback_url="https://api.example.com/callback",
                callback_token="secret-token",
                model="Piano",
                scratch_dir="/tmp/scratch/test-job-123",
                zip_put_url="https://example.com/stems.zip",
            )
            # Verify cleanup was called
            mock_rm.assert_called_once_with("/tmp/scratch/test-job-123", ignore_errors=True)

def test_process_transcription_request_failure_sends_callback_and_cleans_up():
    payload = {
        "job_id": "test-job-err",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/out.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "Drum",
    }
    with patch("modal_app.run_pipeline", side_effect=RuntimeError("GPU OOM")):
        with patch("modal_app.send_callback") as mock_cb:
            with patch("modal_app.shutil.rmtree") as mock_rm:
                result = process_transcription_request(payload)
                assert result["success"] is False
                assert "GPU OOM" in result["error"]
                mock_cb.assert_called_once_with(
                    "https://api.example.com/callback",
                    "secret-token",
                    {"status": "failed", "error": "Modal GPU transcription error: GPU OOM"},
                )
                # Verify cleanup happened in finally block even on error
                mock_rm.assert_called_once_with("/tmp/scratch/test-job-err", ignore_errors=True)

def test_process_transcription_request_missing_required_fields():
    payload = {
        "model": "Piano"
    }
    result = process_transcription_request(payload)
    assert result["success"] is False
    assert "Missing required parameter" in result["error"]

def test_process_transcription_request_rejects_malformed_job_id():
    payload = {
        "job_id": "../../etc/passwd",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/out.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "Piano",
    }
    result = process_transcription_request(payload)
    assert result["success"] is False
    assert "Invalid job_id format" in result["error"]

def test_validate_webhook_auth():
    payload = {"callback_token": "valid-secret-token"}
    # Correct authorization
    assert validate_webhook_auth(payload, "Bearer valid-secret-token") is True
    # Wrong token
    assert validate_webhook_auth(payload, "Bearer wrong-token") is False
    # Missing header
    assert validate_webhook_auth(payload, None) is False
    # Empty token in payload
    assert validate_webhook_auth({}, "Bearer token") is False
