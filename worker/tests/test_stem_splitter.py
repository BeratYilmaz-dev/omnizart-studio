"""Unit tests for multi-track stem splitting and channel normalization."""

import sys
from pathlib import Path
import zipfile
import pytest
import pretty_midi

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from merge_stems import split_and_normalize_stems, STEM_CONFIG


def _create_sample_multitrack_midi(path: Path) -> Path:
    pm = pretty_midi.PrettyMIDI()

    # 1. Piano (GM 0 - should go to keys)
    piano = pretty_midi.Instrument(program=0, is_drum=False, name="Piano")
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=60, start=0.0, end=1.0))
    piano.notes.append(pretty_midi.Note(velocity=100, pitch=64, start=1.0, end=2.0))
    pm.instruments.append(piano)

    # 2. Electric Bass (GM 33 - should go to keys/accompaniment)
    bass = pretty_midi.Instrument(program=33, is_drum=False, name="Fingered Bass")
    bass.notes.append(pretty_midi.Note(velocity=90, pitch=36, start=0.0, end=1.0))
    bass.notes.append(pretty_midi.Note(velocity=90, pitch=40, start=1.0, end=2.0))
    pm.instruments.append(bass)

    # 3. Singing Voice (YourMT3 program 100 - should go to vocals)
    vocal = pretty_midi.Instrument(program=100, is_drum=False, name="Singing Voice")
    vocal.notes.append(pretty_midi.Note(velocity=85, pitch=72, start=0.5, end=1.5))
    vocal.notes.append(pretty_midi.Note(velocity=85, pitch=74, start=1.5, end=2.5))
    pm.instruments.append(vocal)

    # 4. Standard Drums (is_drum=True - should go to drums)
    drums = pretty_midi.Instrument(program=0, is_drum=True, name="Drums")
    drums.notes.append(pretty_midi.Note(velocity=110, pitch=36, start=0.0, end=0.1))
    drums.notes.append(pretty_midi.Note(velocity=110, pitch=38, start=1.0, end=1.1))
    pm.instruments.append(drums)

    path.parent.mkdir(parents=True, exist_ok=True)
    pm.write(str(path))
    return path


def test_split_and_normalize_stems_routing(tmp_path: Path):
    raw_midi = _create_sample_multitrack_midi(tmp_path / "raw.mid")
    out_dir = tmp_path / "output"

    multitrack_mid, stems_zip, stats = split_and_normalize_stems(raw_midi, out_dir)

    assert multitrack_mid.exists()
    assert stems_zip.exists()

    # Check individual stem files created
    keys_mid = out_dir / "keys.mid"
    vocals_mid = out_dir / "vocals.mid"
    drums_mid = out_dir / "drums.mid"

    assert keys_mid.exists()
    assert vocals_mid.exists()
    assert drums_mid.exists()

    # Keys stem should contain Piano (2) + Bass (2) = 4 notes
    keys_pm = pretty_midi.PrettyMIDI(str(keys_mid))
    assert sum(len(inst.notes) for inst in keys_pm.instruments) == 4

    # Vocals stem should contain Synth Lead (2 notes)
    vocals_pm = pretty_midi.PrettyMIDI(str(vocals_mid))
    assert sum(len(inst.notes) for inst in vocals_pm.instruments) == 2

    # Drums stem should contain Drums (2 notes)
    drums_pm = pretty_midi.PrettyMIDI(str(drums_mid))
    assert sum(len(inst.notes) for inst in drums_pm.instruments) == 2

    # Verify multitrack.mid contains all 8 notes across 3 tracks in order: keys, vocals, drums
    multi_pm = pretty_midi.PrettyMIDI(str(multitrack_mid))
    assert len(multi_pm.instruments) == 3
    assert multi_pm.instruments[0].name == "Keys & Accompaniment"
    assert multi_pm.instruments[1].name == "Lead Vocals"
    assert multi_pm.instruments[2].name == "Drums"
    assert multi_pm.instruments[2].is_drum is True
    assert sum(len(inst.notes) for inst in multi_pm.instruments) == 8

    # Verify stems.zip archive structure
    with zipfile.ZipFile(stems_zip, "r") as zf:
        namelist = zf.namelist()
        assert "multitrack.mid" in namelist
        assert "keys.mid" in namelist
        assert "vocals.mid" in namelist
        assert "drums.mid" in namelist

    # Verify stats
    assert stats["keys"]["totalNotes"] == 4
    assert stats["vocals"]["totalNotes"] == 2
    assert stats["drums"]["totalNotes"] == 2


def test_split_and_normalize_stems_partial_missing_stem(tmp_path: Path):
    """When a song only has piano, strings, and brass (instrumental), it should route all to keys and 0 to vocals."""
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

    out_dir = tmp_path / "output_piano"
    multitrack_mid, stems_zip, stats = split_and_normalize_stems(raw_midi, out_dir)

    assert multitrack_mid.exists()
    assert stems_zip.exists()
    assert stats["keys"]["totalNotes"] == 3
    assert stats["vocals"]["totalNotes"] == 0
    assert stats["drums"]["totalNotes"] == 0


def test_split_and_normalize_stems_empty_raises(tmp_path: Path):
    """When input MIDI has no notes, it raises ValueError."""
    pm = pretty_midi.PrettyMIDI()
    empty_midi = tmp_path / "empty.mid"
    pm.write(str(empty_midi))

    with pytest.raises(ValueError, match="No notes detected"):
        split_and_normalize_stems(empty_midi, tmp_path / "out_empty")
