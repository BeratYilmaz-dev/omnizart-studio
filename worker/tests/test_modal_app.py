import os
import sys
from pathlib import Path
from unittest.mock import patch, MagicMock
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from modal_app import process_transcription_request, process_multitrack_parallel, validate_webhook_auth

def test_process_multitrack_parallel_spawn(tmp_path):
    payload = {
        "job_id": "test-multi-par",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/multi.mid",
        "zip_put_url": "https://example.com/stems.zip?sig=abc",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "MultiTrack",
    }

    dummy_midi_bytes = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"

    mock_call = MagicMock()
    mock_call.get.return_value = dummy_midi_bytes

    mock_runner = MagicMock()
    mock_runner.spawn.return_value = mock_call

    def fake_download(url, dest):
        dest.write_bytes(b"RIFF dummy wav")

    with patch("modal_app.download_audio", side_effect=fake_download), \
         patch("modal_app.upload_midi", return_value=None), \
         patch("modal_app.upload_zip", return_value=None), \
         patch("modal_app.send_callback") as mock_cb, \
         patch("modal_app.extract_midi_metrics", return_value={"totalNotes": 42, "minPitch": 36, "maxPitch": 84, "durationSec": 12.5}), \
         patch("merge_stems.merge_stems", return_value=(tmp_path / "multi.mid", tmp_path / "stems.zip", {"drums": {"totalNotes": 10}, "vocals": {"totalNotes": 12}, "keys": {"totalNotes": 20}})):

        result = process_multitrack_parallel(payload, stem_runner=mock_runner)
        assert result["success"] is True
        assert result["job_id"] == "test-multi-par"
        assert result["model"] == "MultiTrack"
        assert mock_runner.spawn.call_count == 3
        # Callbacks: initial running, kickoff milestone, 3 stem milestones, merge milestone, final done
        assert mock_cb.call_count >= 6


def test_process_multitrack_parallel_starmap_fallback(tmp_path):
    payload = {
        "job_id": "test-multi-par-starmap",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/multi.mid",
        "zip_put_url": "https://example.com/stems.zip?sig=abc",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "MultiTrack",
    }

    dummy_midi_bytes = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"

    mock_runner = MagicMock(spec=["starmap"])
    mock_runner.starmap.return_value = [dummy_midi_bytes, dummy_midi_bytes, dummy_midi_bytes]

    def fake_download(url, dest):
        dest.write_bytes(b"RIFF dummy wav")

    with patch("modal_app.download_audio", side_effect=fake_download), \
         patch("modal_app.upload_midi", return_value=None), \
         patch("modal_app.upload_zip", return_value=None), \
         patch("modal_app.send_callback") as mock_cb, \
         patch("modal_app.extract_midi_metrics", return_value={"totalNotes": 42, "minPitch": 36, "maxPitch": 84, "durationSec": 12.5}), \
         patch("merge_stems.merge_stems", return_value=(tmp_path / "multi.mid", tmp_path / "stems.zip", {"drums": {"totalNotes": 10}, "vocals": {"totalNotes": 12}, "keys": {"totalNotes": 20}})):

        result = process_multitrack_parallel(payload, stem_runner=mock_runner)
        assert result["success"] is True
        assert result["job_id"] == "test-multi-par-starmap"
        assert result["model"] == "MultiTrack"
        assert mock_runner.starmap.call_count == 1


def test_process_multitrack_parallel_handles_remote_stem_timeout(tmp_path):
    payload = {
        "job_id": "test-multi-par-timeout",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/multi.mid",
        "zip_put_url": "https://example.com/stems.zip?sig=abc",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "MultiTrack",
    }

    dummy_midi_bytes = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"

    success_call = MagicMock()
    success_call.get.return_value = dummy_midi_bytes

    timeout_call = MagicMock()
    # Simulate Modal function timeout exception
    timeout_call.get.side_effect = TimeoutError("Task's current input hit its timeout of 360s")

    mock_runner = MagicMock()
    # Drums & Vocals succeed, Keys times out
    mock_runner.spawn.side_effect = [success_call, success_call, timeout_call]

    def fake_download(url, dest):
        dest.write_bytes(b"RIFF dummy wav")

    with patch("modal_app.download_audio", side_effect=fake_download), \
         patch("modal_app.upload_midi", return_value=None), \
         patch("modal_app.upload_zip", return_value=None), \
         patch("modal_app.send_callback") as mock_cb, \
         patch("modal_app.extract_midi_metrics", return_value={"totalNotes": 22, "minPitch": 36, "maxPitch": 84, "durationSec": 12.5}), \
         patch("merge_stems.merge_stems", return_value=(tmp_path / "multi.mid", tmp_path / "stems.zip", {"drums": {"totalNotes": 10}, "vocals": {"totalNotes": 12}, "keys": None})):

        result = process_multitrack_parallel(payload, stem_runner=mock_runner)
        assert result["success"] is True
        assert result["job_id"] == "test-multi-par-timeout"
        assert result["model"] == "MultiTrack"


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
