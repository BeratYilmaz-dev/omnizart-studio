"""Unit tests for multi-track stem splitting and 12-family YourMT3 instrument classification."""

import sys
from pathlib import Path
from unittest.mock import patch, MagicMock
import zipfile
import pytest
import pretty_midi

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from merge_stems import (
    split_and_normalize_stems,
    classify_yourmt3_instrument,
    YOURMT3_FAMILIES,
    render_all_stems,
)


def _create_sample_multitrack_midi(path: Path) -> Path:
    pm = pretty_midi.PrettyMIDI()

    # 1. Piano (GM 0 - family: piano)
    piano = pretty_midi.Instrument(program=0, is_drum=False, name="Piano")
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=60, start=0.0, end=1.0))
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=64, start=1.0, end=2.0))
    pm.instruments.append(piano)

    # 2. Electric Bass (GM 33 - family: bass)
    bass = pretty_midi.Instrument(program=33, is_drum=False, name="Fingered Bass")
    bass.notes.append(pretty_midi.Note(velocity=90, pitch=36, start=0.0, end=1.0))
    bass.notes.append(pretty_midi.Note(velocity=90, pitch=40, start=1.0, end=2.0))
    pm.instruments.append(bass)

    # 3. Singing Voice (YourMT3 program 100 - family: vocals)
    vocal = pretty_midi.Instrument(program=100, is_drum=False, name="Singing Voice")
    vocal.notes.append(pretty_midi.Note(velocity=85, pitch=72, start=0.5, end=1.5))
    vocal.notes.append(pretty_midi.Note(velocity=85, pitch=74, start=1.5, end=2.5))
    pm.instruments.append(vocal)

    # 4. Standard Drums (is_drum=True - family: drums)
    drums = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")
    drums.notes.append(pretty_midi.Note(velocity=110, pitch=36, start=0.0, end=0.1))
    drums.notes.append(pretty_midi.Note(velocity=110, pitch=38, start=1.0, end=1.1))
    pm.instruments.append(drums)

    path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(path))
    return path


def test_classify_yourmt3_instrument_all_12_families():
    """Verify GM programs and attributes map to all 12 families accurately."""
    # 1. piano: GM 0-7, 16-23
    for p in (0, 7, 16, 23):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "piano"

    # 2. guitar: GM 24-31
    for p in (24, 27, 31):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "guitar"

    # 3. bass: GM 32-39
    for p in (32, 33, 39):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "bass"

    # 4. drums: is_drum=True, channel 9/10, or GM 112-119
    drum_inst = pretty_midi.Instrument(program=0, is_drum=True, name="Standard Kit")
    assert classify_yourmt3_instrument(drum_inst) == "drums"

    for p in (112, 115, 119):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Drum {p}")
        assert classify_yourmt3_instrument(inst) == "drums"

    ch10_inst = pretty_midi.Instrument(program=0, is_drum=False, name="Ch10 Kit")
    setattr(ch10_inst, "channel", 9)
    assert classify_yourmt3_instrument(ch10_inst) == "drums"

    # 5. strings: GM 40-51
    for p in (40, 42, 48, 51):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "strings"

    # 6. winds: GM 64-79
    for p in (64, 68, 73, 79):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "winds"

    # 7. brass: GM 56-63
    for p in (56, 58, 61, 63):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "brass"

    # 8. synth_lead: GM 80-87 (excluding 85 voice lead)
    for p in (80, 81, 84, 86, 87):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "synth_lead"

    # 9. synth_pad: GM 88-95 (excluding 91 choir pad)
    for p in (88, 89, 92, 95):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "synth_pad"

    # 10. chromatic_percussion: GM 8-15
    for p in (8, 11, 14, 15):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "chromatic_percussion"

    # 11. other: GM 55, 96-111 (excluding 100, 101), 120-127
    for p in (55, 96, 99, 102, 111, 120, 127):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "other"

    # 12. vocals: GM 52-54, 85, 91, 100, 101
    for p in (52, 53, 54, 85, 91, 100, 101):
        inst = pretty_midi.Instrument(program=p, is_drum=False, name=f"Prog {p}")
        assert classify_yourmt3_instrument(inst) == "vocals"


