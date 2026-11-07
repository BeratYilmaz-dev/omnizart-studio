import os
import sys
from pathlib import Path
import subprocess
from unittest.mock import patch, MagicMock
import wave

import pytest
import pretty_midi

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from transcribe_job import (
    extract_midi_metrics,
    run_pipeline,
    download_audio,
    upload_midi,
    upload_sheet_pdf,
    upload_musicxml,
    send_callback,
    run_transcription,
    get_audio_duration_sec,
    main,
    MAX_FILE_SIZE_BYTES,
    MAX_AUDIO_DURATION_SEC,
    TRANSCRIPTION_TIMEOUT_SEC,
    ALLOWED_FORMATS,
)


def create_test_midi(file_path: Path, notes_pitches=(60, 72), note_duration=0.5) -> Path:
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=0)
    for i, pitch in enumerate(notes_pitches):
        inst.notes.append(
            pretty_midi.Note(
                velocity=100,
                pitch=pitch,
                start=float(i) * note_duration,
                end=float(i + 1) * note_duration,
            )
        )
    pm.instruments.append(inst)
    pm.write(str(file_path))
    return file_path


def create_test_wav(file_path: Path, duration_sec: float = 2.0, sample_rate: int = 8000) -> Path:
    n_frames = int(duration_sec * sample_rate)
    with wave.open(str(file_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * n_frames)
    return file_path


def test_extract_midi_metrics_valid(tmp_path):
    midi_file = tmp_path / "test.mid"
    create_test_midi(midi_file, notes_pitches=(60, 72))

    stats = extract_midi_metrics(midi_file)
    assert stats["total_notes"] == 2
    assert stats["totalNotes"] == 2
    assert stats["min_pitch"] == 60
    assert stats["minPitch"] == 60
    assert stats["max_pitch"] == 72
    assert stats["maxPitch"] == 72
    assert stats["durationSec"] > 0


def test_extract_midi_metrics_empty(tmp_path):
    midi_file = tmp_path / "empty.mid"
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=0)
    pm.instruments.append(inst)
    pm.write(str(midi_file))

    stats = extract_midi_metrics(midi_file)
    assert stats["totalNotes"] == 0
    assert stats["total_notes"] == 0
    assert stats["minPitch"] is None
    assert stats["maxPitch"] is None


def test_extract_midi_metrics_fallback_to_mido(tmp_path):
    midi_file = tmp_path / "fallback.mid"
    create_test_midi(midi_file, notes_pitches=(55, 65, 75))

    with patch("pretty_midi.PrettyMIDI", side_effect=Exception("pretty_midi parse error")):
        stats = extract_midi_metrics(midi_file)
        assert stats["totalNotes"] == 3
        assert stats["minPitch"] == 55
        assert stats["maxPitch"] == 75
        assert stats["durationSec"] > 0


def test_get_audio_duration_sec(tmp_path):
    wav_file = tmp_path / "test.wav"
    create_test_wav(wav_file, duration_sec=3.5, sample_rate=8000)
    duration = get_audio_duration_sec(wav_file)
    assert duration == 3.5


