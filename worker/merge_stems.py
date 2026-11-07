"""Omnizart Stem Merger.

Combines individual instrument stems (keys, vocals, drums) into a unified
Type 1 multi-track MIDI file, bundles them into stems.zip, and computes
per-stem MIDI metrics.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any, Dict, Optional, Tuple
import zipfile

import pretty_midi

from transcribe_job import extract_midi_metrics

logger = logging.getLogger(__name__)

DEFAULT_SOUNDFONT = Path("/usr/share/sounds/sf2/FluidR3_GM.sf2")

INSTRUMENT_PROGRAM_MAP: Dict[str, int] = {
    "piano": 0,
    "guitar": 25,
    "violin": 40,
    "electric_piano": 4,
    "sax": 65,
}

STEM_CONFIG = (
    {
        "key": "keys",
        "name": "Keys & Accompaniment",
        "program": 0,
        "is_drum": False,
        "arcname": "keys.mid",
    },
    {
        "key": "vocals",
        "name": "Lead Vocals",
        "program": 54,
        "is_drum": False,
        "arcname": "vocals.mid",
    },
    {
        "key": "drums",
        "name": "Drums",
        "program": 0,
        "is_drum": True,
        "arcname": "drums.mid",
    },
)


def _empty_stem_stats() -> Dict[str, Any]:
    return {
        "totalNotes": 0,
        "total_notes": 0,
        "durationSec": 0.0,
    }


def merge_stems(
    stem_files: Dict[str, Optional[Path]],
    output_dir: Path,
) -> Tuple[Path, Path, Dict[str, Any]]:
    """Merge individual instrument stem MIDI files into a single Type 1 multi-track MIDI.

    Args:
        stem_files: Dictionary mapping stem names ('keys', 'vocals', 'drums') to file paths.
        output_dir: Target directory where multitrack.mid and stems.zip are written.

    Returns:
        Tuple of (multitrack_path, zip_path, multi_track_stats).

    Raises:
        ValueError: If no notes are detected across any of the provided stems.
    """
    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    stem_files = stem_files or {}

    stem_info: Dict[str, Dict[str, Any]] = {}
    any_notes = False

    for cfg in STEM_CONFIG:
        stem_key = cfg["key"]
        raw_path = stem_files.get(stem_key)
        stem_path = Path(raw_path).resolve() if raw_path is not None else None

        has_notes = False
        stats = _empty_stem_stats()

        if stem_path is not None and stem_path.is_file():
            try:
                metrics = extract_midi_metrics(stem_path)
                if metrics.get("totalNotes", 0) > 0:
                    has_notes = True
                    any_notes = True
                    stats = metrics
            except Exception:
                has_notes = False

        stem_info[stem_key] = {
            "path": stem_path,
            "has_notes": has_notes,
            "stats": stats,
            "cfg": cfg,
        }

    if not any_notes:
        raise ValueError("No notes detected across any stem")

    # Build combined Type 1 multi-track MIDI
    # Always append all 3 instruments in deterministic order:
    # 0: Keys & Accompaniment (Ch 1), 1: Lead Vocals (Ch 2), 2: Drums (Ch 10, is_drum=True)
    combined_pm = pretty_midi.PrettyMIDI()

    for cfg in STEM_CONFIG:
        stem_key = cfg["key"]
        info = stem_info[stem_key]

        target_inst = pretty_midi.Instrument(
            program=cfg["program"],
            is_drum=cfg["is_drum"],
            name=cfg["name"],
        )

        if info["has_notes"] and info["path"] is not None:
            stem_path = info["path"]
            stem_pm = pretty_midi.PrettyMIDI(str(stem_path))

            # Copy time / key signatures if not yet copied
            if stem_pm.time_signature_changes and not combined_pm.time_signature_changes:
                combined_pm.time_signature_changes = list(stem_pm.time_signature_changes)
            if stem_pm.key_signature_changes and not combined_pm.key_signature_changes:
                combined_pm.key_signature_changes = list(stem_pm.key_signature_changes)

            for src_inst in stem_pm.instruments:
                for n in src_inst.notes:
                    target_inst.notes.append(
                        pretty_midi.Note(
                            velocity=n.velocity,
                            pitch=n.pitch,
                            start=n.start,
                            end=n.end,
                        )
                    )
                for cc in src_inst.control_changes:
                    target_inst.control_changes.append(
                        pretty_midi.ControlChange(
                            number=cc.number,
                            value=cc.value,
                            time=cc.time,
                        )
                    )
                for pb in src_inst.pitch_bends:
                    target_inst.pitch_bends.append(
                        pretty_midi.PitchBend(
                            pitch=pb.pitch,
                            time=pb.time,
                        )
                    )

            target_inst.notes.sort(key=lambda n: (n.start, n.pitch))

        combined_pm.instruments.append(target_inst)

    multitrack_path = out_dir / "multitrack.mid"
    combined_pm.write(str(multitrack_path))

    # Package stems into stems.zip (always includes all 4 stems)
    zip_path = out_dir / "stems.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(multitrack_path, arcname="multitrack.mid")
        for cfg in STEM_CONFIG:
            stem_key = cfg["key"]
            info = stem_info[stem_key]
            if info["path"] is not None and info["path"].exists():
                zf.write(info["path"], arcname=cfg["arcname"])
            else:
                empty_stem = pretty_midi.PrettyMIDI()
                empty_stem.instruments.append(
                    pretty_midi.Instrument(
                        program=cfg["program"],
                        is_drum=cfg["is_drum"],
                        name=cfg["name"],
                    )
                )
                temp_empty_path = out_dir / f"_empty_{cfg['arcname']}"
                empty_stem.write(str(temp_empty_path))
                zf.write(temp_empty_path, arcname=cfg["arcname"])
                if temp_empty_path.exists():
                    temp_empty_path.unlink()

    multi_track_stats = {
        "drums": stem_info["drums"]["stats"],
        "vocals": stem_info["vocals"]["stats"],
        "keys": stem_info["keys"]["stats"],
    }

    return multitrack_path, zip_path, multi_track_stats


VOCAL_PROGRAMS = {52, 53, 54, 85, 91, 100, 101}
VOCAL_KEYWORDS = ("sing", "vocal", "voice", "choir")


def _is_vocal_instrument(inst: pretty_midi.Instrument) -> bool:
    """Return True only if the instrument represents singing vocals or choir."""
    if inst.is_drum:
        return False
    if inst.program in VOCAL_PROGRAMS:
        return True
    inst_name = (inst.name or "").lower()
    return any(kw in inst_name for kw in VOCAL_KEYWORDS)


def split_and_normalize_stems(
    raw_midi_path: Path,
    output_dir: Path,
) -> Tuple[Path, Path, Dict[str, Any]]:
    """Split a multi-instrument MIDI (e.g. from YourMT3) into canonical stems.

    Routes instruments into:
    - drums: is_drum==True or percussion
    - vocals: YourMT3 Singing Voice (programs 100, 101) and GM Vocal/Choir (52-54, 85, 91)
    - keys: All other pitched instruments (Piano, Keys, Organ, Guitar, Bass, Strings, Brass, Reed, Pipe, Synths)

    Writes:
    - {output_dir}/keys.mid
    - {output_dir}/vocals.mid
    - {output_dir}/drums.mid
    - {output_dir}/multitrack.mid
    - {output_dir}/stems.zip

    Returns:
        Tuple of (multitrack_path, zip_path, multi_track_stats).

    Raises:
        ValueError: If the raw MIDI file is empty or contains no notes.
    """
    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_path = Path(raw_midi_path).resolve()

    if not raw_path.exists() or raw_path.stat().st_size == 0:
        raise ValueError("Raw MIDI file is empty or does not exist")

    raw_pm = pretty_midi.PrettyMIDI(str(raw_path))

    # Target stem PrettyMIDI objects
    keys_pm = pretty_midi.PrettyMIDI()
    vocals_pm = pretty_midi.PrettyMIDI()
    drums_pm = pretty_midi.PrettyMIDI()

    # Copy tempo, time signatures, key signatures across all stems
    for target in [keys_pm, vocals_pm, drums_pm]:
        if raw_pm.time_signature_changes:
            target.time_signature_changes = list(raw_pm.time_signature_changes)
        if raw_pm.key_signature_changes:
            target.key_signature_changes = list(raw_pm.key_signature_changes)

    keys_inst = pretty_midi.Instrument(program=0, is_drum=False, name="Keys & Accompaniment")
    vocals_inst = pretty_midi.Instrument(program=54, is_drum=False, name="Lead Vocals")
    drums_inst = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")

    total_notes_found = 0

    for src_inst in raw_pm.instruments:
        is_vocal = _is_vocal_instrument(src_inst)
        for n in src_inst.notes:
            total_notes_found += 1
            copied_note = pretty_midi.Note(
                velocity=n.velocity,
                pitch=n.pitch,
                start=n.start,
                end=n.end,
            )
            # Routing logic:
            if src_inst.is_drum:
                drums_inst.notes.append(copied_note)
            elif is_vocal:
                vocals_inst.notes.append(copied_note)
            else:
                # All non-vocal pitched instruments (Piano, Keys, Guitar, Bass, Strings, Brass, Winds, Synths)
                keys_inst.notes.append(copied_note)

    if total_notes_found == 0:
        raise ValueError("No notes detected across any stem")

    keys_inst.notes.sort(key=lambda n: (n.start, n.pitch))
    vocals_inst.notes.sort(key=lambda n: (n.start, n.pitch))
    drums_inst.notes.sort(key=lambda n: (n.start, n.pitch))

    keys_pm.instruments.append(keys_inst)
    vocals_pm.instruments.append(vocals_inst)
    drums_pm.instruments.append(drums_inst)

    keys_path = out_dir / "keys.mid"
    vocals_path = out_dir / "vocals.mid"
    drums_path = out_dir / "drums.mid"

    keys_pm.write(str(keys_path))
    vocals_pm.write(str(vocals_path))
    drums_pm.write(str(drums_path))

    # Delegate to merge_stems to build canonical multitrack.mid and stems.zip
    stem_files = {
        "keys": keys_path,
        "vocals": vocals_path,
        "drums": drums_path,
    }
    return merge_stems(stem_files, out_dir)


def render_midi_to_audio(
    midi_path: Path,
    output_mp3: Path,
    soundfont: Optional[Path] = None,
    program: Optional[int] = None,
) -> Optional[Path]:
    """Render a single MIDI file to MP3 audio using FluidSynth and FFmpeg.

    Args:
        midi_path: Path to input MIDI file.
        output_mp3: Destination path for rendered MP3.
        soundfont: Path to SoundFont sf2 file (defaults to FluidR3_GM.sf2).
        program: Optional GM Program number to override on all non-percussion instruments.

    Returns:
        Path to output_mp3 if successful, or None if rendering failed or prerequisites are missing.
    """
    midi_p = Path(midi_path).resolve()
    out_mp3 = Path(output_mp3).resolve()
    sf2_p = Path(soundfont if soundfont is not None else DEFAULT_SOUNDFONT).resolve()

    if not midi_p.exists() or midi_p.stat().st_size == 0:
        logger.warning(f"MIDI file missing or empty: {midi_p}")
        return None

    if not shutil.which("fluidsynth"):
        logger.warning("fluidsynth executable not found on system PATH")
        return None

    if not sf2_p.exists():
        logger.warning(f"SoundFont file not found: {sf2_p}")
        return None

    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    wav_path = out_mp3.with_suffix(".wav")
    render_input = midi_p
    temp_midi: Optional[Path] = None

    try:
        if program is not None:
            try:
                pm = pretty_midi.PrettyMIDI(str(midi_p))
                for inst in pm.instruments:
                    if not inst.is_drum:
                        inst.program = program
                temp_midi = out_mp3.parent / f"_prog_{program}_{midi_p.name}"
                pm.write(str(temp_midi))
                render_input = temp_midi
            except Exception as e:
                logger.warning(f"Failed to adjust MIDI program to {program}: {e}")
                render_input = midi_p

        # 1. Render MIDI to 44.1kHz WAV via FluidSynth
        fluidsynth_cmd = [
            "fluidsynth",
            "-ni",
            "-F",
            str(wav_path),
            str(sf2_p),
            str(render_input),
            "-r",
            "44100",
        ]
        subprocess.run(
            fluidsynth_cmd,
            timeout=15,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        if not wav_path.exists() or wav_path.stat().st_size == 0:
            logger.warning(f"FluidSynth failed to generate WAV at {wav_path}")
            return None

        # 2. Convert WAV to 192k MP3 via FFmpeg
        ffmpeg_cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(wav_path),
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            str(out_mp3),
        ]
        subprocess.run(
            ffmpeg_cmd,
            timeout=10,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        if out_mp3.exists() and out_mp3.stat().st_size > 0:
            return out_mp3
        return None

    except subprocess.TimeoutExpired as e:
        logger.warning(f"Audio rendering timed out: {e}")
        return None
    except Exception as e:
        logger.warning(f"Audio rendering error: {e}")
        return None
    finally:
        if temp_midi and temp_midi.exists():
            try:
                temp_midi.unlink()
            except OSError:
                pass
        if wav_path.exists():
            try:
                wav_path.unlink()
            except OSError:
                pass


def render_all_stems(
    stem_files: Dict[str, Path],
    output_dir: Path,
    preferred_instrument: str = "piano",
    soundfont: Optional[Path] = None,
) -> Dict[str, Path]:
    """Render all available MIDI stems to MP3 audio files.

    Args:
        stem_files: Dict of stem name ('keys', 'drums', 'vocals') to MIDI Path.
        output_dir: Destination directory for MP3 files.
        preferred_instrument: Chosen instrument timbre for keys stem ('piano', 'guitar', 'violin', 'electric_piano', 'sax').
        soundfont: Path to SoundFont sf2 file.

    Returns:
        Dict mapping stem names to generated MP3 Paths.
    """
    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    prog = INSTRUMENT_PROGRAM_MAP.get((preferred_instrument or "piano").lower(), 0)
    rendered: Dict[str, Path] = {}

    for stem_name, midi_file in stem_files.items():
        if not midi_file or not Path(midi_file).exists():
            continue
        stem_path = Path(midi_file)
        out_mp3 = out_dir / f"{stem_name}.mp3"
        stem_prog = prog if stem_name == "keys" else None

        result = render_midi_to_audio(
            stem_path,
            out_mp3,
            soundfont=soundfont,
            program=stem_prog,
        )
        if result and result.exists():
            rendered[stem_name] = result

    return rendered

