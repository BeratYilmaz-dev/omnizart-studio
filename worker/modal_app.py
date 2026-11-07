"""
Modal.com Serverless GPU Worker Application for Omnizart Studio.
Runs polyphonic music, drum, and vocal transcription on Nvidia T4 GPU instances
with sub-2-second warm boot, authenticated web endpoints, asynchronous task spawning,
and automatic scale-down to zero.
"""

import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any, Dict, Optional

# Ensure worker package and container directories are in sys.path
for _p in [str(Path(__file__).resolve().parent), "/app", "/root"]:
    if _p not in sys.path:
        sys.path.insert(0, _p)

try:
    from transcribe_job import (
        run_pipeline,
        send_callback,
        download_audio,
        run_transcription,
        extract_midi_metrics,
        upload_midi,
        upload_zip,
        upload_sheet_pdf,
        upload_musicxml,
        ALLOWED_MODELS,
        ALLOWED_FORMATS,
    )
except ImportError:
    try:
        from worker.transcribe_job import (
            run_pipeline,
            send_callback,
            download_audio,
            run_transcription,
            extract_midi_metrics,
            upload_midi,
            upload_zip,
            upload_sheet_pdf,
            upload_musicxml,
            ALLOWED_MODELS,
            ALLOWED_FORMATS,
        )
    except ImportError:
        # Web endpoint container runs on debian-slim and does not need the full transcription worker
        run_pipeline = None  # type: ignore
        send_callback = None  # type: ignore
        download_audio = None  # type: ignore
        run_transcription = None  # type: ignore
        extract_midi_metrics = None  # type: ignore
        upload_midi = None  # type: ignore
        upload_zip = None  # type: ignore
        upload_sheet_pdf = None  # type: ignore
        upload_musicxml = None  # type: ignore
        ALLOWED_MODELS = ("Piano", "PianoV2", "Drum", "Vocal", "MultiTrack")
        ALLOWED_FORMATS = ("midi", "sheets", "all")

try:
    import modal
except ImportError:
    modal = None


def validate_webhook_auth(payload: Dict[str, Any], authorization: Optional[str]) -> bool:
    """Validate bearer token from Authorization header against callback_token in payload."""
    expected_token = payload.get("callback_token")
    if not expected_token or not authorization:
        return False
    return authorization.strip() == f"Bearer {expected_token.strip()}"


