"""Unit tests for YourMT3 multi-track pipeline and lazy import fallback."""

import sys
from pathlib import Path
from unittest.mock import MagicMock, patch
import pytest
import pretty_midi

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from transcribe_job import run_yourmt3_transcription, run_pipeline


def _create_sample_midi(path: Path) -> Path:
    pm = pretty_midi.PrettyMIDI()
    piano = pretty_midi.Instrument(program=0, is_drum=False, name="Piano")
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=60, start=0.0, end=1.0))
    drums = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")
    drums.notes.append(pretty_midi.Note(velocity=100, pitch=36, start=0.0, end=0.1))
    pm.instruments.extend([piano, drums])
    path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(path))
    return path


def test_run_yourmt3_transcription_success(tmp_path: Path):
    import wave
    audio_file = tmp_path / "test.wav"
    with wave.open(str(audio_file), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x00\x00" * 1600)
    out_dir = tmp_path / "out"

    # Mock mt3_infer module and transcribe function
    mock_midi = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=0)
    inst.notes.append(pretty_midi.Note(velocity=90, pitch=60, start=0, end=1))
    mock_midi.instruments.append(inst)

    mock_mt3_module = MagicMock()
    mock_mt3_module.transcribe.return_value = mock_midi

    with patch.dict(sys.modules, {"mt3_infer": mock_mt3_module}):
        result_mid = run_yourmt3_transcription(audio_file, out_dir)
        assert result_mid.exists()
        assert result_mid.name == "yourmt3_raw.mid"
        assert mock_mt3_module.transcribe.call_count == 1
        args, kwargs = mock_mt3_module.transcribe.call_args
        assert kwargs.get("model") == "yourmt3"
        import numpy as np
        assert isinstance(args[0], np.ndarray)


def test_run_yourmt3_transcription_missing_dependency(tmp_path: Path):
    audio_file = tmp_path / "test.wav"
    audio_file.write_bytes(b"dummy")

    with patch.dict(sys.modules, {"mt3_infer": None}):
        with pytest.raises(RuntimeError, match="mt3_infer is not installed"):
            run_yourmt3_transcription(audio_file, tmp_path / "out")


def test_run_pipeline_multitrack_with_yourmt3(tmp_path: Path):
    scratch_dir = tmp_path / "scratch"
    sample_midi = _create_sample_midi(tmp_path / "sample_mt3.mid")

    callbacks = []

    def mock_send_callback(url, token, payload, timeout=15):
        callbacks.append(payload)

    with patch("transcribe_job.download_audio") as mock_dl, \
         patch("transcribe_job.get_audio_duration_sec", return_value=30.0), \
         patch("transcribe_job.upload_midi") as mock_ul_midi, \
         patch("transcribe_job.upload_zip") as mock_ul_zip, \
         patch("transcribe_job.send_callback", side_effect=mock_send_callback), \
         patch("transcribe_job.run_yourmt3_transcription", return_value=sample_midi):

        code = run_pipeline(
            job_id="job_test_mt3",
            audio_url="https://r2.example.com/audio.wav",
            midi_put_url="https://r2.example.com/midi.mid",
            zip_put_url="https://r2.example.com/stems.zip",
            callback_url="https://api.example.com/callback",
            callback_token="secret",
            model="MultiTrack",
            scratch_dir=str(scratch_dir),
        )

        assert code == 0
        assert mock_ul_midi.called
        assert mock_ul_zip.called

        # Verify callbacks sent: 'running' followed by 'done'
        assert len(callbacks) == 2
        assert callbacks[0]["status"] == "running"
        done_cb = callbacks[1]
        assert done_cb["status"] == "done"
        assert done_cb["trackMode"] == "multitrack"
        assert "multiTrackStats" in done_cb
        assert done_cb["multiTrackStats"]["keys"]["totalNotes"] == 1
        assert done_cb["multiTrackStats"]["drums"]["totalNotes"] == 1


def test_run_pipeline_multitrack_fallback_to_omnizart(tmp_path: Path):
    scratch_dir = tmp_path / "scratch_fb"
    drum_midi = _create_sample_midi(tmp_path / "drum_fb.mid")
    vocal_midi = _create_sample_midi(tmp_path / "vocal_fb.mid")
    keys_midi = _create_sample_midi(tmp_path / "keys_fb.mid")

    callbacks = []

    def mock_send_callback(url, token, payload, timeout=15):
        callbacks.append(payload)

    def mock_run_transcription(audio_path, output_dir, model="Piano", timeout=700):
        if model == "Drum":
            return drum_midi
        elif model == "Vocal":
            return vocal_midi
        return keys_midi

    with patch("transcribe_job.download_audio"), \
         patch("transcribe_job.get_audio_duration_sec", return_value=45.0), \
         patch("transcribe_job.upload_midi"), \
         patch("transcribe_job.upload_zip"), \
         patch("transcribe_job.send_callback", side_effect=mock_send_callback), \
         patch("transcribe_job.run_yourmt3_transcription", side_effect=RuntimeError("mt3_infer not found")), \
         patch("transcribe_job.run_transcription", side_effect=mock_run_transcription):

        code = run_pipeline(
            job_id="job_test_fallback",
            audio_url="https://r2.example.com/audio.wav",
            midi_put_url="https://r2.example.com/midi.mid",
            zip_put_url="https://r2.example.com/stems.zip",
            callback_url="https://api.example.com/callback",
            callback_token="secret",
            model="MultiTrack",
            scratch_dir=str(scratch_dir),
        )

        assert code == 0
        done_cb = callbacks[1]
        assert done_cb["status"] == "done"
        assert done_cb["trackMode"] == "multitrack"

