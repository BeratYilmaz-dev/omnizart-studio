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


YOURMT3_FAMILIES: Tuple[str, ...] = (
    "piano",
    "guitar",
    "bass",
    "drums",
    "strings",
    "winds",
    "brass",
    "synth_lead",
    "synth_pad",
    "chromatic_percussion",
    "other",
    "vocals",
)

VOCAL_PROGRAMS = {52, 53, 54, 85, 91, 100, 101}
VOCAL_KEYWORDS = ("sing", "vocal", "voice", "choir")


def classify_yourmt3_instrument(inst: pretty_midi.Instrument) -> str:
    """Classify a pretty_midi Instrument into one of the 12 YourMT3 families.

    Covers all 128 General MIDI programs (0-127) plus Channel 10 drums:
    1. piano: GM 0-7, 16-23 (Pianos, Organs, Accordion)
    2. guitar: GM 24-31 (Acoustic, Electric, Distorted Guitars)
    3. bass: GM 32-39 (Acoustic, Electric, Slap, Synth Basses)
    4. drums: is_drum=True, MIDI channel 10/9, or GM 112-119
    5. strings: GM 40-51 (Violin, Viola, Cello, Contrabass, Timpani, etc.)
    6. winds: GM 64-79 (Saxophones, Oboe, English Horn, Bassoon, Clarinet, Flute, Pipes)
    7. brass: GM 56-63 (Trumpet, Trombone, Tuba, French Horn, Brass Section)
    8. synth_lead: GM 80-87
    9. synth_pad: GM 88-95
    10. chromatic_percussion: GM 8-15 (Celesta, Glockenspiel, Vibraphone, Marimba, etc.)
    11. other: GM 55, 96-111, 120-127
    12. vocals: GM 52-54, 85, 91, 100, 101 or track name matching vocal keywords
    """
    if inst.is_drum or getattr(inst, "channel", None) in (9, 10) or (112 <= inst.program <= 119):
        return "drums"

    inst_name = (inst.name or "").lower()
    if inst.program in VOCAL_PROGRAMS or any(kw in inst_name for kw in VOCAL_KEYWORDS):
        return "vocals"

    prog = inst.program

    if (0 <= prog <= 7) or (16 <= prog <= 23):
        return "piano"
    if 8 <= prog <= 15:
        return "chromatic_percussion"
    if 24 <= prog <= 31:
        return "guitar"
    if 32 <= prog <= 39:
        return "bass"
    if 40 <= prog <= 51:
        return "strings"
    if 56 <= prog <= 63:
        return "brass"
    if 64 <= prog <= 79:
        return "winds"
    if 80 <= prog <= 87:
        return "synth_lead"
    if 88 <= prog <= 95:
        return "synth_pad"
    if prog == 55 or (96 <= prog <= 111) or (120 <= prog <= 127):
        return "other"

    return "other"


def _copy_instrument(src_inst: pretty_midi.Instrument) -> pretty_midi.Instrument:
    """Create a deep copy of an instrument preserving notes and controllers."""
    inst = pretty_midi.Instrument(
        program=src_inst.program,
        is_drum=src_inst.is_drum,
        name=src_inst.name,
    )
    for n in src_inst.notes:
        inst.notes.append(
            pretty_midi.Note(
                velocity=n.velocity,
                pitch=n.pitch,
                start=n.start,
                end=n.end,
            )
        )
    for cc in src_inst.control_changes:
        inst.control_changes.append(
            pretty_midi.ControlChange(
                number=cc.number,
                value=cc.value,
                time=cc.time,
            )
        )
    for pb in src_inst.pitch_bends:
        inst.pitch_bends.append(
            pretty_midi.PitchBend(
                pitch=pb.pitch,
                time=pb.time,
            )
        )
    inst.notes.sort(key=lambda n: (n.start, n.pitch))
    return inst