def test_pipeline_download_failure(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.get", side_effect=Exception("Connection refused")):
            code = run_pipeline(
                job_id="job-123",
                audio_url="https://r2.example.com/audio.wav",
                midi_put_url="https://r2.example.com/output.mid",
                callback_url="https://api.example.com/callback",
                callback_token="secret-token",
                scratch_dir=str(tmp_path),
            )

    assert code != 0
    # Should have sent "running" then "failed"
    assert len(callback_calls) >= 2
    assert callback_calls[0]["status"] == "running"
    assert callback_calls[-1]["status"] == "failed"
    assert "Connection refused" in callback_calls[-1]["error"]


def test_pipeline_zero_notes_detected(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    empty_midi = tmp_path / "input.mid"
    pm = pretty_midi.PrettyMIDI()
    pm.write(str(empty_midi))

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio") as mock_dl:
            with patch("transcribe_job.run_transcription", return_value=empty_midi):
                code = run_pipeline(
                    job_id="job-zero",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[0]["status"] == "running"
    assert callback_calls[-1]["status"] == "failed"
    assert "No pitched piano notes detected in audio" in callback_calls[-1]["error"]


def test_pipeline_audio_duration_exceeded(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("transcribe_job.get_audio_duration_sec", return_value=361.0):
                code = run_pipeline(
                    job_id="job-long-audio",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "exceeds maximum allowed duration" in callback_calls[-1]["error"]


def test_pipeline_midi_duration_exceeded(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    midi_file = tmp_path / "long.mid"
    create_test_midi(midi_file, notes_pitches=(60,), note_duration=370.0)

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("transcribe_job.run_transcription", return_value=midi_file):
                code = run_pipeline(
                    job_id="job-long-midi",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "Extracted MIDI duration" in callback_calls[-1]["error"]


def test_pipeline_subprocess_timeout(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch(
                "subprocess.run",
                side_effect=subprocess.TimeoutExpired(cmd=["docker"], timeout=500),
            ):
                code = run_pipeline(
                    job_id="job-timeout",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "Transcription timed out after 500 seconds" in callback_calls[-1]["error"]


def test_pipeline_called_process_error_with_stderr(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    err = subprocess.CalledProcessError(1, cmd=["docker"], stderr="CUDA out of memory in feature extraction")

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("subprocess.run", side_effect=err):
                code = run_pipeline(
                    job_id="job-cpe",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "CUDA out of memory" in callback_calls[-1]["error"]
    assert "exit code 1" in callback_calls[-1]["error"]


def test_pipeline_success(tmp_path):
    callback_calls = []
    put_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def mock_put(url, data=None, headers=None, timeout=None):
        put_calls.append({"url": url, "data": data, "headers": headers})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    midi_file = tmp_path / "input.mid"
    create_test_midi(midi_file, notes_pitches=(60, 64, 67, 72))

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put", side_effect=mock_put):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", return_value=midi_file):
                    code = run_pipeline(
                        job_id="job-success",
                        audio_url="https://r2.example.com/audio.wav",
                        midi_put_url="https://r2.example.com/output.mid",
                        callback_url="https://api.example.com/callback",
                        callback_token="secret-token",
                        model="PianoV2",
                        scratch_dir=str(tmp_path),
                    )

    assert code == 0
    assert len(callback_calls) == 2
    assert callback_calls[0] == {"status": "running"}
    assert callback_calls[1]["status"] == "done"
    assert callback_calls[1]["midiStats"]["totalNotes"] == 4
    assert callback_calls[1]["midiStats"]["minPitch"] == 60
    assert callback_calls[1]["midiStats"]["maxPitch"] == 72
    assert callback_calls[1]["midiStats"]["durationSec"] > 0

    assert len(put_calls) == 1
    assert put_calls[0]["headers"]["Content-Type"] == "audio/midi"


def test_transcription_subprocess_error(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("subprocess.run", side_effect=Exception("Docker failed with OOM")):
                code = run_pipeline(
                    job_id="job-fail",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "Docker failed with OOM" in callback_calls[-1]["error"]


def test_download_audio_max_size_exceeded(tmp_path):
    dest = tmp_path / "oversize.wav"
    oversize_bytes = MAX_FILE_SIZE_BYTES + 1024

    mock_resp = MagicMock()
    mock_resp.__enter__.return_value = mock_resp
    mock_resp.iter_content.return_value = [b"x" * 65536 for _ in range((oversize_bytes // 65536) + 1)]
    mock_resp.raise_for_status = MagicMock()

    with patch("requests.get", return_value=mock_resp):
        with pytest.raises(ValueError, match="exceeds maximum allowed size"):
            download_audio("https://r2.example.com/huge.wav", dest)


def test_download_audio_empty_file(tmp_path):
    dest = tmp_path / "empty.wav"
    mock_resp = MagicMock()
    mock_resp.__enter__.return_value = mock_resp
    mock_resp.iter_content.return_value = []
    mock_resp.raise_for_status = MagicMock()

    with patch("requests.get", return_value=mock_resp):
        with pytest.raises(ValueError, match="Downloaded audio file is empty"):
            download_audio("https://r2.example.com/empty.wav", dest)


def test_run_transcription_docker(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")

    expected_mid = tmp_path / "input.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "docker" in cmd[0]
        assert "mctlab/omnizart:latest" in cmd
        assert "--model-path" in cmd
        assert "Piano" in cmd
        assert timeout == TRANSCRIPTION_TIMEOUT_SEC
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/bin/docker" if x == "docker" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="Piano")
            assert mid == expected_mid


def test_run_transcription_cli_fallback(tmp_path):
    audio_path = tmp_path / "song.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")

    expected_mid = tmp_path / "song.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "omnizart" in cmd[0]
        assert "music" in cmd
        assert "transcribe" in cmd
        assert timeout == TRANSCRIPTION_TIMEOUT_SEC
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/local/bin/omnizart" if x == "omnizart" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="PianoV2")
            assert mid == expected_mid


def test_run_transcription_invalid_model(tmp_path):
    audio_path = tmp_path / "input.wav"
    with pytest.raises(ValueError, match="Invalid model 'Violin'"):
        run_transcription(audio_path, tmp_path, model="Violin")


def test_run_transcription_missing_midi(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")

    mock_proc = MagicMock()
    mock_proc.stdout = ""
    mock_proc.stderr = "Omnizart crashed"

    with patch("subprocess.run", return_value=mock_proc):
        with pytest.raises(FileNotFoundError, match="No MIDI file generated by Omnizart"):
            run_transcription(audio_path, tmp_path, model="Piano")


def test_send_callback(monkeypatch):
    mock_post = MagicMock()
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.raise_for_status = MagicMock()
    mock_post.return_value = mock_resp

    with patch("requests.post", mock_post):
        send_callback("https://api.example.com/cb", "my-token", {"status": "running"})
        mock_post.assert_called_once_with(
            "https://api.example.com/cb",
            json={"status": "running"},
            headers={"Authorization": "Bearer my-token", "Content-Type": "application/json"},
            timeout=15,
        )


def test_upload_midi(tmp_path):
    midi_file = tmp_path / "out.mid"
    midi_file.write_bytes(b"MThd sample midi data")

    mock_put = MagicMock()
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.raise_for_status = MagicMock()
    mock_put.return_value = mock_resp

    with patch("requests.put", mock_put):
        upload_midi(midi_file, "https://r2.example.com/put-target")
        mock_put.assert_called_once_with(
            "https://r2.example.com/put-target",
            data=b"MThd sample midi data",
            headers={"Content-Type": "audio/midi"},
            timeout=60,
        )


def test_cli_main_success(tmp_path, monkeypatch):
    test_args = [
        "transcribe_job.py",
        "--job-id", "job-cli",
        "--audio-url", "https://r2.example.com/in.wav",
        "--midi-put-url", "https://r2.example.com/out.mid",
        "--callback-url", "https://api.example.com/cb",
        "--callback-token", "tok",
        "--model", "Piano",
        "--scratch-dir", str(tmp_path),
    ]
    monkeypatch.setattr(sys, "argv", test_args)

    with patch("transcribe_job.run_pipeline", return_value=0) as mock_pipe:
        ret = main()
        assert ret == 0
        mock_pipe.assert_called_once_with(
            job_id="job-cli",
            audio_url="https://r2.example.com/in.wav",
            midi_put_url="https://r2.example.com/out.mid",
            callback_url="https://api.example.com/cb",
            callback_token="tok",
            model="Piano",
            scratch_dir=str(tmp_path),
        )


def test_run_transcription_drum_docker(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")
    expected_mid = tmp_path / "input.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "docker" in cmd[0]
        assert "drum" in cmd
        assert "transcribe" in cmd
        assert "--model-path" not in cmd
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/bin/docker" if x == "docker" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="Drum")
            assert mid == expected_mid


def test_run_transcription_vocal_docker(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")
    expected_mid = tmp_path / "input.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "docker" in cmd[0]
        assert "vocal" in cmd
        assert "transcribe" in cmd
        assert "--model-path" not in cmd
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/bin/docker" if x == "docker" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="Vocal")
            assert mid == expected_mid


def test_run_transcription_drum_cli(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")
    expected_mid = tmp_path / "input.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "omnizart" in cmd[0]
        assert "drum" in cmd
        assert "transcribe" in cmd
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/local/bin/omnizart" if x == "omnizart" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="Drum")
            assert mid == expected_mid


def test_run_transcription_vocal_cli(tmp_path):
    audio_path = tmp_path / "input.wav"
    audio_path.write_bytes(b"RIFF dummy wav data")
    expected_mid = tmp_path / "input.mid"

    def mock_subprocess_run(cmd, check=True, capture_output=True, text=True, timeout=None):
        assert "omnizart" in cmd[0]
        assert "vocal" in cmd
        assert "transcribe" in cmd
        expected_mid.write_bytes(b"MThd dummy midi")
        mock_proc = MagicMock()
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("shutil.which", side_effect=lambda x: "/usr/local/bin/omnizart" if x == "omnizart" else None):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            mid = run_transcription(audio_path, tmp_path, model="Vocal")
            assert mid == expected_mid


def test_pipeline_multitrack_success(tmp_path):
    callback_calls = []
    put_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def mock_put(url, data=None, headers=None, timeout=None):
        put_calls.append({"url": url, "data": data, "headers": headers})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    drum_mid = tmp_path / "drum.mid"
    vocal_mid = tmp_path / "vocal.mid"
    music_mid = tmp_path / "music.mid"
    create_test_midi(drum_mid, notes_pitches=(36, 38))
    create_test_midi(vocal_mid, notes_pitches=(65, 67))
    create_test_midi(music_mid, notes_pitches=(60, 64))

    def fake_run_transcription(audio_path, out_dir, model=None):
        if model == "Drum":
            return drum_mid
        elif model == "Vocal":
            return vocal_mid
        elif model == "Piano":
            return music_mid
        raise ValueError(f"Unexpected model: {model}")

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put", side_effect=mock_put):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", side_effect=fake_run_transcription):
                    code = run_pipeline(
                        job_id="job-multi",
                        audio_url="https://r2.example.com/audio.wav",
                        midi_put_url="https://r2.example.com/multitrack.mid",
                        callback_url="https://api.example.com/callback",
                        callback_token="secret-token",
                        model="MultiTrack",
                        scratch_dir=str(tmp_path),
                        zip_put_url="https://r2.example.com/stems.zip",
                    )

    assert code == 0
    assert len(callback_calls) == 2
    assert callback_calls[0] == {"status": "running"}

    done_cb = callback_calls[1]
    assert done_cb["status"] == "done"
    assert done_cb["trackMode"] == "multitrack"
    assert "midiStats" in done_cb
    assert done_cb["midiStats"]["totalNotes"] == 6  # 2 + 2 + 2
    assert "multiTrackStats" in done_cb
    assert done_cb["multiTrackStats"]["drums"]["totalNotes"] == 2
    assert done_cb["multiTrackStats"]["vocals"]["totalNotes"] == 2
    assert done_cb["multiTrackStats"]["keys"]["totalNotes"] == 2

    assert len(put_calls) == 2
    put_urls = [p["url"] for p in put_calls]
    assert "https://r2.example.com/multitrack.mid" in put_urls
    assert "https://r2.example.com/stems.zip" in put_urls

    midi_put = next(p for p in put_calls if p["url"] == "https://r2.example.com/multitrack.mid")
    assert midi_put["headers"]["Content-Type"] == "audio/midi"

    zip_put = next(p for p in put_calls if p["url"] == "https://r2.example.com/stems.zip")
    assert zip_put["headers"]["Content-Type"] == "application/zip"


def test_pipeline_multitrack_without_zip_put_url(tmp_path):
    callback_calls = []
    put_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def mock_put(url, data=None, headers=None, timeout=None):
        put_calls.append({"url": url, "data": data, "headers": headers})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    music_mid = tmp_path / "music.mid"
    create_test_midi(music_mid, notes_pitches=(60, 64))

    def fake_run_transcription(audio_path, out_dir, model=None):
        if model == "Drum":
            raise Exception("No drums in track")
        elif model == "Vocal":
            raise Exception("No vocals in track")
        elif model == "Piano":
            return music_mid
        raise ValueError(f"Unexpected model: {model}")

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put", side_effect=mock_put):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", side_effect=fake_run_transcription):
                    code = run_pipeline(
                        job_id="job-multi-nozip",
                        audio_url="https://r2.example.com/audio.wav",
                        midi_put_url="https://r2.example.com/multitrack.mid",
                        callback_url="https://api.example.com/callback",
                        callback_token="secret-token",
                        model="MultiTrack",
                        scratch_dir=str(tmp_path),
                        zip_put_url=None,
                    )

    assert code == 0
    done_cb = callback_calls[1]
    assert done_cb["status"] == "done"
    assert done_cb["trackMode"] == "multitrack"
    assert done_cb["multiTrackStats"]["keys"]["totalNotes"] == 2
    assert done_cb["multiTrackStats"]["drums"]["totalNotes"] == 0
    assert done_cb["multiTrackStats"]["vocals"]["totalNotes"] == 0

    # Only MIDI was uploaded, not zip
    assert len(put_calls) == 1
    assert put_calls[0]["url"] == "https://r2.example.com/multitrack.mid"


def test_cli_main_with_zip_put_url(tmp_path, monkeypatch):
    test_args = [
        "transcribe_job.py",
        "--job-id", "job-cli-zip",
        "--audio-url", "https://r2.example.com/in.wav",
        "--midi-put-url", "https://r2.example.com/out.mid",
        "--callback-url", "https://api.example.com/cb",
        "--callback-token", "tok",
        "--model", "MultiTrack",
        "--scratch-dir", str(tmp_path),
        "--zip-put-url", "https://r2.example.com/stems.zip",
    ]
    monkeypatch.setattr(sys, "argv", test_args)

    with patch("transcribe_job.run_pipeline", return_value=0) as mock_pipe:
        ret = main()
        assert ret == 0
        mock_pipe.assert_called_once_with(
            job_id="job-cli-zip",
            audio_url="https://r2.example.com/in.wav",
            midi_put_url="https://r2.example.com/out.mid",
            callback_url="https://api.example.com/cb",
            callback_token="tok",
            model="MultiTrack",
            scratch_dir=str(tmp_path),
            zip_put_url="https://r2.example.com/stems.zip",
        )


def test_pipeline_single_track_drum_success(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    drum_mid = tmp_path / "drum.mid"
    create_test_midi(drum_mid, notes_pitches=(36, 38))

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put"):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", return_value=drum_mid):
                    code = run_pipeline(
                        job_id="job-drum-single",
                        audio_url="https://r2.example.com/audio.wav",
                        midi_put_url="https://r2.example.com/output.mid",
                        callback_url="https://api.example.com/callback",
                        callback_token="secret-token",
                        model="Drum",
                        scratch_dir=str(tmp_path),
                    )

    assert code == 0
    assert callback_calls[1]["status"] == "done"
    assert callback_calls[1]["trackMode"] == "single"
    assert callback_calls[1]["midiStats"]["totalNotes"] == 2


def test_pipeline_multitrack_all_passes_fail(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def fail_transcription(audio_path, out_dir, model=None):
        raise Exception(f"{model} failed")

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("transcribe_job.run_transcription", side_effect=fail_transcription):
                code = run_pipeline(
                    job_id="job-multi-all-fail",
                    audio_url="https://r2.example.com/audio.wav",
                    midi_put_url="https://r2.example.com/output.mid",
                    callback_url="https://api.example.com/callback",
                    callback_token="secret-token",
                    model="MultiTrack",
                    scratch_dir=str(tmp_path),
                )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "No notes detected across any stem" in callback_calls[-1]["error"]


def test_upload_sheet_pdf(tmp_path):
    pdf_file = tmp_path / "score.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 dummy pdf data")

    mock_put = MagicMock()
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.raise_for_status = MagicMock()
    mock_put.return_value = mock_resp

    with patch("requests.put", mock_put):
        upload_sheet_pdf(pdf_file, "https://r2.example.com/score.pdf")
        mock_put.assert_called_once_with(
            "https://r2.example.com/score.pdf",
            data=b"%PDF-1.4 dummy pdf data",
            headers={"Content-Type": "application/pdf"},
            timeout=60,
        )


def test_upload_musicxml(tmp_path):
    xml_file = tmp_path / "score.musicxml"
    xml_file.write_bytes(b"<?xml dummy musicxml data")

    mock_put = MagicMock()
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.raise_for_status = MagicMock()
    mock_put.return_value = mock_resp

    with patch("requests.put", mock_put):
        upload_musicxml(xml_file, "https://r2.example.com/score.musicxml")
        mock_put.assert_called_once_with(
            "https://r2.example.com/score.musicxml",
            data=b"<?xml dummy musicxml data",
            headers={"Content-Type": "application/vnd.recordare.musicxml+xml"},
            timeout=60,
        )


def test_pipeline_sheets_format_single_track_success(tmp_path):
    callback_calls = []
    put_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def mock_put(url, data=None, headers=None, timeout=None):
        put_calls.append({"url": url, "data": data, "headers": headers})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    midi_file = tmp_path / "input.mid"
    create_test_midi(midi_file, notes_pitches=(60, 64, 67, 72))

    def fake_render_sheets(midi_in, output_pdf=None, output_musicxml=None):
        assert midi_in.exists()
        if output_pdf:
            output_pdf.write_bytes(b"%PDF-1.4 test pdf")
        if output_musicxml:
            output_musicxml.write_bytes(b"<?xml test xml")
        return {"pdf": output_pdf, "musicxml": output_musicxml}

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put", side_effect=mock_put):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", return_value=midi_file):
                    with patch("sheet_music.render_midi_to_sheets", side_effect=fake_render_sheets) as mock_render:
                        code = run_pipeline(
                            job_id="job-sheets",
                            audio_url="https://r2.example.com/audio.wav",
                            midi_put_url="https://r2.example.com/output.mid",
                            callback_url="https://api.example.com/callback",
                            callback_token="secret-token",
                            model="Piano",
                            scratch_dir=str(tmp_path),
                            format="sheets",
                            pdf_put_url="https://r2.example.com/score.pdf",
                            musicxml_put_url="https://r2.example.com/score.musicxml",
                        )

    assert code == 0
    assert callback_calls[0] == {"status": "running"}
    assert callback_calls[1]["status"] == "done"

    mock_render.assert_called_once_with(
        midi_file,
        output_pdf=tmp_path / "score.pdf",
        output_musicxml=tmp_path / "score.musicxml",
    )

    put_urls = [p["url"] for p in put_calls]
    assert "https://r2.example.com/output.mid" in put_urls
    assert "https://r2.example.com/score.pdf" in put_urls
    assert "https://r2.example.com/score.musicxml" in put_urls

    pdf_put = next(p for p in put_calls if p["url"] == "https://r2.example.com/score.pdf")
    assert pdf_put["headers"]["Content-Type"] == "application/pdf"
    assert pdf_put["data"] == b"%PDF-1.4 test pdf"

    xml_put = next(p for p in put_calls if p["url"] == "https://r2.example.com/score.musicxml")
    assert xml_put["headers"]["Content-Type"] == "application/vnd.recordare.musicxml+xml"
    assert xml_put["data"] == b"<?xml test xml"


def test_pipeline_sheets_format_multitrack_success(tmp_path):
    callback_calls = []
    put_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    def mock_put(url, data=None, headers=None, timeout=None):
        put_calls.append({"url": url, "data": data, "headers": headers})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    music_mid = tmp_path / "music.mid"
    create_test_midi(music_mid, notes_pitches=(60, 64))

    def fake_run_transcription(audio_path, out_dir, model=None):
        if model == "Piano":
            return music_mid
        raise Exception(f"No {model}")

    def fake_render_sheets(midi_in, output_pdf=None, output_musicxml=None):
        assert midi_in.exists()
        if output_pdf:
            output_pdf.write_bytes(b"%PDF-1.4 test multitrack pdf")
        if output_musicxml:
            output_musicxml.write_bytes(b"<?xml test multitrack xml")
        return {"pdf": output_pdf, "musicxml": output_musicxml}

    with patch("requests.post", side_effect=mock_post):
        with patch("requests.put", side_effect=mock_put):
            with patch("transcribe_job.download_audio"):
                with patch("transcribe_job.run_transcription", side_effect=fake_run_transcription):
                    with patch("sheet_music.render_midi_to_sheets", side_effect=fake_render_sheets) as mock_render:
                        code = run_pipeline(
                            job_id="job-multi-sheets",
                            audio_url="https://r2.example.com/audio.wav",
                            midi_put_url="https://r2.example.com/multitrack.mid",
                            callback_url="https://api.example.com/callback",
                            callback_token="secret-token",
                            model="MultiTrack",
                            scratch_dir=str(tmp_path),
                            format="sheets",
                            pdf_put_url="https://r2.example.com/score.pdf",
                            musicxml_put_url="https://r2.example.com/score.musicxml",
                        )

    assert code == 0
    assert callback_calls[1]["status"] == "done"
    assert mock_render.called
    render_args = mock_render.call_args
    assert render_args.kwargs["output_pdf"] == tmp_path / "score.pdf"
    assert render_args.kwargs["output_musicxml"] == tmp_path / "score.musicxml"


def test_pipeline_sheets_failure_reports_failed_callback(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    midi_file = tmp_path / "input.mid"
    create_test_midi(midi_file, notes_pitches=(60, 64))

    with patch("requests.post", side_effect=mock_post):
        with patch("transcribe_job.download_audio"):
            with patch("transcribe_job.run_transcription", return_value=midi_file):
                with patch("transcribe_job.upload_midi"):
                    with patch("sheet_music.render_midi_to_sheets", side_effect=RuntimeError("MuseScore crashed")):
                        code = run_pipeline(
                            job_id="job-sheets-crash",
                            audio_url="https://r2.example.com/audio.wav",
                            midi_put_url="https://r2.example.com/output.mid",
                            callback_url="https://api.example.com/callback",
                            callback_token="secret-token",
                            scratch_dir=str(tmp_path),
                            format="sheets",
                        )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "MuseScore crashed" in callback_calls[-1]["error"]


def test_pipeline_invalid_format_raises_error(tmp_path):
    callback_calls = []

    def mock_post(url, json=None, headers=None, timeout=None):
        callback_calls.append(json)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    with patch("requests.post", side_effect=mock_post):
        code = run_pipeline(
            job_id="job-bad-format",
            audio_url="https://r2.example.com/audio.wav",
            midi_put_url="https://r2.example.com/output.mid",
            callback_url="https://api.example.com/callback",
            callback_token="secret-token",
            format="unsupported_format",
            scratch_dir=str(tmp_path),
        )

    assert code != 0
    assert callback_calls[-1]["status"] == "failed"
    assert "Invalid format 'unsupported_format'" in callback_calls[-1]["error"]


def test_cli_main_with_format_sheets(tmp_path, monkeypatch):
    test_args = [
        "transcribe_job.py",
        "--job-id", "job-cli-sheets",
        "--audio-url", "https://r2.example.com/in.wav",
        "--midi-put-url", "https://r2.example.com/out.mid",
        "--callback-url", "https://api.example.com/cb",
        "--callback-token", "tok",
        "--model", "Piano",
        "--scratch-dir", str(tmp_path),
        "--format", "sheets",
        "--pdf-put-url", "https://r2.example.com/score.pdf",
        "--musicxml-put-url", "https://r2.example.com/score.musicxml",
    ]
    monkeypatch.setattr(sys, "argv", test_args)

    with patch("transcribe_job.run_pipeline", return_value=0) as mock_pipe:
        ret = main()
        assert ret == 0
        mock_pipe.assert_called_once_with(
            job_id="job-cli-sheets",
            audio_url="https://r2.example.com/in.wav",
            midi_put_url="https://r2.example.com/out.mid",
            callback_url="https://api.example.com/cb",
            callback_token="tok",
            model="Piano",
            scratch_dir=str(tmp_path),
            format="sheets",
            pdf_put_url="https://r2.example.com/score.pdf",
            musicxml_put_url="https://r2.example.com/score.musicxml",
        )


