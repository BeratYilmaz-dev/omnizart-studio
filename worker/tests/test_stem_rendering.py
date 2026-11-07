"""Tests for FluidSynth MIDI-to-audio rendering pipeline."""
import sys
from pathlib import Path
import subprocess
from unittest.mock import patch, MagicMock
import pytest
import pretty_midi

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from merge_stems import render_midi_to_audio, render_all_stems


def create_sample_midi(path: Path, program: int = 0, is_drum: bool = False) -> Path:
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=program, is_drum=is_drum)
    inst.notes.append(pretty_midi.Note(velocity=100, pitch=60, start=0.0, end=1.0))
    pm.instruments.append(inst)
    pm.write(str(path))
    return path


def test_render_midi_to_audio_success(tmp_path: Path):
    midi_file = create_sample_midi(tmp_path / "test.mid")
    out_mp3 = tmp_path / "test.mp3"
    fake_sf2 = tmp_path / "soundfont.sf2"
    fake_sf2.write_bytes(b"sfbk")

    with patch("shutil.which", return_value="/usr/bin/fluidsynth"), \
         patch("subprocess.run") as mock_run:
        def side_effect(cmd, **kwargs):
            if "fluidsynth" in cmd[0]:
                wav_path = Path(cmd[cmd.index("-F") + 1])
                wav_path.write_bytes(b"RIFFWAVE")
            elif "ffmpeg" in cmd[0]:
                out_mp3.write_bytes(b"ID3MP3DATA")
            return MagicMock(returncode=0)
        mock_run.side_effect = side_effect

        result = render_midi_to_audio(midi_file, out_mp3, soundfont=fake_sf2)
        assert result == out_mp3
        assert out_mp3.exists()


def test_render_midi_to_audio_timeout_fallback(tmp_path: Path):
    midi_file = create_sample_midi(tmp_path / "test.mid")
    out_mp3 = tmp_path / "test.mp3"
    fake_sf2 = tmp_path / "soundfont.sf2"
    fake_sf2.write_bytes(b"sfbk")

    with patch("shutil.which", return_value="/usr/bin/fluidsynth"), \
         patch("subprocess.run", side_effect=subprocess.TimeoutExpired(cmd=["fluidsynth"], timeout=15)):
        result = render_midi_to_audio(midi_file, out_mp3, soundfont=fake_sf2)
        assert result is None
        assert not out_mp3.exists()


def test_render_midi_to_audio_missing_tool_or_sf2(tmp_path: Path):
    midi_file = create_sample_midi(tmp_path / "test.mid")
    out_mp3 = tmp_path / "test.mp3"

    # Missing fluidsynth CLI
    with patch("shutil.which", return_value=None):
        result = render_midi_to_audio(midi_file, out_mp3, soundfont=tmp_path / "missing.sf2")
        assert result is None

    # Missing soundfont file
    with patch("shutil.which", return_value="/usr/bin/fluidsynth"):
        result = render_midi_to_audio(midi_file, out_mp3, soundfont=tmp_path / "missing.sf2")
        assert result is None


def test_render_all_stems_mapping(tmp_path: Path):
    keys_mid = create_sample_midi(tmp_path / "keys.mid", program=0)
    drums_mid = create_sample_midi(tmp_path / "drums.mid", program=0, is_drum=True)
    vocals_mid = create_sample_midi(tmp_path / "vocals.mid", program=54)

    fake_sf2 = tmp_path / "soundfont.sf2"
    fake_sf2.write_bytes(b"sfbk")

    stem_files = {
        "keys": keys_mid,
        "drums": drums_mid,
        "vocals": vocals_mid,
    }

    recorded_programs = []

    with patch("shutil.which", return_value="/usr/bin/fluidsynth"), \
         patch("subprocess.run") as mock_run:
        def side_effect(cmd, **kwargs):
            if "fluidsynth" in cmd[0]:
                midi_rendered = Path(cmd[cmd.index("-F") + 3])
                if midi_rendered.exists() and midi_rendered.stat().st_size > 0:
                    try:
                        pm = pretty_midi.PrettyMIDI(str(midi_rendered))
                        if pm.instruments and not pm.instruments[0].is_drum:
                            recorded_programs.append(pm.instruments[0].program)
                    except Exception:
                        pass
                wav_path = Path(cmd[cmd.index("-F") + 1])
                wav_path.write_bytes(b"RIFFWAVE")
            elif "ffmpeg" in cmd[0]:
                out_path = Path(cmd[-1])
                out_path.write_bytes(b"ID3MP3")
            return MagicMock(returncode=0)
        mock_run.side_effect = side_effect

        rendered = render_all_stems(stem_files, tmp_path / "output", preferred_instrument="violin", soundfont=fake_sf2)

        assert "keys" in rendered
        assert "drums" in rendered
        assert "vocals" in rendered
        assert rendered["keys"].name == "keys.mp3"
        # Violin program in GM is 40
        assert 40 in recorded_programs


