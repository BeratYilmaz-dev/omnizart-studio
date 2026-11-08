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
import xml.etree.ElementTree as ET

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
        if resolved_output.suffix.lower() == ".musicxml" and resolved_output.exists():
            format_musicxml_layout(resolved_output, measures_per_row=4)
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


def format_musicxml_layout(
    musicxml_path: Path,
    output_path: Optional[Path] = None,
    measures_per_row: int = 4,
) -> Path:
    """Post-process MusicXML score to ensure clean engraving and consistent layout.

    1. Injects explicit system breaks (<print new-system="yes"/>) every N measures (default 4).
    2. Converts secondary voice rests (<voice>2-9</voice>) into invisible <forward> tags so they
       do not collide with noteheads or stems on the staff while preserving measure timing.
    3. Strips explicit <stem> tags so MuseScore / OSMD auto-beams chords cleanly without crossed stems.
    """
    resolved_in = Path(musicxml_path).resolve()
    resolved_out = Path(output_path).resolve() if output_path else resolved_in

    try:
        tree = ET.parse(str(resolved_in))
        root = tree.getroot()
    except Exception as err:
        logger.warning(f"Could not parse MusicXML for layout formatting: {err}")
        if resolved_in != resolved_out:
            shutil.copy2(resolved_in, resolved_out)
        return resolved_out

    # In MusicXML, parts contain measures
    for part in root.findall("part"):
        measures = part.findall("measure")
        for idx, m in enumerate(measures, start=1):
            should_break = ((idx - 1) % measures_per_row) == 0
            existing_print = m.find("print")

            if should_break:
                if existing_print is not None:
                    existing_print.set("new-system", "yes")
                else:
                    new_print = ET.Element("print", {"new-system": "yes"})
                    m.insert(0, new_print)
            else:
                if existing_print is not None and existing_print.get("new-system") == "yes":
                    existing_print.attrib.pop("new-system", None)
                    if not existing_print.attrib and len(existing_print) == 0:
                        m.remove(existing_print)

            # Clean secondary voice rests and conflicting stem orientations
            elements_to_replace = []
            for child in list(m):
                if child.tag == "note":
                    is_rest = child.find("rest") is not None
                    voice_elem = child.find("voice")
                    voice_num = (
                        int(voice_elem.text)
                        if (voice_elem is not None and voice_elem.text and voice_elem.text.isdigit())
                        else 1
                    )

                    if is_rest and voice_num > 1:
                        dur_elem = child.find("duration")
                        if dur_elem is not None and dur_elem.text:
                            forward_elem = ET.Element("forward")
                            dur_copy = ET.SubElement(forward_elem, "duration")
                            dur_copy.text = dur_elem.text
                            elements_to_replace.append((child, forward_elem))
                        else:
                            elements_to_replace.append((child, None))
                        continue

                    stem_elem = child.find("stem")
                    if stem_elem is not None:
                        child.remove(stem_elem)

            for old_elem, new_elem in elements_to_replace:
                elem_idx = list(m).index(old_elem)
                m.remove(old_elem)
                if new_elem is not None:
                    m.insert(elem_idx, new_elem)

    tree.write(str(resolved_out), encoding="utf-8", xml_declaration=True)
    return resolved_out


def clean_midi_for_sheet_music(
    midi_path: Path,
    output_path: Optional[Path] = None,
    quantize_fraction: int = 16,
    chord_cluster_sec: float = 0.05,
    min_duration_sec: float = 0.08,
) -> Path:
    """Preprocess and quantize MIDI notes to eliminate collisions, micro-ties, and superimposed symbols.

    1. Prunes microscopic noise transients (<80ms).
    2. Clusters near-simultaneous onsets (<50ms) into unified chords sharing a single stem and duration.
    3. Merges duplicate pitches in the same chord onset.
    4. Trims consecutive same-pitch overlapping notes to prevent notehead collisions.
    5. Quantizes notes to musical 16th-note grid based on tempo.
    6. Excludes unpitched drum notes from pitched notation staves.
    """
    resolved_in = Path(midi_path).resolve()
    resolved_out = Path(output_path).resolve() if output_path else resolved_in

    try:
        import pretty_midi
    except ImportError:
        return resolved_out

    try:
        pm = pretty_midi.PrettyMIDI(str(resolved_in))
    except Exception as err:
        logger.debug(f"Could not parse MIDI for cleaning: {err}")
        return resolved_out

    # Estimate tempo (BPM)
    tempi = pm.get_tempo_changes()
    bpm = 120.0
    if len(tempi[1]) > 0 and tempi[1][0] > 0:
        bpm = float(tempi[1][0])

    # Grid step in seconds (16th note default at 120 BPM = 0.125s)
    grid_sec = (60.0 / bpm) / (quantize_fraction / 4.0)

    cleaned_pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)

    # Gather pitched notes from every non-drum track (drums never belong on pitched staves)
    pitched = []
    program = 0
    for inst in pm.instruments:
        if inst.is_drum or not inst.notes:
            continue
        program = inst.program
        pitched.extend(
            n for n in inst.notes if (n.end - n.start) >= min_duration_sec and n.velocity > 12
        )

    max_dur = 2.0 * (60.0 / bpm)  # sustain cap: 2 beats, longer gaps become rests

    def chordify(notes):
        """Collapse notes into ONE voice of block chords: each onset group sounds until the
        next onset (legato, capped). No overlaps -> no extra voices, crossed stems or tie tangles."""
        if not notes:
            return []
        snapped = {}
        for n in notes:
            onset = round(n.start / grid_sec) * grid_sec
            bucket = snapped.setdefault(onset, {})
            bucket[n.pitch] = max(n.velocity, bucket.get(n.pitch, 0))
        merged = []
        for o in sorted(snapped):
            if merged and (o - merged[-1][0]) <= chord_cluster_sec:
                merged[-1][1].update(snapped[o])
            else:
                merged.append((o, dict(snapped[o])))
        out = []
        for idx, (o, pitches) in enumerate(merged):
            nxt = merged[idx + 1][0] if idx + 1 < len(merged) else o + max_dur
            dur = min(nxt - o, max_dur)
            dur = max(grid_sec, round(dur / grid_sec) * grid_sec)
            for pitch in sorted(pitches)[-4:]:  # keep at most 4 notes per hand chord
                out.append(
                    pretty_midi.Note(
                        velocity=max(20, min(120, pitches[pitch])),
                        pitch=pitch,
                        start=o,
                        end=o + dur,
                    )
                )
        return out

    # Split around middle C so each hand is a single clean staff
    for hand_name, hand_notes in (
        ("Right Hand", [n for n in pitched if n.pitch >= 60]),
        ("Left Hand", [n for n in pitched if n.pitch < 60]),
    ):
        chords = chordify(hand_notes)
        if chords:
            hand_inst = pretty_midi.Instrument(program=program, is_drum=False, name=hand_name)
            hand_inst.notes = chords
            cleaned_pm.instruments.append(hand_inst)

    if not cleaned_pm.instruments:
        shutil.copy2(resolved_in, resolved_out)
        return resolved_out

    cleaned_pm.write(str(resolved_out))
    return resolved_out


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

    # Clean and quantize MIDI notes to prevent note/rest collisions and micro-ties
    clean_midi_for_sheet_music(resolved_midi)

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
