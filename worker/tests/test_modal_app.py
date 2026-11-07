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
        spawn_models = [c.args[2] for c in mock_runner.spawn.call_args_list]
        assert "Piano" in spawn_models
        assert "Pop" not in spawn_models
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


def test_process_multitrack_parallel_tolerates_transient_polling_loop(tmp_path):
    payload = {
        "job_id": "test-multi-par-transient",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/multi.mid",
        "zip_put_url": "https://example.com/stems.zip?sig=abc",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "MultiTrack",
    }

    dummy_midi_bytes = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"

    success_call_1 = MagicMock()
    success_call_1.get.return_value = dummy_midi_bytes

    success_call_2 = MagicMock()
    success_call_2.get.return_value = dummy_midi_bytes

    # Keys call raises transient TimeoutError on tick 1 ("Task in-xxx is still executing"), then succeeds on tick 2
    transient_call = MagicMock()
    transient_call.get.side_effect = [
        TimeoutError("Task in-0123456 is still executing"),
        dummy_midi_bytes,
    ]

    mock_runner = MagicMock()
    mock_runner.spawn.side_effect = [success_call_1, success_call_2, transient_call]

    def fake_download(url, dest):
        dest.write_bytes(b"RIFF dummy wav")

    with patch("modal_app.download_audio", side_effect=fake_download), \
         patch("modal_app.upload_midi", return_value=None), \
         patch("modal_app.upload_zip", return_value=None), \
         patch("modal_app.send_callback"), \
         patch("modal_app.extract_midi_metrics", return_value={"totalNotes": 30, "minPitch": 36, "maxPitch": 84, "durationSec": 12.5}), \
         patch("merge_stems.merge_stems", return_value=(tmp_path / "multi.mid", tmp_path / "stems.zip", {"drums": {"totalNotes": 10}, "vocals": {"totalNotes": 10}, "keys": {"totalNotes": 10}})) as mock_merge:

        result = process_multitrack_parallel(payload, stem_runner=mock_runner)
        assert result["success"] is True
        assert result["job_id"] == "test-multi-par-transient"
        # Verify that all 3 stems were included in merge_stems call
        stem_dict_arg = mock_merge.call_args[0][0]
        assert "drums" in stem_dict_arg
        assert "vocals" in stem_dict_arg
        assert "keys" in stem_dict_arg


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
                stem_put_urls=None,
                preferred_instrument="piano",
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