def process_transcription_request(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Process transcription payload, execute pipeline, clean up scratch disk, and report callbacks.
    Callable from both Modal GPU tasks and local test harnesses.
    """
    global run_pipeline, send_callback
    if run_pipeline is None or send_callback is None:
        from transcribe_job import run_pipeline as _rp, send_callback as _sc  # type: ignore
        run_pipeline = _rp
        send_callback = _sc
    required_fields = ["job_id", "audio_url", "midi_put_url", "callback_url", "callback_token"]
    for field in required_fields:
        if not payload.get(field):
            return {
                "success": False,
                "error": f"Missing required parameter '{field}'",
            }

    job_id = str(payload["job_id"])
    if not re.match(r'^[a-zA-Z0-9_-]+$', job_id):
        return {
            "success": False,
            "error": "Invalid job_id format (must be alphanumeric, underscore, or hyphen)",
        }

    audio_url = payload["audio_url"]
    midi_put_url = payload["midi_put_url"]
    zip_put_url = payload.get("zip_put_url")
    stem_put_urls = payload.get("stemPutUrls") or payload.get("stem_put_urls")
    preferred_instrument = payload.get("preferredInstrument") or payload.get("preferred_instrument", "piano")
    callback_url = payload["callback_url"]
    callback_token = payload["callback_token"]
    model = payload.get("model", "Piano")
    output_format = payload.get("format")
    pdf_put_url = payload.get("pdf_put_url") or payload.get("pdfPutUrl")
    musicxml_put_url = payload.get("musicxml_put_url") or payload.get("musicxmlPutUrl")

    scratch_dir = f"/tmp/scratch/{job_id}"

    try:
        pipeline_kwargs: Dict[str, Any] = {
            "job_id": job_id,
            "audio_url": audio_url,
            "midi_put_url": midi_put_url,
            "callback_url": callback_url,
            "callback_token": callback_token,
            "model": model,
            "scratch_dir": scratch_dir,
            "zip_put_url": zip_put_url,
            "stem_put_urls": stem_put_urls,
            "preferred_instrument": preferred_instrument,
        }
        if output_format is not None:
            pipeline_kwargs["format"] = output_format
        if pdf_put_url is not None:
            pipeline_kwargs["pdf_put_url"] = pdf_put_url
        if musicxml_put_url is not None:
            pipeline_kwargs["musicxml_put_url"] = musicxml_put_url

        run_pipeline(**pipeline_kwargs)
        return {
            "success": True,
            "job_id": job_id,
            "model": model,
        }
    except Exception as exc:
        err_msg = f"Modal GPU transcription error: {exc}"
        print(f"Error in job {job_id}: {err_msg}", file=sys.stderr)
        try:
            send_callback(
                callback_url,
                callback_token,
                {"status": "failed", "error": err_msg},
            )
        except Exception as cb_err:
            print(f"Failed to deliver failure callback: {cb_err}", file=sys.stderr)

        return {
            "success": False,
            "job_id": job_id,
            "error": str(exc),
        }
    finally:
        # Prevent disk accumulation across warm container instances
        shutil.rmtree(scratch_dir, ignore_errors=True)


def process_multitrack_parallel(payload: Dict[str, Any], stem_runner=None) -> Dict[str, Any]:
    """
    Execute 3 stems (Drum, Vocal, Piano) in parallel across dedicated GPU instances,
    merge them into a single Type 1 multi-track MIDI, and upload the stem archive.
    """
    global send_callback, download_audio, extract_midi_metrics, upload_midi, upload_zip
    if send_callback is None:
        from transcribe_job import (
            send_callback as _sc,
            download_audio as _da,
            extract_midi_metrics as _em,
            upload_midi as _um,
            upload_zip as _uz,
        )
        send_callback = _sc
        download_audio = _da
        extract_midi_metrics = _em
        upload_midi = _um
        upload_zip = _uz

    job_id = str(payload["job_id"])
    audio_url = payload["audio_url"]
    midi_put_url = payload["midi_put_url"]
    zip_put_url = payload.get("zip_put_url")
    stem_put_urls = payload.get("stemPutUrls") or payload.get("stem_put_urls")
    preferred_instrument = payload.get("preferredInstrument") or payload.get("preferred_instrument", "piano")
    callback_url = payload["callback_url"]
    callback_token = payload["callback_token"]
    output_format = payload.get("format")
    pdf_put_url = payload.get("pdf_put_url") or payload.get("pdfPutUrl")
    musicxml_put_url = payload.get("musicxml_put_url") or payload.get("musicxmlPutUrl")

    scratch_dir = Path(f"/tmp/scratch/{job_id}")
    scratch_dir.mkdir(parents=True, exist_ok=True)

    try:
        # Step 1: Report running status
        send_callback(callback_url, callback_token, {"status": "running"})

        # Step 2: Download input audio
        input_audio = scratch_dir / "input.wav"
        download_audio(audio_url, input_audio)
        audio_bytes = input_audio.read_bytes()

        # Step 3: Launch stems in parallel
        stem_specs = [
            ("drums", "Drum"),
            ("vocals", "Vocal"),
            ("keys", "Piano"),
        ]

        if stem_runner is not None and hasattr(stem_runner, "spawn"):
            import time
            try:
                from modal.exception import TimeoutError as ModalTimeoutError
            except ImportError:
                ModalTimeoutError = TimeoutError

            try:
                send_callback(callback_url, callback_token, {
                    "status": "running",
                    "stageMessage": "Extracting drums, vocals, and keys concurrently across 3 GPUs...",
                    "progressPercent": 30,
                })
            except Exception:
                pass

            handles = {
                stem_key: stem_runner.spawn(audio_bytes, input_audio.name, model_name)
                for stem_key, model_name in stem_specs
            }

            results_map = {}
            completed_count = 0
            pending = dict(handles)
            multitrack_start = time.time()
            max_stem_duration = 720  # Matches transcribe_stem_gpu timeout

            while pending:
                now = time.time()
                for stem_key, call in list(pending.items()):
                    if now - multitrack_start > max_stem_duration:
                        print(f"Stem {stem_key} exceeded safety ceiling of {max_stem_duration}s", file=sys.stderr)
                        results_map[stem_key] = None
                        del pending[stem_key]
                        completed_count += 1
                        continue

                    try:
                        res = call.get(timeout=0)
                        results_map[stem_key] = res
                        del pending[stem_key]
                        completed_count += 1
                        pct = 30 + int(completed_count * 20)
                        try:
                            send_callback(callback_url, callback_token, {
                                "status": "running",
                                "stageMessage": f"{stem_key.capitalize()} stem transcribed ({completed_count}/3)",
                                "progressPercent": pct,
                            })
                        except Exception as cb_err:
                            print(f"Non-fatal milestone callback error: {cb_err}", file=sys.stderr)
                    except (TimeoutError, ModalTimeoutError) as te:
                        err_text = str(te).lower()
                        # Only treat as fatal timeout if Modal explicitly reported timeout expiration
                        if "hit its timeout" in err_text or "timed out after" in err_text:
                            print(f"Stem {stem_key} remote execution timed out: {te}", file=sys.stderr)
                            results_map[stem_key] = None
                            del pending[stem_key]
                            completed_count += 1
                        else:
                            # Transient poll timeout (task is still executing) -> continue polling
                            pass
                    except Exception as e:
                        print(f"Stem {stem_key} failed: {e}", file=sys.stderr)
                        results_map[stem_key] = None
                        del pending[stem_key]
                        completed_count += 1
                if pending:
                    time.sleep(1.0)

            results = [results_map.get(key) for key, _ in stem_specs]
        elif stem_runner is not None and hasattr(stem_runner, "starmap"):
            stem_args = [(audio_bytes, input_audio.name, model_name) for _, model_name in stem_specs]
            results = list(stem_runner.starmap(stem_args))
        elif stem_runner is not None:
            results = [stem_runner(audio_bytes, input_audio.name, model_name) for _, model_name in stem_specs]
        else:
            return process_transcription_request(payload)

        # Step 4: Write stem MIDI files
        stem_files = {}
        for (stem_key, _), mid_bytes in zip(stem_specs, results):
            if mid_bytes:
                stem_mid = scratch_dir / f"{stem_key}.mid"
                stem_mid.write_bytes(mid_bytes)
                stem_files[stem_key] = stem_mid
            else:
                stem_files[stem_key] = None

        # Step 5: Merge stems into unified MIDI and ZIP archive
        try:
            send_callback(callback_url, callback_token, {
                "status": "running",
                "stageMessage": "Assembling 3-track MIDI and stem archive...",
                "progressPercent": 94,
            })
        except Exception:
            pass

        from merge_stems import merge_stems
        multitrack_mid, stems_zip, multi_track_stats = merge_stems(stem_files, scratch_dir)

        # Step 5b: Render stem audio files if stem_put_urls provided
        has_audio_stems = False
        if stem_put_urls:
            try:
                from merge_stems import render_all_stems
                from transcribe_job import upload_stem_audio
                stems_to_render = {k: v for k, v in stem_files.items() if v and v.exists()}
                rendered_stems = render_all_stems(
                    stems_to_render,
                    scratch_dir,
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

        # Step 6: Extract metrics and upload files to R2
        metrics = extract_midi_metrics(multitrack_mid)
        upload_midi(multitrack_mid, midi_put_url)
        if zip_put_url:
            upload_zip(stems_zip, zip_put_url)

        # Step 6b: Render sheet music if sheets format requested
        if output_format in ("sheets", "all"):
            try:
                from sheet_music import render_midi_to_sheets
                from transcribe_job import upload_sheet_pdf, upload_musicxml
                score_pdf = scratch_dir / "score.pdf"
                score_musicxml = scratch_dir / "score.musicxml"
                render_midi_to_sheets(
                    multitrack_mid,
                    output_pdf=score_pdf,
                    output_musicxml=score_musicxml,
                )
                if pdf_put_url and score_pdf.exists():
                    upload_sheet_pdf(score_pdf, pdf_put_url)
                if musicxml_put_url and score_musicxml.exists():
                    upload_musicxml(score_musicxml, musicxml_put_url)
            except Exception as sheet_err:
                print(f"Warning: Sheet music generation or upload failed: {sheet_err}", file=sys.stderr)

        midi_stats: Dict[str, Any] = {"totalNotes": metrics["totalNotes"]}
        if metrics.get("minPitch") is not None:
            midi_stats["minPitch"] = int(metrics["minPitch"])
        if metrics.get("maxPitch") is not None:
            midi_stats["maxPitch"] = int(metrics["maxPitch"])
        if metrics.get("durationSec") is not None:
            midi_stats["durationSec"] = float(metrics["durationSec"])

        callback_payload = {
            "status": "done",
            "midiStats": midi_stats,
            "multiTrackStats": multi_track_stats,
            "trackMode": "multitrack",
        }
        if has_audio_stems:
            callback_payload["hasAudioStems"] = True
        if zip_put_url:
            callback_payload["downloadZipUrl"] = zip_put_url.split("?")[0]

        send_callback(callback_url, callback_token, callback_payload)

        return {
            "success": True,
            "job_id": job_id,
            "model": "MultiTrack",
        }
    except Exception as exc:
        err_msg = f"Modal GPU MultiTrack parallel transcription error: {exc}"
        print(f"Error in job {job_id}: {err_msg}", file=sys.stderr)
        try:
            send_callback(
                callback_url,
                callback_token,
                {"status": "failed", "error": err_msg},
            )
        except Exception as cb_err:
            print(f"Failed to deliver failure callback: {cb_err}", file=sys.stderr)
        return {
            "success": False,
            "job_id": job_id,
            "error": str(exc),
        }
    finally:
        shutil.rmtree(scratch_dir, ignore_errors=True)


# Modal Application and Webhook definitions (active when modal is imported)
if modal is not None:
    from fastapi import Header, HTTPException, status

    app = modal.App("omnizart-studio")

    # Lightweight web image for the HTTP webhook endpoint
    web_image = modal.Image.debian_slim().pip_install("fastapi[standard]")

    def _preload_yourmt3():
        """Pre-download and cache YourMT3 model weights in the container image layer."""
        from mt3_infer import load_model
        load_model("yourmt3", device="cpu")

    # High-speed YourMT3 GPU Image with PyTorch, CUDA 12, and pre-baked weights
    yourmt3_image = (
        modal.Image.debian_slim(python_version="3.11")
        .apt_install("git", "git-lfs", "ffmpeg", "fluidsynth", "fluid-soundfont-gm", "musescore3")
        .pip_install(
            "torch>=2.1.0",
            "torchaudio",
            "transformers==4.43.4",
            "accelerate",
            "mt3-infer",
            "pretty_midi",
            "mido",
            "requests",
            "fastapi[standard]",
        )
        .run_function(_preload_yourmt3)
        .env({"PYTHONPATH": "/app:/root:$PYTHONPATH"})
        .add_local_file(Path(__file__).parent / "transcribe_job.py", "/app/transcribe_job.py")
        .add_local_file(Path(__file__).parent / "merge_stems.py", "/app/merge_stems.py")
        .add_local_file(Path(__file__).parent / "sheet_music.py", "/app/sheet_music.py")
        .add_local_file(Path(__file__).parent / "transcribe_job.py", "/root/transcribe_job.py")
        .add_local_file(Path(__file__).parent / "merge_stems.py", "/root/merge_stems.py")
        .add_local_file(Path(__file__).parent / "sheet_music.py", "/root/sheet_music.py")
    )

    # Omnizart GPU Image with legacy TensorFlow and worker scripts
    gpu_image = (
        modal.Image.from_registry("mctlab/omnizart:latest")
        .apt_install("fluidsynth", "fluid-soundfont-gm", "musescore3")
        .pip_install("fastapi[standard]", "pretty_midi", "mido", "requests")
        .env({"PYTHONPATH": "/app:/root:$PYTHONPATH"})
        .add_local_file(Path(__file__).parent / "transcribe_job.py", "/app/transcribe_job.py")
        .add_local_file(Path(__file__).parent / "merge_stems.py", "/app/merge_stems.py")
        .add_local_file(Path(__file__).parent / "sheet_music.py", "/app/sheet_music.py")
        .add_local_file(Path(__file__).parent / "transcribe_job.py", "/root/transcribe_job.py")
        .add_local_file(Path(__file__).parent / "merge_stems.py", "/root/merge_stems.py")
        .add_local_file(Path(__file__).parent / "sheet_music.py", "/root/sheet_music.py")
    )

    @app.cls(
        image=yourmt3_image,
        gpu=["L4", "T4"],
        timeout=300,
        scaledown_window=60,
    )
    class YourMT3GPUWorker:
        """
        High-Speed Single-Pass GPU Worker for MultiTrack Transcription.
        Uses YourMT3 (PyTorch / T5) on Nvidia T4/L4 GPU instances (~12-15s).
        """
        @modal.method()
        def transcribe_multitrack(self, payload: Dict[str, Any]) -> Dict[str, Any]:
            return process_transcription_request(payload)

    @app.cls(
        image=gpu_image,
        gpu=["L4", "T4"],
        timeout=720,
        scaledown_window=60,
    )
    class OmnizartGPUWorker:
        """
        Persistent GPU Worker Class for Omnizart Studio.
        Preloads TensorFlow & Omnizart models in-memory on container boot.
        Scales to zero after 60s idle ($0.00 idle cost).
        """
        @modal.enter()
        def setup(self):
            """Preload TensorFlow and Omnizart model applications into GPU memory."""
            try:
                from omnizart.music.app import MusicTranscription
                from omnizart.drum.app import DrumTranscription
                from omnizart.vocal.app import VocalTranscription

                self.music_app = MusicTranscription()
                self.drum_app = DrumTranscription()
                self.vocal_app = VocalTranscription()
                self.loaded = True
            except Exception as e:
                print(f"Warning: Failed to preload Omnizart in memory: {e}", file=sys.stderr)
                self.loaded = False

        @modal.method()
        def transcribe_stem(self, audio_bytes: bytes, audio_filename: str, stem_model: str) -> Optional[bytes]:
            """Transcribe individual stem in-memory with automatic CLI subprocess fallback."""
            stem_scratch = Path(f"/tmp/stem_{stem_model}_{os.getpid()}")
            stem_scratch.mkdir(parents=True, exist_ok=True)
            try:
                audio_path = stem_scratch / audio_filename
                audio_path.write_bytes(audio_bytes)

                mid_path = None
                if getattr(self, "loaded", False):
                    try:
                        if stem_model in ("Piano", "PianoV2"):
                            mid_path = self.music_app.transcribe(str(audio_path), model_path=stem_model, output=str(stem_scratch))
                        elif stem_model == "Drum":
                            mid_path = self.drum_app.transcribe(str(audio_path), output=str(stem_scratch))
                        elif stem_model == "Vocal":
                            mid_path = self.vocal_app.transcribe(str(audio_path), output=str(stem_scratch))
                    except Exception as in_mem_err:
                        print(f"In-memory stem {stem_model} failed, falling back to subprocess: {in_mem_err}", file=sys.stderr)
                        mid_path = None

                if not mid_path or not Path(mid_path).exists():
                    from transcribe_job import run_transcription
                    mid_path = run_transcription(audio_path, stem_scratch, model=stem_model)

                if mid_path and Path(mid_path).exists():
                    return Path(mid_path).read_bytes()
                return None
            except Exception as e:
                print(f"Stem {stem_model} transcription error: {e}", file=sys.stderr)
                return None
            finally:
                shutil.rmtree(stem_scratch, ignore_errors=True)

        @modal.method()
        def transcribe_single(self, payload: Dict[str, Any]) -> Dict[str, Any]:
            """Transcribe single-instrument job (Piano, PianoV2, Drum, Vocal) on a dedicated GPU instance."""
            return process_transcription_request(payload)

    @app.function(
        image=gpu_image,
        gpu=["L4", "T4"],
        timeout=720,
        scaledown_window=60,
    )
    def transcribe_stem_gpu(audio_bytes: bytes, audio_filename: str, stem_model: str) -> Optional[bytes]:
        """Backward-compatible function wrapper for transcribe_stem."""
        worker = OmnizartGPUWorker()
        return worker.transcribe_stem(audio_bytes, audio_filename, stem_model)

    @app.function(
        image=gpu_image,
        gpu=["L4", "T4"],
        timeout=720,    
        scaledown_window=60,
    )
    def transcribe_single_gpu(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Backward-compatible function wrapper for transcribe_single."""
        worker = OmnizartGPUWorker()
        return worker.transcribe_single(payload)

    @app.function(
        image=gpu_image,
        timeout=900,
        scaledown_window=60,  # 60s warm window balances instant responses with cost efficiency
    )
    def run_gpu_job(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Asynchronous execution task. Dispatches MultiTrack to YourMT3 with automatic Omnizart fallback."""
        model = payload.get("model", "Piano")
        if model == "MultiTrack":
            try:
                mt3_worker = YourMT3GPUWorker()
                if hasattr(mt3_worker.transcribe_multitrack, "remote"):
                    return mt3_worker.transcribe_multitrack.remote(payload)
                return mt3_worker.transcribe_multitrack(payload)
            except Exception as exc:
                print(f"YourMT3 GPU worker failed ({exc}), falling back to Omnizart GPU worker", file=sys.stderr)
                worker = OmnizartGPUWorker()
                return process_multitrack_parallel(payload, worker.transcribe_stem)

        worker = OmnizartGPUWorker()
        if hasattr(worker.transcribe_single, "remote"):
            return worker.transcribe_single.remote(payload)
        return worker.transcribe_single(payload)

    @app.function(image=web_image)
    @modal.fastapi_endpoint(method="POST")
    def transcribe(payload: Dict[str, Any], authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
        """
        Fast HTTP Webhook entrypoint triggered by Cloudflare Worker API.
        Validates authentication, dispatches GPU task asynchronously (< 100ms),
        and returns immediate confirmation without blocking caller.
        """
        if not validate_webhook_auth(payload, authorization):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Unauthorized: invalid or missing bearer token",
            )

        job_id = payload.get("job_id")
        if not job_id or not re.match(r'^[a-zA-Z0-9_-]+$', str(job_id)):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or missing job_id format",
            )

        # Trigger async GPU task in the background without blocking the HTTP response
        run_gpu_job.spawn(payload)

        return {
            "success": True,
            "job_id": str(job_id),
            "status": "dispatched",
        }
else:
    class YourMT3GPUWorker:
        def transcribe_multitrack(self, payload: Dict[str, Any]) -> Dict[str, Any]:
            return process_transcription_request(payload)

    class OmnizartGPUWorker:
        def __init__(self):
            self.loaded = False

        def setup(self):
            pass

        def transcribe_stem(self, audio_bytes: bytes, audio_filename: str, stem_model: str) -> Optional[bytes]:
            stem_scratch = Path(f"/tmp/stem_{stem_model}_{os.getpid()}")
            stem_scratch.mkdir(parents=True, exist_ok=True)
            try:
                audio_path = stem_scratch / audio_filename
                audio_path.write_bytes(audio_bytes)
                mid_path = None
                if getattr(self, "loaded", False):
                    try:
                        if stem_model in ("Piano", "PianoV2"):
                            mid_path = self.music_app.transcribe(str(audio_path), model_path=stem_model, output=str(stem_scratch))
                        elif stem_model == "Drum":
                            mid_path = self.drum_app.transcribe(str(audio_path), output=str(stem_scratch))
                        elif stem_model == "Vocal":
                            mid_path = self.vocal_app.transcribe(str(audio_path), output=str(stem_scratch))
                    except Exception:
                        mid_path = None
                if not mid_path or not Path(mid_path).exists():
                    from transcribe_job import run_transcription
                    mid_path = run_transcription(audio_path, stem_scratch, model=stem_model)
                if mid_path and Path(mid_path).exists():
                    return Path(mid_path).read_bytes()
                return None
            finally:
                shutil.rmtree(stem_scratch, ignore_errors=True)

        def transcribe_single(self, payload: Dict[str, Any]) -> Dict[str, Any]:
            return process_transcription_request(payload)

    def run_gpu_job(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Asynchronous execution task for offline test harnesses."""
        model = payload.get("model", "Piano")
        if model == "MultiTrack":
            try:
                mt3_worker = YourMT3GPUWorker()
                if hasattr(mt3_worker.transcribe_multitrack, "remote"):
                    return mt3_worker.transcribe_multitrack.remote(payload)
                return mt3_worker.transcribe_multitrack(payload)
            except Exception as exc:
                print(f"YourMT3 GPU worker failed ({exc}), falling back to Omnizart GPU worker", file=sys.stderr)
                worker = OmnizartGPUWorker()
                return process_multitrack_parallel(payload, worker.transcribe_stem)

        worker = OmnizartGPUWorker()
        if hasattr(worker.transcribe_single, "remote"):
            return worker.transcribe_single.remote(payload)
        return worker.transcribe_single(payload)
