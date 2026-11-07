"""Omnizart Stem Merger.

Combines individual instrument stems (keys, vocals, drums) into a unified
Type 1 multi-track MIDI file, bundles them into stems.zip, and computes
per-stem MIDI metrics.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
import zipfile

import pretty_midi

from transcribe_job import extract_midi_metrics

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


def split_and_normalize_stems(
    raw_midi_path: Path,
    output_dir: Path,
) -> Tuple[Path, Path, Dict[str, Any]]:
    """Split a multi-instrument MIDI (e.g. from YourMT3) into canonical stems.

    Routes instruments into:
    - drums: is_drum==True or percussion
    - keys: GM 0-39 (Piano, Keys, Organ, Guitar, Bass) and GM 101-127
    - vocals: GM 40-100 (Strings, Ensemble, Brass, Reed, Pipe, Synth Lead, Vocal Lead)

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
            elif 40 <= src_inst.program <= 100:
                vocals_inst.notes.append(copied_note)
            else:
                # GM 0-39 (Piano, Keys, Organ, Guitar, Bass) or other accompaniment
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