def test_run_pipeline_with_stem_audio_rendering(tmp_path: Path):
    from transcribe_job import run_pipeline

    # Create dummy input wave file
    input_wav = tmp_path / "dummy.wav"
    input_wav.write_bytes(b"RIFFWAVEfmt ")

    # Create sample midi
    out_midi = tmp_path / "output.mid"
    create_sample_midi(out_midi, program=0)

    callbacks_received = []

    def mock_send_cb(url, token, payload):
        callbacks_received.append(payload)

    uploaded_files = {}

    def mock_requests_put(url, data=None, headers=None, **kwargs):
        uploaded_files[url] = data
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    fake_sf2 = tmp_path / "soundfont.sf2"
    fake_sf2.write_bytes(b"sfbk")

    stem_put_urls = {
        "keys": "https://r2.test/audio/job123_keys.mp3",
    }

    with patch("transcribe_job.download_audio", return_value=input_wav), \
         patch("transcribe_job.get_audio_duration_sec", return_value=10.0), \
         patch("transcribe_job.run_transcription", return_value=out_midi), \
         patch("transcribe_job.send_callback", side_effect=mock_send_cb), \
         patch("requests.put", side_effect=mock_requests_put), \
         patch("shutil.which", return_value="/usr/bin/fluidsynth"), \
         patch("subprocess.run") as mock_run:

        def run_side_effect(cmd, **kwargs):
            if "fluidsynth" in cmd[0]:
                wav_path = Path(cmd[cmd.index("-F") + 1])
                wav_path.write_bytes(b"RIFFWAVE")
            elif "ffmpeg" in cmd[0]:
                out_path = Path(cmd[-1])
                out_path.write_bytes(b"ID3MP3DATA")
            return MagicMock(returncode=0)
        mock_run.side_effect = run_side_effect

        with patch("merge_stems.DEFAULT_SOUNDFONT", fake_sf2):
            code = run_pipeline(
                job_id="job123",
                audio_url="https://r2.test/raw/audio.wav",
                midi_put_url="https://r2.test/midi/job123.mid",
                callback_url="https://api.test/cb",
                callback_token="tok",
                model="Piano",
                scratch_dir=str(tmp_path / "scratch"),
                stem_put_urls=stem_put_urls,
                preferred_instrument="piano",
            )

        assert code == 0
        assert len(callbacks_received) == 2
        assert callbacks_received[0]["status"] == "running"
        done_cb = callbacks_received[1]
        assert done_cb["status"] == "done"
        assert done_cb.get("hasAudioStems") is True
        assert "https://r2.test/audio/job123_keys.mp3" in uploaded_files


def test_run_pipeline_multitrack_with_strings_stem_rendering(tmp_path: Path):
    from transcribe_job import run_pipeline

    input_wav = tmp_path / "ensemble.wav"
    input_wav.write_bytes(b"RIFFWAVEfmt ")

    # Create multitrack midi with strings and drums
    mt3_mid = tmp_path / "mt3.mid"
    pm = pretty_midi.PrettyMIDI()
    strings_inst = pretty_midi.Instrument(program=48, is_drum=False, name="Strings")
    strings_inst.notes.append(pretty_midi.Note(velocity=95, pitch=64, start=0.0, end=1.5))
    drums_inst = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")
    drums_inst.notes.append(pretty_midi.Note(velocity=100, pitch=36, start=0.0, end=0.2))
    pm.instruments.extend([strings_inst, drums_inst])
    pm.write(str(mt3_mid))

    callbacks_received = []
    def mock_send_cb(url, token, payload):
        callbacks_received.append(payload)

    uploaded_files = {}
    def mock_requests_put(url, data=None, headers=None, **kwargs):
        uploaded_files[url] = data
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        return mock_resp

    fake_sf2 = tmp_path / "soundfont.sf2"
    fake_sf2.write_bytes(b"sfbk")

    stem_put_urls = {
        "keys": "https://r2.test/audio/job999_keys.mp3",
        "drums": "https://r2.test/audio/job999_drums.mp3",
        "strings": "https://r2.test/audio/job999_strings.mp3",
    }

    with patch("transcribe_job.download_audio", return_value=input_wav), \
         patch("transcribe_job.get_audio_duration_sec", return_value=12.0), \
         patch("transcribe_job.run_yourmt3_transcription", return_value=mt3_mid), \
         patch("transcribe_job.send_callback", side_effect=mock_send_cb), \
         patch("requests.put", side_effect=mock_requests_put), \
         patch("shutil.which", return_value="/usr/bin/fluidsynth"), \
         patch("subprocess.run") as mock_run:

        def run_side_effect(cmd, **kwargs):
            if "fluidsynth" in cmd[0]:
                wav_path = Path(cmd[cmd.index("-F") + 1])
                wav_path.write_bytes(b"RIFFWAVE")
            elif "ffmpeg" in cmd[0]:
                out_path = Path(cmd[-1])
                out_path.write_bytes(b"ID3MP3DATA")
            return MagicMock(returncode=0)
        mock_run.side_effect = run_side_effect

        with patch("merge_stems.DEFAULT_SOUNDFONT", fake_sf2):
            code = run_pipeline(
                job_id="job999",
                audio_url="https://r2.test/raw/audio.wav",
                midi_put_url="https://r2.test/midi/job999.mid",
                callback_url="https://api.test/cb",
                callback_token="tok",
                model="MultiTrack",
                scratch_dir=str(tmp_path / "scratch_mt3"),
                stem_put_urls=stem_put_urls,
                preferred_instrument="piano",
            )

        assert code == 0
        done_cb = callbacks_received[-1]
        assert done_cb["status"] == "done"
        assert done_cb.get("hasAudioStems") is True
        # Verify strings stem MP3 was actually uploaded!
        assert "https://r2.test/audio/job999_strings.mp3" in uploaded_files
        assert "https://r2.test/audio/job999_drums.mp3" in uploaded_files
        assert "https://r2.test/audio/job999_keys.mp3" in uploaded_files