def test_classify_yourmt3_instrument_name_keywords_and_precedence():
    """Verify name keyword matching for vocals and drum precedence."""
    # Name matching vocals keywords
    for name in ("Lead Vocal", "backing sing", "Voice Solo", "Church Choir"):
        inst = pretty_midi.Instrument(program=0, is_drum=False, name=name)
        assert classify_yourmt3_instrument(inst) == "vocals"

    # Drum precedence over vocal keyword
    drum_vocal = pretty_midi.Instrument(program=0, is_drum=True, name="Vocal Beat Loop")
    assert classify_yourmt3_instrument(drum_vocal) == "drums"

    # Fallback to other for out-of-range program
    out_of_range = pretty_midi.Instrument(program=200, is_drum=False, name="Custom")
    assert classify_yourmt3_instrument(out_of_range) == "other"


def test_split_and_normalize_stems_routing(tmp_path: Path):
    """Verify 12-family partitioning, backward compatibility, and multitrack preservation."""
    raw_midi = _create_sample_multitrack_midi(tmp_path / "raw.mid")
    out_dir = tmp_path / "output"

    multitrack_mid, stems_zip, stats = split_and_normalize_stems(raw_midi, out_dir)

    assert multitrack_mid.exists()
    assert stems_zip.exists()

    # Individual family stem files created
    piano_mid = out_dir / "piano.mid"
    bass_mid = out_dir / "bass.mid"
    vocals_mid = out_dir / "vocals.mid"
    drums_mid = out_dir / "drums.mid"
    keys_mid = out_dir / "keys.mid"

    assert piano_mid.exists()
    assert bass_mid.exists()
    assert vocals_mid.exists()
    assert drums_mid.exists()
    assert keys_mid.exists()

    # Piano stem contains 2 notes
    piano_pm = pretty_midi.PrettyMIDI(str(piano_mid))
    assert sum(len(inst.notes) for inst in piano_pm.instruments) == 2

    # Bass stem contains 2 notes
    bass_pm = pretty_midi.PrettyMIDI(str(bass_mid))
    assert sum(len(inst.notes) for inst in bass_pm.instruments) == 2

    # Vocals stem contains 2 notes
    vocals_pm = pretty_midi.PrettyMIDI(str(vocals_mid))
    assert sum(len(inst.notes) for inst in vocals_pm.instruments) == 2

    # Drums stem contains 2 notes
    drums_pm = pretty_midi.PrettyMIDI(str(drums_mid))
    assert sum(len(inst.notes) for inst in drums_pm.instruments) == 2

    # Backward-compatible keys stem aliased to piano (2 notes)
    keys_pm = pretty_midi.PrettyMIDI(str(keys_mid))
    assert sum(len(inst.notes) for inst in keys_pm.instruments) == 2

    # Verify multitrack.mid preserves original GM programs, track names, and is_drum
    multi_pm = pretty_midi.PrettyMIDI(str(multitrack_mid))
    assert len(multi_pm.instruments) == 4
    inst_names = [inst.name for inst in multi_pm.instruments]
    assert "Piano" in inst_names
    assert "Fingered Bass" in inst_names
    assert "Singing Voice" in inst_names
    assert "Drums" in inst_names

    # Check drum flag preserved
    drum_track = next(inst for inst in multi_pm.instruments if inst.name == "Drums")
    assert drum_track.is_drum is True

    # Check bass program preserved (GM 33)
    bass_track = next(inst for inst in multi_pm.instruments if inst.name == "Fingered Bass")
    assert bass_track.program == 33

    assert sum(len(inst.notes) for inst in multi_pm.instruments) == 8

    # Verify stems.zip archive structure
    with zipfile.ZipFile(stems_zip, "r") as zf:
        namelist = zf.namelist()
        assert "multitrack.mid" in namelist
        assert "piano.mid" in namelist
        assert "bass.mid" in namelist
        assert "vocals.mid" in namelist
        assert "drums.mid" in namelist
        assert "keys.mid" in namelist

    # Verify stats
    assert stats["piano"]["totalNotes"] == 2
    assert stats["bass"]["totalNotes"] == 2
    assert stats["vocals"]["totalNotes"] == 2
    assert stats["drums"]["totalNotes"] == 2
    assert stats["keys"]["totalNotes"] == 2