def test_omnizart_gpu_worker_in_memory_stem_transcription(tmp_path):
    dummy_midi = tmp_path / "transcribed.mid"
    dummy_midi.write_bytes(b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0")

    mock_music = MagicMock()
    mock_music.transcribe.return_value = dummy_midi
    mock_drum = MagicMock()
    mock_drum.transcribe.return_value = dummy_midi
    mock_vocal = MagicMock()
    mock_vocal.transcribe.return_value = dummy_midi

    mock_music_mod = MagicMock(MusicTranscription=MagicMock(return_value=mock_music))
    mock_drum_mod = MagicMock(DrumTranscription=MagicMock(return_value=mock_drum))
    mock_vocal_mod = MagicMock(VocalTranscription=MagicMock(return_value=mock_vocal))

    with patch.dict("sys.modules", {
        "omnizart": MagicMock(),
        "omnizart.music": MagicMock(),
        "omnizart.music.app": mock_music_mod,
        "omnizart.drum": MagicMock(),
        "omnizart.drum.app": mock_drum_mod,
        "omnizart.vocal": MagicMock(),
        "omnizart.vocal.app": mock_vocal_mod,
    }):
        from modal_app import OmnizartGPUWorker
        worker = OmnizartGPUWorker()
        stem_fn = getattr(worker.transcribe_stem, "local", worker.transcribe_stem)

        # 1. Piano stem
        res = stem_fn(b"fake wav", "test.wav", "Piano")
        assert res == dummy_midi.read_bytes()
        mock_music.transcribe.assert_called_once()
        assert mock_music.transcribe.call_args[1]["model_path"] == "Piano"

        # 2. Drum stem
        res_drum = stem_fn(b"fake wav", "test.wav", "Drum")
        assert res_drum == dummy_midi.read_bytes()
        mock_drum.transcribe.assert_called_once()

        # 3. Vocal stem
        res_vocal = stem_fn(b"fake wav", "test.wav", "Vocal")
        assert res_vocal == dummy_midi.read_bytes()
        mock_vocal.transcribe.assert_called_once()


def test_omnizart_gpu_worker_fallback_on_in_memory_error(tmp_path):
    from modal_app import OmnizartGPUWorker
    worker = OmnizartGPUWorker()
    worker.loaded = True

    mock_music = MagicMock()
    mock_music.transcribe.side_effect = RuntimeError("In-memory C++ CUDA graph error")
    worker.music_app = mock_music

    fallback_midi = tmp_path / "fallback.mid"
    fallback_midi.write_bytes(b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0")

    stem_fn = getattr(worker.transcribe_stem, "local", worker.transcribe_stem)

    with patch("transcribe_job.run_transcription", return_value=fallback_midi) as mock_fallback:
        res = stem_fn(b"fake wav", "test.wav", "Piano")
        assert res == fallback_midi.read_bytes()
        mock_fallback.assert_called_once()


def test_omnizart_gpu_worker_transcribe_single():
    from modal_app import OmnizartGPUWorker
    worker = OmnizartGPUWorker()

    single_fn = getattr(worker.transcribe_single, "local", worker.transcribe_single)

    payload = {"job_id": "test-single-gpu"}
    with patch("modal_app.process_transcription_request", return_value={"success": True, "job_id": "test-single-gpu"}) as mock_proc:
        res = single_fn(payload)
        assert res["success"] is True
        mock_proc.assert_called_once_with(payload)


def test_process_transcription_request_with_format_sheets():
    payload = {
        "job_id": "test-job-sheets",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/out.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "Piano",
        "format": "sheets",
        "pdf_put_url": "https://example.com/score.pdf",
        "musicxml_put_url": "https://example.com/score.musicxml",
    }
    with patch("modal_app.run_pipeline", return_value=0) as mock_pipeline:
        with patch("modal_app.shutil.rmtree"):
            result = process_transcription_request(payload)
            assert result["success"] is True
            assert result["job_id"] == "test-job-sheets"
            mock_pipeline.assert_called_once_with(
                job_id="test-job-sheets",
                audio_url="https://example.com/audio.wav",
                midi_put_url="https://example.com/out.mid",
                callback_url="https://api.example.com/callback",
                callback_token="secret-token",
                model="Piano",
                scratch_dir="/tmp/scratch/test-job-sheets",
                zip_put_url=None,
                stem_put_urls=None,
                preferred_instrument="piano",
                format="sheets",
                pdf_put_url="https://example.com/score.pdf",
                musicxml_put_url="https://example.com/score.musicxml",
            )


def test_process_multitrack_parallel_with_format_sheets(tmp_path):
    payload = {
        "job_id": "test-multi-sheets",
        "audio_url": "https://example.com/audio.wav",
        "midi_put_url": "https://example.com/multi.mid",
        "callback_url": "https://api.example.com/callback",
        "callback_token": "secret-token",
        "model": "MultiTrack",
        "format": "sheets",
        "pdf_put_url": "https://example.com/score.pdf",
        "musicxml_put_url": "https://example.com/score.musicxml",
    }

    dummy_midi_bytes = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"
    mock_runner = MagicMock(spec=["starmap"])
    mock_runner.starmap.return_value = [dummy_midi_bytes, dummy_midi_bytes, dummy_midi_bytes]

    def fake_download(url, dest):
        dest.write_bytes(b"RIFF dummy wav")

    def fake_render(midi_in, output_pdf=None, output_musicxml=None):
        if output_pdf:
            output_pdf.write_bytes(b"%PDF dummy")
        if output_musicxml:
            output_musicxml.write_bytes(b"<?xml dummy")
        return {"pdf": output_pdf, "musicxml": output_musicxml}

    with patch("modal_app.download_audio", side_effect=fake_download), \
         patch("modal_app.upload_midi"), \
         patch("modal_app.send_callback"), \
         patch("modal_app.extract_midi_metrics", return_value={"totalNotes": 30, "minPitch": 36, "maxPitch": 84, "durationSec": 12.5}), \
         patch("merge_stems.merge_stems", return_value=(tmp_path / "multi.mid", tmp_path / "stems.zip", {"drums": {"totalNotes": 10}, "vocals": {"totalNotes": 10}, "keys": {"totalNotes": 10}})), \
         patch("sheet_music.render_midi_to_sheets", side_effect=fake_render) as mock_render, \
         patch("transcribe_job.upload_sheet_pdf") as mock_upload_pdf, \
         patch("transcribe_job.upload_musicxml") as mock_upload_xml:

        result = process_multitrack_parallel(payload, stem_runner=mock_runner)
        assert result["success"] is True
        assert mock_render.called
        assert mock_upload_pdf.called
        assert mock_upload_xml.called