def split_and_normalize_stems(
    raw_midi_path: Path,
    output_dir: Path,
) -> Tuple[Path, Path, Dict[str, Any]]:
    """Split a multi-instrument MIDI (e.g. from YourMT3) into 12-family stems.

    Partitions instruments into active 12-family stems, writes individual
    {family}.mid files for all active families, builds a unified multitrack.mid
    preserving original GM programs and track names, bundles active stems into
    stems.zip, and maintains full backward compatibility for legacy callers
    expecting 'keys', 'drums', and 'vocals'.

    Args:
        raw_midi_path: Path to raw multi-track MIDI file.
        output_dir: Directory where individual stem files and stems.zip are written.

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

    # Count total notes and partition instruments into 12 families
    family_instruments: Dict[str, list[pretty_midi.Instrument]] = {fam: [] for fam in YOURMT3_FAMILIES}
    total_notes_found = 0

    for src_inst in raw_pm.instruments:
        if src_inst.notes:
            total_notes_found += len(src_inst.notes)
            fam = classify_yourmt3_instrument(src_inst)
            family_instruments[fam].append(_copy_instrument(src_inst))

    if total_notes_found == 0:
        raise ValueError("No notes detected across any stem")

    # 1. Build combined multitrack.mid preserving original programs, names, and is_drum
    multitrack_pm = pretty_midi.PrettyMIDI()
    if raw_pm.time_signature_changes:
        multitrack_pm.time_signature_changes = list(raw_pm.time_signature_changes)
    if raw_pm.key_signature_changes:
        multitrack_pm.key_signature_changes = list(raw_pm.key_signature_changes)

    for src_inst in raw_pm.instruments:
        multitrack_pm.instruments.append(_copy_instrument(src_inst))

    multitrack_path = out_dir / "multitrack.mid"
    multitrack_pm.write(str(multitrack_path))

    # 2. Generate individual {family}.mid files for each active family with notes
    active_stems: Dict[str, Path] = {}
    multi_track_stats: Dict[str, Any] = {}

    for fam in YOURMT3_FAMILIES:
        insts = family_instruments[fam]
        fam_notes = sum(len(i.notes) for i in insts)
        if fam_notes > 0:
            fam_pm = pretty_midi.PrettyMIDI()
            if raw_pm.time_signature_changes:
                fam_pm.time_signature_changes = list(raw_pm.time_signature_changes)
            if raw_pm.key_signature_changes:
                fam_pm.key_signature_changes = list(raw_pm.key_signature_changes)

            for inst in insts:
                fam_pm.instruments.append(inst)

            fam_path = out_dir / f"{fam}.mid"
            fam_pm.write(str(fam_path))
            active_stems[fam] = fam_path
            try:
                metrics = extract_midi_metrics(fam_path)
            except Exception:
                metrics = _empty_stem_stats()
            multi_track_stats[fam] = metrics

    # 3. Backward Compatibility: Ensure 'drums', 'vocals', and 'keys' exist
    # Drums
    if "drums" in active_stems:
        drums_path = active_stems["drums"]
    else:
        drums_path = out_dir / "drums.mid"
        empty_drums = pretty_midi.PrettyMIDI()
        empty_drums.instruments.append(pretty_midi.Instrument(program=0, is_drum=True, name="Drums"))
        empty_drums.write(str(drums_path))
        multi_track_stats["drums"] = _empty_stem_stats()

    # Vocals
    if "vocals" in active_stems:
        vocals_path = active_stems["vocals"]
    else:
        vocals_path = out_dir / "vocals.mid"
        empty_vocals = pretty_midi.PrettyMIDI()
        empty_vocals.instruments.append(pretty_midi.Instrument(program=54, is_drum=False, name="Lead Vocals"))
        empty_vocals.write(str(vocals_path))
        multi_track_stats["vocals"] = _empty_stem_stats()

    # Keys (aliased to piano if present, otherwise dominant pitched track, otherwise empty)
    keys_path = out_dir / "keys.mid"
    if "piano" in active_stems:
        multi_track_stats["keys"] = dict(multi_track_stats["piano"])
        shutil.copyfile(active_stems["piano"], keys_path)
    else:
        pitched_active = [f for f in active_stems if f not in ("drums", "vocals")]
        if pitched_active:
            dominant_fam = max(pitched_active, key=lambda f: multi_track_stats[f].get("totalNotes", 0))
            multi_track_stats["keys"] = dict(multi_track_stats[dominant_fam])
            shutil.copyfile(active_stems[dominant_fam], keys_path)
        else:
            empty_keys = pretty_midi.PrettyMIDI()
            empty_keys.instruments.append(
                pretty_midi.Instrument(program=0, is_drum=False, name="Keys & Accompaniment")
            )
            empty_keys.write(str(keys_path))
            multi_track_stats["keys"] = _empty_stem_stats()

    # 4. Package active stems and backward-compat stems into stems.zip
    zip_path = out_dir / "stems.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(multitrack_path, arcname="multitrack.mid")
        for fam, p in active_stems.items():
            zf.write(p, arcname=f"{fam}.mid")
        for legacy_name in ("keys", "drums", "vocals"):
            legacy_p = out_dir / f"{legacy_name}.mid"
            if legacy_p.exists() and f"{legacy_name}.mid" not in zf.namelist():
                zf.write(legacy_p, arcname=f"{legacy_name}.mid")

    return multitrack_path, zip_path, multi_track_stats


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
    stem_files: Optional[Dict[str, Path]] = None,
    output_dir: Path = Path("."),
    preferred_instrument: str = "piano",
    soundfont: Optional[Path] = None,
    *,
    stems: Optional[Dict[str, Path]] = None,
) -> Dict[str, Path]:
    """Render all available MIDI stems to MP3 audio files.

    Supports rendering any stem key passed in stems or stem_files (e.g. 12-family stems).

    Args:
        stem_files: Dict of stem name to MIDI Path (positional or keyword).
        output_dir: Destination directory for MP3 files.
        preferred_instrument: Chosen instrument timbre for keys stem ('piano', 'guitar', 'violin', 'electric_piano', 'sax').
        soundfont: Path to SoundFont sf2 file.
        stems: Keyword alias for stem_files.

    Returns:
        Dict mapping stem names to generated MP3 Paths.
    """
    targets = stem_files if stem_files is not None else (stems or {})
    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    prog = INSTRUMENT_PROGRAM_MAP.get((preferred_instrument or "piano").lower(), 0)
    rendered: Dict[str, Path] = {}

    for stem_name, midi_file in targets.items():
        if not midi_file or not Path(midi_file).exists():
            continue
        stem_path = Path(midi_file)
        out_mp3 = out_dir / f"{stem_name}.mp3"
        stem_prog = None
        if stem_name in ("keys", "piano") and preferred_instrument.lower() != "piano":
            stem_prog = prog
        elif stem_name == "keys":
            stem_prog = prog
        elif stem_name == "strings":
            try:
                pm_check = pretty_midi.PrettyMIDI(str(stem_path))
                if not any(40 <= inst.program <= 51 for inst in pm_check.instruments if not inst.is_drum):
                    stem_prog = 48
            except Exception:
                stem_prog = 48
        elif stem_name == "bass":
            try:
                pm_check = pretty_midi.PrettyMIDI(str(stem_path))
                if not any(32 <= inst.program <= 39 for inst in pm_check.instruments if not inst.is_drum):
                    stem_prog = 33
            except Exception:
                stem_prog = 33
        elif stem_name == "brass":
            try:
                pm_check = pretty_midi.PrettyMIDI(str(stem_path))
                if not any(56 <= inst.program <= 63 for inst in pm_check.instruments if not inst.is_drum):
                    stem_prog = 61
            except Exception:
                stem_prog = 61
        elif stem_name == "winds":
            try:
                pm_check = pretty_midi.PrettyMIDI(str(stem_path))
                if not any(64 <= inst.program <= 79 for inst in pm_check.instruments if not inst.is_drum):
                    stem_prog = 73
            except Exception:
                stem_prog = 73
        elif stem_name == "guitar":
            try:
                pm_check = pretty_midi.PrettyMIDI(str(stem_path))
                if not any(24 <= inst.program <= 31 for inst in pm_check.instruments if not inst.is_drum):
                    stem_prog = 25
            except Exception:
                stem_prog = 25

        result = render_midi_to_audio(
            stem_path,
            out_mp3,
            soundfont=soundfont,
            program=stem_prog,
        )
        if result and result.exists():
            rendered[stem_name] = result

    return rendered

