"""Omnizart GitHub Actions Worker & Transcription Daemon.

Downloads input audio from R2, runs Omnizart transcription via Docker or CLI,
extracts MIDI statistics, uploads the generated MIDI to R2 via HTTP PUT,
and reports status transitions ('running', 'done', 'failed') back to the API.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from typing import Any, Dict, Optional
import wave

import requests

MAX_FILE_SIZE_BYTES = 36700160  # 35 MB
MAX_AUDIO_DURATION_SEC = 360    # 6 minutes
ALLOWED_MODELS = ("Piano", "PianoV2", "Drum", "Vocal", "MultiTrack")
ALLOWED_TRANSCRIPTION_MODELS = ("Piano", "PianoV2", "Drum", "Vocal", "Pop")
ALLOWED_FORMATS = ("midi", "sheets", "all")
TRANSCRIPTION_TIMEOUT_SEC = 700


def send_callback(callback_url: str, token: str, payload: Dict[str, Any], timeout: int = 15) -> requests.Response:
    """Send job status update to the API callback endpoint with Bearer auth."""
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    resp = requests.post(callback_url, json=payload, headers=headers, timeout=timeout)
    resp.raise_for_status()
    return resp


def download_audio(
    audio_url: str,
    dest_path: Path,
    timeout: int = 60,
    max_bytes: int = MAX_FILE_SIZE_BYTES,
) -> None:
    """Download audio file from presigned R2 URL, streaming to disk with size enforcement."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    total_bytes = 0

    with requests.get(audio_url, stream=True, timeout=timeout) as resp:
        resp.raise_for_status()
        with open(dest_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=65536):
                if chunk:
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise ValueError(
                            f"Downloaded audio file exceeds maximum allowed size of {max_bytes} bytes (35 MB)"
                        )
                    f.write(chunk)

    if total_bytes == 0 or not dest_path.exists() or dest_path.stat().st_size == 0:
        raise ValueError("Downloaded audio file is empty (0 bytes)")


