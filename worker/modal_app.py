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

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent))

from transcribe_job import run_pipeline, send_callback, ALLOWED_MODELS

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
    callback_url = payload["callback_url"]
    callback_token = payload["callback_token"]
    model = payload.get("model", "Piano")

    scratch_dir = f"/tmp/scratch/{job_id}"

    try:
        run_pipeline(
            job_id=job_id,
            audio_url=audio_url,
            midi_put_url=midi_put_url,
            callback_url=callback_url,
            callback_token=callback_token,
            model=model,
            scratch_dir=scratch_dir,
            zip_put_url=zip_put_url,
        )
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


# Modal Application and Webhook definitions (active when modal is imported)
if modal is not None:
    from fastapi import Header, HTTPException, status

    app = modal.App("omnizart-studio")

    # Omnizart Docker Image on Modal with worker scripts and dependencies
    # Uses pre-installed container Python to preserve Omnizart system CLI environment
    image = (
        modal.Image.from_registry("mctlab/omnizart:latest")
        .pip_install("pretty_midi", "mido", "requests")
        .add_local_file(Path(__file__).parent / "transcribe_job.py", "/app/transcribe_job.py")
        .add_local_file(Path(__file__).parent / "merge_stems.py", "/app/merge_stems.py")
    )

    @app.function(
        image=image,
        gpu="T4",
        timeout=600,
        scaledown_window=60,  # 60s warm window balances instant responses with cost efficiency
    )
    def run_gpu_job(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Asynchronous GPU execution task."""
        return process_transcription_request(payload)

    @app.function()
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