def test_split_and_normalize_stems_partial_missing_stem(tmp_path: Path):
    """When a song only has piano, strings, and winds, partition each into its family."""
    pm = pretty_midi.PrettyMIDI()
    piano = pretty_midi.Instrument(program=0, is_drum=False, name="Acoustic Piano")
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=60, start=0.0, end=1.0))
    strings = pretty_midi.Instrument(program=48, is_drum=False, name="String Ensemble 1")
    strings.notes.append(pretty_midi.Note(velocity=90, pitch=67, start=0.0, end=1.0))
    flute = pretty_midi.Instrument(program=73, is_drum=False, name="Flute")
    flute.notes.append(pretty_midi.Note(velocity=85, pitch=72, start=0.5, end=1.5))
    pm.instruments.extend([piano, strings, flute])
    raw_midi = tmp_path / "piano_only.mid"
    pm.write(str(raw_midi))

    out_dir = tmp_path / "output_partial"
    multitrack_mid, stems_zip, stats = split_and_normalize_stems(raw_midi, out_dir)

    assert multitrack_mid.exists()
    assert stems_zip.exists()
    assert (out_dir / "piano.mid").exists()
    assert (out_dir / "strings.mid").exists()
    assert (out_dir / "winds.mid").exists()

    # Backward-compatible stems exist in directory
    assert (out_dir / "keys.mid").exists()
    assert (out_dir / "drums.mid").exists()
    assert (out_dir / "vocals.mid").exists()

    assert stats["piano"]["totalNotes"] == 1
    assert stats["strings"]["totalNotes"] == 1
    assert stats["winds"]["totalNotes"] == 1
    assert stats["keys"]["totalNotes"] == 1
    assert stats["vocals"]["totalNotes"] == 0
    assert stats["drums"]["totalNotes"] == 0


def test_split_and_normalize_stems_dominant_track_fallback(tmp_path: Path):
    """When no piano is present, keys stem aliases to dominant pitched instrument."""
    pm = pretty_midi.PrettyMIDI()
    # Electric guitar: 4 notes
    guitar = pretty_midi.Instrument(program=27, is_drum=False, name="Electric Clean")
    for i in range(4):
        guitar.notes.append(pretty_midi.Note(velocity=90, pitch=50 + i, start=float(i), end=float(i + 1)))
    # Bass: 2 notes
    bass = pretty_midi.Instrument(program=33, is_drum=False, name="Bass")
    for i in range(2):
        bass.notes.append(pretty_midi.Note(velocity=90, pitch=36 + i, start=float(i), end=float(i + 1)))
    pm.instruments.extend([guitar, bass])
    raw_midi = tmp_path / "guitar_bass.mid"
    pm.write(str(raw_midi))

    out_dir = tmp_path / "output_dominant"
    multitrack_mid, stems_zip, stats = split_and_normalize_stems(raw_midi, out_dir)

    assert (out_dir / "guitar.mid").exists()
    assert (out_dir / "bass.mid").exists()
    assert (out_dir / "keys.mid").exists()

    # Dominant pitched stem is guitar with 4 notes -> keys aliases to guitar
    assert stats["guitar"]["totalNotes"] == 4
    assert stats["bass"]["totalNotes"] == 2
    assert stats["keys"]["totalNotes"] == 4


def test_split_and_normalize_stems_empty_raises(tmp_path: Path):
    """When input MIDI has no notes, it raises ValueError."""
    pm = pretty_midi.PrettyMIDI()
    empty_midi = tmp_path / "empty.mid"
    pm.write(str(empty_midi))

    with pytest.raises(ValueError, match="No notes detected"):
        split_and_normalize_stems(empty_midi, tmp_path / "out_empty")


def test_render_all_stems_supports_any_family_keys(tmp_path: Path):
    """Verify render_all_stems accepts arbitrary stem family dictionaries."""
    out_dir = tmp_path / "rendered"
    stems = {
        "guitar": tmp_path / "guitar.mid",
        "bass": tmp_path / "bass.mid",
        "brass": tmp_path / "brass.mid",
    }
    # Create empty files for paths
    for p in stems.values():
        p.write_bytes(b"dummy")

    with patch("merge_stems.render_midi_to_audio") as mock_render:
        def fake_render(midi_path, out_mp3, **kwargs):
            out_mp3.write_bytes(b"fake_mp3")
            return out_mp3

        mock_render.side_effect = fake_render
        results = render_all_stems(stems, out_dir)

        assert "guitar" in results
        assert "bass" in results
        assert "brass" in results
        assert mock_render.call_count == 3