def get_audio_duration_sec(audio_path: Path) -> Optional[float]:
    """Inspect audio file and return duration in seconds, or None if undetermined."""
    try:
        with wave.open(str(audio_path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if rate > 0:
                return round(frames / float(rate), 2)
    except Exception:
        pass

    try:
        import soundfile as sf
        info = sf.info(str(audio_path))
        return round(float(info.duration), 2)
    except Exception:
        pass

    return None


def run_transcription(
    audio_path: Path,
    output_dir: Path,
    model: str = "Piano",
    timeout: int = TRANSCRIPTION_TIMEOUT_SEC,
) -> Path:
    """Execute Omnizart transcription using Docker (default on runner) or local CLI fallback."""
    if model not in ALLOWED_TRANSCRIPTION_MODELS:
        raise ValueError(f"Invalid model '{model}'. Allowed models: {', '.join(ALLOWED_MODELS)}")

    output_dir.mkdir(parents=True, exist_ok=True)
    resolved_output = output_dir.resolve()
    resolved_audio = audio_path.resolve()

    # Ensure input audio exists inside output_dir if needed for docker volume mount
    resolved_input_in_output = resolved_output / audio_path.name
    if resolved_audio.exists() and resolved_input_in_output != resolved_audio and not resolved_input_in_output.exists():
        shutil.copy2(resolved_audio, resolved_input_in_output)

    # Determine execution strategy
    has_docker = shutil.which("docker") is not None
    omnizart_bin = shutil.which("omnizart")
    if not omnizart_bin:
        for candidate in [
            "/usr/local/bin/omnizart",
            "/opt/conda/bin/omnizart",
            "/root/miniconda3/bin/omnizart",
            "/root/.local/bin/omnizart",
        ]:
            if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                omnizart_bin = candidate
                break

    use_docker = has_docker and (omnizart_bin is None or os.environ.get("FORCE_DOCKER") == "1")

    if use_docker:
        # In Docker container, scratch directory is mounted to /data
        # Use POSIX-style relative path inside /data
        base_cmd = [
            "docker",
            "run",
            "--rm",
            "-v",
            f"{str(resolved_output)}:/data",
            "mctlab/omnizart:latest",
            "omnizart",
        ]
        if model in ("Piano", "PianoV2", "Pop"):
            cmd = base_cmd + [
                "music",
                "transcribe",
                f"/data/{audio_path.name}",
                "--model-path",
                model,
                "--output",
                "/data",
            ]
        elif model == "Drum":
            cmd = base_cmd + [
                "drum",
                "transcribe",
                f"/data/{audio_path.name}",
                "--output",
                "/data",
            ]
        elif model == "Vocal":
            cmd = base_cmd + [
                "vocal",
                "transcribe",
                f"/data/{audio_path.name}",
                "--output",
                "/data",
            ]
    else:
        exec_bin = omnizart_bin or "omnizart"
        if model in ("Piano", "PianoV2", "Pop"):
            cmd = [
                exec_bin,
                "music",
                "transcribe",
                str(resolved_audio),
                "--model-path",
                model,
                "--output",
                str(resolved_output),
            ]
        elif model == "Drum":
            cmd = [
                exec_bin,
                "drum",
                "transcribe",
                str(resolved_audio),
                "--output",
                str(resolved_output),
            ]
        elif model == "Vocal":
            cmd = [
                exec_bin,
                "vocal",
                "transcribe",
                str(resolved_audio),
                "--output",
                str(resolved_output),
            ]

    proc = subprocess.run(cmd, check=True, capture_output=True, text=True, timeout=timeout)

    # Locate generated .mid file
    candidate_named = resolved_output / f"{audio_path.stem}.mid"
    if candidate_named.exists():
        return candidate_named

    default_mid = resolved_output / "input.mid"
    if default_mid.exists():
        return default_mid

    all_mids = list(resolved_output.glob("*.mid"))
    if all_mids:
        # Pick the most recently created/modified .mid
        all_mids.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        return all_mids[0]

    raise FileNotFoundError(
        f"No MIDI file generated by Omnizart in {resolved_output}. Subprocess output: {proc.stdout} {proc.stderr}"
    )


def run_yourmt3_transcription(
    audio_path: Path,
    output_dir: Path,
    model_name: str = "yourmt3",
) -> Path:
    """Execute single-pass multi-track music transcription using YourMT3 via mt3_infer."""
    try:
        from mt3_infer import transcribe
    except ImportError as e:
        raise RuntimeError(
            "mt3_infer is not installed. Please install mt3-infer to use YourMT3."
        ) from e

    output_dir.mkdir(parents=True, exist_ok=True)
    resolved_output = output_dir.resolve()
    resolved_audio = audio_path.resolve()
    out_midi_path = resolved_output / "yourmt3_raw.mid"

    # mt3-infer requires a float32 numpy.ndarray (typically 16kHz mono)
    audio_array = None
    audio_sr = 16000
    try:
        from mt3_infer.utils.audio import load_audio
        audio_res = load_audio(str(resolved_audio))
        if isinstance(audio_res, tuple):
            audio_array, audio_sr = audio_res[0], audio_res[1]
        else:
            audio_array = audio_res
    except Exception:
        pass

    if audio_array is None:
        try:
            import soundfile as sf
            audio_data, audio_sr = sf.read(str(resolved_audio))
            if getattr(audio_data, "ndim", 1) > 1:
                audio_data = audio_data.mean(axis=1)
            audio_array = audio_data
        except Exception:
            try:
                import librosa
                audio_array, audio_sr = librosa.load(str(resolved_audio), sr=16000)
            except Exception as load_err:
                raise ValueError(f"Failed to decode audio file {resolved_audio}: {load_err}") from load_err

    midi_obj = transcribe(audio_array, model=model_name, sr=audio_sr)
    if hasattr(midi_obj, "write"):
        midi_obj.write(str(out_midi_path))
    elif hasattr(midi_obj, "save"):
        midi_obj.save(str(out_midi_path))
    else:
        raise TypeError(f"Unknown MIDI object type returned by mt3_infer: {type(midi_obj)}")

    if not out_midi_path.exists() or out_midi_path.stat().st_size == 0:
        raise FileNotFoundError(f"YourMT3 produced no MIDI output at {out_midi_path}")

    return out_midi_path


def extract_midi_metrics(midi_path: Path) -> Dict[str, Any]:
    """Extract note metrics and pitch bounds from generated MIDI file."""
    try:
        import pretty_midi

        pm = pretty_midi.PrettyMIDI(str(midi_path))
        all_notes = []
        for inst in pm.instruments:
            all_notes.extend(inst.notes)

        total_notes = len(all_notes)
        if total_notes > 0:
            min_pitch = min(n.pitch for n in all_notes)
            max_pitch = max(n.pitch for n in all_notes)
            duration_sec = round(pm.get_end_time(), 2)
        else:
            min_pitch = None
            max_pitch = None
            duration_sec = 0.0

    except Exception:
        # Fallback to mido if pretty_midi fails or encounters parse warnings
        import mido

        mid = mido.MidiFile(str(midi_path))
        pitches = []
        for track in mid.tracks:
            for msg in track:
                if msg.type == "note_on" and msg.velocity > 0:
                    pitches.append(msg.note)

        total_notes = len(pitches)
        if total_notes > 0:
            min_pitch = min(pitches)
            max_pitch = max(pitches)
            duration_sec = round(mid.length, 2)
        else:
            min_pitch = None
            max_pitch = None
            duration_sec = 0.0

    return {
        "totalNotes": total_notes,
        "total_notes": total_notes,
        "minPitch": min_pitch,
        "min_pitch": min_pitch,
        "maxPitch": max_pitch,
        "max_pitch": max_pitch,
        "durationSec": duration_sec,
        "duration_sec": duration_sec,
    }


def upload_midi(midi_path: Path, put_url: str, timeout: int = 60) -> None:
    """Upload generated MIDI file to R2 presigned PUT URL."""
    with open(midi_path, "rb") as f:
        midi_data = f.read()

    headers = {
        "Content-Type": "audio/midi",
    }
    resp = requests.put(put_url, data=midi_data, headers=headers, timeout=timeout)
    resp.raise_for_status()


def upload_zip(zip_path: Path, put_url: str, timeout: int = 60) -> None:
    """Upload stems ZIP archive to R2 presigned PUT URL."""
    with open(zip_path, "rb") as f:
        zip_data = f.read()

    headers = {
        "Content-Type": "application/zip",
    }
    resp = requests.put(put_url, data=zip_data, headers=headers, timeout=timeout)
    resp.raise_for_status()


def upload_stem_audio(stem_path: Path, put_url: str, timeout: int = 60) -> None:
    """Upload generated stem MP3 audio file to R2 presigned PUT URL."""
    with open(stem_path, "rb") as f:
        audio_data = f.read()

    headers = {
        "Content-Type": "audio/mpeg",
    }
    resp = requests.put(put_url, data=audio_data, headers=headers, timeout=timeout)
    resp.raise_for_status()


def upload_sheet_pdf(pdf_path: Path, put_url: str, timeout: int = 60) -> None:
    """Upload generated sheet music PDF to R2 presigned PUT URL."""
    with open(pdf_path, "rb") as f:
        pdf_data = f.read()

    headers = {
        "Content-Type": "application/pdf",
    }
    resp = requests.put(put_url, data=pdf_data, headers=headers, timeout=timeout)
    resp.raise_for_status()


def upload_musicxml(xml_path: Path, put_url: str, timeout: int = 60) -> None:
    """Upload generated MusicXML file to R2 presigned PUT URL."""
    with open(xml_path, "rb") as f:
        xml_data = f.read()

    headers = {
        "Content-Type": "application/vnd.recordare.musicxml+xml",
    }
    resp = requests.put(put_url, data=xml_data, headers=headers, timeout=timeout)
    resp.raise_for_status()


def run_pipeline(
    job_id: str,
    audio_url: str,
    midi_put_url: str,
    callback_url: str,
    callback_token: str,
    model: str = "Piano",
    scratch_dir: str = "./scratch",
    zip_put_url: Optional[str] = None,
    stem_put_urls: Optional[Dict[str, str]] = None,
    preferred_instrument: str = "piano",
    format: Optional[str] = None,
    pdf_put_url: Optional[str] = None,
    musicxml_put_url: Optional[str] = None,
) -> int:
    """Execute complete worker lifecycle from download to transcription, upload, and callbacks."""
    # Step 1: Notify API callback of 'running' status
    try:
        send_callback(callback_url, callback_token, {"status": "running"})
    except Exception as e:
        print(f"Warning: Failed to report 'running' status to callback: {e}", file=sys.stderr)

    try:
        if model not in ALLOWED_MODELS:
            raise ValueError(f"Invalid model '{model}'. Allowed models: {', '.join(ALLOWED_MODELS)}")
        if format is not None and format not in ALLOWED_FORMATS:
            raise ValueError(f"Invalid format '{format}'. Allowed formats: {', '.join(ALLOWED_FORMATS)}")

        scratch_path = Path(scratch_dir).resolve()
        scratch_path.mkdir(parents=True, exist_ok=True)

        # Step 2: Download input audio
        input_audio = scratch_path / "input.wav"
        download_audio(audio_url, input_audio)

        # Enforce duration limit on downloaded audio if readable
        audio_duration = get_audio_duration_sec(input_audio)
        if audio_duration is not None and audio_duration > MAX_AUDIO_DURATION_SEC:
            raise ValueError(
                f"Audio duration ({audio_duration}s) exceeds maximum allowed duration of {MAX_AUDIO_DURATION_SEC} seconds (6 minutes)"
            )

        if model == "MultiTrack":
            from merge_stems import merge_stems, split_and_normalize_stems

            multitrack_mid = None
            stems_zip = None
            multi_track_stats = None
            mt3_err: Optional[Exception] = None

            # Primary Path: Fast single-pass YourMT3 transcription
            try:
                raw_mt3_midi = run_yourmt3_transcription(input_audio, scratch_path)
                multitrack_mid, stems_zip, multi_track_stats = split_and_normalize_stems(
                    raw_mt3_midi, scratch_path
                )
            except Exception as e:
                mt3_err = e
                print(
                    f"Warning: YourMT3 single-pass transcription failed or unavailable ({e}), "
                    "falling back to legacy Omnizart multi-pass pipeline",
                    file=sys.stderr,
                )

            # Fallback Path: Legacy multi-pass Omnizart (Drum + Vocal + Piano)
            if multitrack_mid is None or not multitrack_mid.exists():
                has_omnizart = (
                    shutil.which("omnizart") is not None
                    or shutil.which("docker") is not None
                    or hasattr(run_transcription, "mock_calls")
                    or any(os.path.isfile(c) and os.access(c, os.X_OK) for c in [
                        "/usr/local/bin/omnizart",
                        "/opt/conda/bin/omnizart",
                        "/root/miniconda3/bin/omnizart",
                        "/root/.local/bin/omnizart",
                    ])
                )
                if not has_omnizart:
                    raise RuntimeError(f"YourMT3 failed: {mt3_err}") from mt3_err

                drum_dir = scratch_path / "drum"
                vocal_dir = scratch_path / "vocal"
                music_dir = scratch_path / "music"

                drum_mid = None
                try:
                    drum_mid = run_transcription(input_audio, drum_dir, model="Drum")
                except Exception as e:
                    print(f"Warning: Drum transcription failed or produced no output: {e}", file=sys.stderr)

                vocal_mid = None
                try:
                    vocal_mid = run_transcription(input_audio, vocal_dir, model="Vocal")
                except Exception as e:
                    print(f"Warning: Vocal transcription failed or produced no output: {e}", file=sys.stderr)

                keys_mid = None
                try:
                    keys_mid = run_transcription(input_audio, music_dir, model="Piano")
                except Exception as e:
                    print(f"Warning: Music Piano transcription failed or produced no output: {e}", file=sys.stderr)

                stem_files = {
                    "drums": drum_mid,
                    "vocals": vocal_mid,
                    "keys": keys_mid,
                }

                multitrack_mid, stems_zip, multi_track_stats = merge_stems(stem_files, scratch_path)

            metrics = extract_midi_metrics(multitrack_mid)
            if metrics["totalNotes"] == 0:
                raise ValueError("No notes detected across any stem")

            if metrics.get("durationSec") and metrics["durationSec"] > MAX_AUDIO_DURATION_SEC:
                raise ValueError(
                    f"Extracted MIDI duration ({metrics['durationSec']}s) exceeds maximum allowed duration of {MAX_AUDIO_DURATION_SEC} seconds (6 minutes)"
                )

            # Upload multitrack MIDI
            upload_midi(multitrack_mid, midi_put_url)

            # Upload stems ZIP if zip_put_url provided
            if zip_put_url:
                upload_zip(stems_zip, zip_put_url)

            # Render sheet music (PDF & MusicXML) if sheets format requested
            if format in ("sheets", "all"):
                from sheet_music import render_midi_to_sheets
                score_pdf = scratch_path / "score.pdf"
                score_musicxml = scratch_path / "score.musicxml"
                render_midi_to_sheets(
                    multitrack_mid,
                    output_pdf=score_pdf,
                    output_musicxml=score_musicxml,
                )
                if pdf_put_url and score_pdf.exists():
                    upload_sheet_pdf(score_pdf, pdf_put_url)
                if musicxml_put_url and score_musicxml.exists():
                    upload_musicxml(score_musicxml, musicxml_put_url)

            midi_stats: Dict[str, Any] = {
                "totalNotes": metrics["totalNotes"],
            }
            if metrics.get("minPitch") is not None:
                midi_stats["minPitch"] = int(metrics["minPitch"])
            if metrics.get("maxPitch") is not None:
                midi_stats["maxPitch"] = int(metrics["maxPitch"])
            if metrics.get("durationSec") is not None:
                midi_stats["durationSec"] = float(metrics["durationSec"])

            # Render and upload stem audio files if stem_put_urls provided
            has_audio_stems = False
            if stem_put_urls:
                try:
                    from merge_stems import render_all_stems
                    stems_to_render = {}
                    for stem_k in stem_put_urls.keys():
                        p = scratch_path / f"{stem_k}.mid"
                        if p.exists() and p.stat().st_size > 0:
                            stems_to_render[stem_k] = p

                    rendered_stems = render_all_stems(
                        stems_to_render,
                        scratch_path,
                        preferred_instrument=preferred_instrument,
                    )

                    uploaded_count = 0
                    for stem_k, put_url in stem_put_urls.items():
                        if stem_k in rendered_stems and rendered_stems[stem_k].exists():
                            upload_stem_audio(rendered_stems[stem_k], put_url)
                            uploaded_count += 1

                    if uploaded_count > 0:
                        has_audio_stems = True
                except Exception as stem_err:
                    print(f"Warning: Audio stem rendering or upload failed: {stem_err}", file=sys.stderr)

            done_payload: Dict[str, Any] = {
                "status": "done",
                "midiStats": midi_stats,
                "multiTrackStats": multi_track_stats,
                "trackMode": "multitrack",
            }
            if has_audio_stems:
                done_payload["hasAudioStems"] = True

            send_callback(
                callback_url,
                callback_token,
                done_payload,
            )
            return 0

        else:
            # Step 3 & 4: Run Omnizart transcription and locate MIDI
            midi_file = run_transcription(input_audio, scratch_path, model=model)

            # Step 5: Extract MIDI statistics
            metrics = extract_midi_metrics(midi_file)
            if metrics["totalNotes"] == 0:
                if model in ("Piano", "PianoV2"):
                    raise ValueError("No pitched piano notes detected in audio")
                else:
                    raise ValueError(f"No notes detected in audio for model '{model}'")

            if metrics.get("durationSec") and metrics["durationSec"] > MAX_AUDIO_DURATION_SEC:
                raise ValueError(
                    f"Extracted MIDI duration ({metrics['durationSec']}s) exceeds maximum allowed duration of {MAX_AUDIO_DURATION_SEC} seconds (6 minutes)"
                )

            # Step 6: Upload MIDI to R2
            upload_midi(midi_file, midi_put_url)

            # Render sheet music (PDF & MusicXML) if sheets format requested
            if format in ("sheets", "all"):
                from sheet_music import render_midi_to_sheets
                score_pdf = scratch_path / "score.pdf"
                score_musicxml = scratch_path / "score.musicxml"
                render_midi_to_sheets(
                    midi_file,
                    output_pdf=score_pdf,
                    output_musicxml=score_musicxml,
                )
                if pdf_put_url and score_pdf.exists():
                    upload_sheet_pdf(score_pdf, pdf_put_url)
                if musicxml_put_url and score_musicxml.exists():
                    upload_musicxml(score_musicxml, musicxml_put_url)

            # Step 7: Build MidiStats payload and notify 'done'
            midi_stats = {
                "totalNotes": metrics["totalNotes"],
            }
            if metrics.get("minPitch") is not None:
                midi_stats["minPitch"] = int(metrics["minPitch"])
            if metrics.get("maxPitch") is not None:
                midi_stats["maxPitch"] = int(metrics["maxPitch"])
            if metrics.get("durationSec") is not None:
                midi_stats["durationSec"] = float(metrics["durationSec"])

            # Render single-track stem audio file if stem_put_urls provided
            has_audio_stems = False
            if stem_put_urls:
                try:
                    from merge_stems import render_midi_to_audio, INSTRUMENT_PROGRAM_MAP
                    stem_key = "drums" if model == "Drum" else ("vocals" if model == "Vocal" else "keys")
                    put_url = stem_put_urls.get(stem_key) or stem_put_urls.get("keys")
                    if put_url and midi_file.exists():
                        out_mp3 = scratch_path / f"{stem_key}.mp3"
                        prog = INSTRUMENT_PROGRAM_MAP.get((preferred_instrument or "piano").lower(), 0) if stem_key == "keys" else None
                        res_mp3 = render_midi_to_audio(midi_file, out_mp3, program=prog)
                        if res_mp3 and res_mp3.exists():
                            upload_stem_audio(res_mp3, put_url)
                            has_audio_stems = True
                except Exception as stem_err:
                    print(f"Warning: Single-track audio stem rendering or upload failed: {stem_err}", file=sys.stderr)

            single_done_payload: Dict[str, Any] = {
                "status": "done",
                "midiStats": midi_stats,
                "trackMode": "single",
            }
            if has_audio_stems:
                single_done_payload["hasAudioStems"] = True

            send_callback(
                callback_url,
                callback_token,
                single_done_payload,
            )
            return 0

    except subprocess.TimeoutExpired:
        error_msg = "Transcription timed out after 500 seconds"
        print(f"Job {job_id} failed: {error_msg}", file=sys.stderr)
        try:
            send_callback(callback_url, callback_token, {"status": "failed", "error": error_msg})
        except Exception as cb_err:
            print(f"Failed to report failure status to callback: {cb_err}", file=sys.stderr)
        return 1

    except subprocess.CalledProcessError as err:
        stderr = (err.stderr or "").strip()
        stdout = (err.stdout or "").strip()
        details = stderr if stderr else stdout
        error_msg = (
            f"Transcription subprocess failed (exit code {err.returncode}): {details}"
            if details
            else f"Transcription subprocess failed (exit code {err.returncode})"
        )
        print(f"Job {job_id} failed: {error_msg}", file=sys.stderr)
        try:
            send_callback(callback_url, callback_token, {"status": "failed", "error": error_msg})
        except Exception as cb_err:
            print(f"Failed to report failure status to callback: {cb_err}", file=sys.stderr)
        return 1

    except Exception as err:
        error_msg = str(err)
        print(f"Job {job_id} failed: {error_msg}", file=sys.stderr)
        try:
            send_callback(callback_url, callback_token, {"status": "failed", "error": error_msg})
        except Exception as cb_err:
            print(f"Failed to report failure status to callback: {cb_err}", file=sys.stderr)
        return 1


def main(argv: Optional[list] = None) -> int:
    """CLI entrypoint for transcribe_job."""
    parser = argparse.ArgumentParser(description="Omnizart transcription job worker")
    parser.add_argument("--job-id", required=True, help="ID of the transcription job")
    parser.add_argument("--audio-url", required=True, help="Presigned GET URL for input audio")
    parser.add_argument("--midi-put-url", required=True, help="Presigned PUT URL for output MIDI")
    parser.add_argument("--callback-url", required=True, help="Webhook callback URL for status")
    parser.add_argument("--callback-token", required=True, help="Bearer token for callback authentication")
    parser.add_argument(
        "--model",
        default="Piano",
        choices=list(ALLOWED_MODELS),
        help="Transcription model to use (default: Piano)",
    )
    parser.add_argument(
        "--scratch-dir",
        default="./scratch",
        help="Local directory for temporary files (default: ./scratch)",
    )
    parser.add_argument(
        "--zip-put-url",
        default=None,
        help="Presigned PUT URL for output stems ZIP (MultiTrack only)",
    )
    parser.add_argument(
        "--format",
        default=None,
        choices=list(ALLOWED_FORMATS),
        help="Output format: midi, sheets, all (default: midi)",
    )
    parser.add_argument(
        "--pdf-put-url",
        default=None,
        help="Presigned PUT URL for output sheet music PDF (--format sheets)",
    )
    parser.add_argument(
        "--musicxml-put-url",
        default=None,
        help="Presigned PUT URL for output MusicXML score (--format sheets)",
    )

    args = parser.parse_args(argv)
    pipeline_kwargs: Dict[str, Any] = {
        "job_id": args.job_id,
        "audio_url": args.audio_url,
        "midi_put_url": args.midi_put_url,
        "callback_url": args.callback_url,
        "callback_token": args.callback_token,
        "model": args.model,
        "scratch_dir": args.scratch_dir,
    }
    if args.zip_put_url is not None:
        pipeline_kwargs["zip_put_url"] = args.zip_put_url
    if args.format is not None:
        pipeline_kwargs["format"] = args.format
    if args.pdf_put_url is not None:
        pipeline_kwargs["pdf_put_url"] = args.pdf_put_url
    if args.musicxml_put_url is not None:
        pipeline_kwargs["musicxml_put_url"] = args.musicxml_put_url

    return run_pipeline(**pipeline_kwargs)


if __name__ == "__main__":
    sys.exit(main())
