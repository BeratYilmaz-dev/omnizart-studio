"""MuseScore Sheet Music Generator.

Converts MIDI files to PDF sheet music and MusicXML scores using MuseScore CLI
(mscore / musescore3) in headless execution environments.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import shutil
import subprocess
from typing import Dict, List, Optional

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_SEC = 120


def find_musescore_binary() -> str:
    """Locate the MuseScore binary on the system, defaulting to 'mscore'."""
    env_bin = os.environ.get("MUSESCORE_BIN")
    if env_bin:
        return env_bin

    for candidate in ("mscore", "musescore3", "musescore"):
        found = shutil.which(candidate)
        if found:
            return found

    for candidate_path in (
        "/usr/bin/mscore",
        "/usr/bin/musescore3",
        "/usr/bin/musescore",
        "/usr/local/bin/mscore",
        "/usr/local/bin/musescore3",
        "/snap/bin/mscore",
        "/snap/bin/musescore",
    ):
        if Path(candidate_path).is_file() and os.access(candidate_path, os.X_OK):
            return candidate_path

    return "mscore"


def get_headless_env() -> Dict[str, str]:
    """Return environment variables ensuring Qt runs in headless offscreen mode."""
    env = dict(os.environ)
    env.setdefault("QT_QPA_PLATFORM", "offscreen")
    return env


def build_musescore_cmd(
    mscore_bin: str,
    output_path: Path,
    midi_path: Path,
    use_xvfb: bool = False,
) -> List[str]:
    """Construct CLI command for MuseScore export.

    Args:
        mscore_bin: Path or executable name for MuseScore CLI (e.g. 'mscore' or 'musescore3').
        output_path: Target output file path (.pdf or .musicxml).
        midi_path: Source MIDI file path.
        use_xvfb: When True, wrap invocation with 'xvfb-run -a' for environments needing virtual X11.

    Returns:
        List of command-line arguments.
    """
    base_cmd = [str(mscore_bin), "-o", str(output_path), str(midi_path)]
    if use_xvfb:
        return ["xvfb-run", "-a", *base_cmd]
    return base_cmd


def render_sheet_format(
    midi_path: Path,
    output_path: Path,
    mscore_bin: Optional[str] = None,
    timeout: int = DEFAULT_TIMEOUT_SEC,
    use_xvfb: Optional[bool] = None,
) -> Path:
    """Render a single sheet music format (e.g. PDF or MusicXML) from a MIDI file using MuseScore.

    Args:
        midi_path: Path to input MIDI file.
        output_path: Destination path for the exported sheet music.
        mscore_bin: Optional explicit path/name for MuseScore binary.
        timeout: Subprocess execution timeout in seconds.
        use_xvfb: Whether to wrap command with xvfb-run. Defaults to USE_XVFB env var or False.

    Returns:
        The output Path object.

    Raises:
        FileNotFoundError: If input MIDI file does not exist.
        RuntimeError: If MuseScore exits with a non-zero exit code.
        TimeoutError: If MuseScore conversion exceeds timeout.
    """
    resolved_midi = Path(midi_path).resolve()
    if not resolved_midi.exists():
        raise FileNotFoundError(f"Input MIDI file does not exist: {resolved_midi}")

    resolved_output = Path(output_path).resolve()
    resolved_output.parent.mkdir(parents=True, exist_ok=True)

    bin_path = mscore_bin or find_musescore_binary()
    xvfb_flag = (
        use_xvfb
        if use_xvfb is not None
        else (os.environ.get("USE_XVFB", "").strip().lower() in ("1", "true", "yes"))
    )

    cmd = build_musescore_cmd(bin_path, resolved_output, resolved_midi, use_xvfb=xvfb_flag)
    env = get_headless_env()

    try:
        proc = subprocess.run(
            cmd,
            env=env,
            check=True,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.CalledProcessError as err:
        stderr = (err.stderr or "").strip()
        stdout = (err.stdout or "").strip()
        details = stderr if stderr else (stdout if stdout else f"exit code {err.returncode}")
        raise RuntimeError(
            f"MuseScore conversion of '{resolved_midi.name}' to '{resolved_output.name}' failed "
            f"(exit code {err.returncode}): {details}"
        ) from err
    except subprocess.TimeoutExpired as err:
        raise TimeoutError(
            f"MuseScore conversion of '{resolved_midi.name}' to '{resolved_output.name}' timed out "
            f"after {timeout} seconds"
        ) from err

    return resolved_output


def render_midi_to_sheets(
    midi_path: Path,
    output_pdf: Optional[Path] = None,
    output_musicxml: Optional[Path] = None,
    mscore_bin: Optional[str] = None,
    timeout: int = DEFAULT_TIMEOUT_SEC,
    use_xvfb: Optional[bool] = None,
) -> Dict[str, Path]:
    """Convert a MIDI file to sheet music PDF and/or MusicXML using MuseScore.

    If neither output_pdf nor output_musicxml is provided, both formats will be generated
    in the same directory as midi_path named score.pdf and score.musicxml.

    Args:
        midi_path: Path to input MIDI file.
        output_pdf: Destination path for PDF sheet music.
        output_musicxml: Destination path for MusicXML score.
        mscore_bin: Optional MuseScore executable name or path.
        timeout: Subprocess timeout in seconds.
        use_xvfb: Optional flag to force xvfb-run wrapping.

    Returns:
        Dictionary mapping format names ('pdf', 'musicxml') to generated Path objects.

    Raises:
        FileNotFoundError: If input MIDI file does not exist.
        RuntimeError: If MuseScore command fails with non-zero exit code.
        TimeoutError: If MuseScore command times out.
    """
    resolved_midi = Path(midi_path).resolve()
    if not resolved_midi.exists():
        raise FileNotFoundError(f"Input MIDI file does not exist: {resolved_midi}")

    # If neither format is explicitly requested, generate both by default
    render_both = output_pdf is None and output_musicxml is None
    target_pdf = output_pdf
    target_xml = output_musicxml

    if render_both:
        target_pdf = resolved_midi.parent / "score.pdf"
        target_xml = resolved_midi.parent / "score.musicxml"

    results: Dict[str, Path] = {}

    if target_pdf is not None:
        pdf_path = render_sheet_format(
            resolved_midi,
            Path(target_pdf),
            mscore_bin=mscore_bin,
            timeout=timeout,
            use_xvfb=use_xvfb,
        )
        results["pdf"] = pdf_path

    if target_xml is not None:
        xml_path = render_sheet_format(
            resolved_midi,
            Path(target_xml),
            mscore_bin=mscore_bin,
            timeout=timeout,
            use_xvfb=use_xvfb,
        )
        results["musicxml"] = xml_path

    return results
