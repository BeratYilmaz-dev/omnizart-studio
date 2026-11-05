import sys
from pathlib import Path
import zipfile
import pytest
import pretty_midi
import mido

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from merge_stems import merge_stems


def create_stem_midi(file_path: Path, pitches=(60, 64), program=0, is_drum=False, duration=0.5) -> Path:
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=program, is_drum=is_drum)
    for i, pitch in enumerate(pitches):
        inst.notes.append(
            pretty_midi.Note(
                velocity=100,
                pitch=pitch,
                start=float(i) * duration,
                end=float(i + 1) * duration,
            )
        )
    pm.instruments.append(inst)
    pm.write(str(file_path))
    return file_path


def create_empty_midi(file_path: Path) -> Path:
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=0)
    pm.instruments.append(inst)
    pm.write(str(file_path))
    return file_path


def test_merge_stems_three_stems_channels_and_instruments(tmp_path):
    drums_file = create_stem_midi(tmp_path / "in_drums.mid", pitches=(36, 38), program=0, is_drum=True)
    vocals_file = create_stem_midi(tmp_path / "in_vocals.mid", pitches=(65, 67), program=54, is_drum=False)
    keys_file = create_stem_midi(tmp_path / "in_keys.mid", pitches=(60, 64, 67), program=0, is_drum=False)

    stem_files = {
        "drums": drums_file,
        "vocals": vocals_file,
        "keys": keys_file,
    }

    out_dir = tmp_path / "output"
    multitrack_path, zip_path, stats = merge_stems(stem_files, out_dir)

    assert multitrack_path.exists()
    assert multitrack_path.name == "multitrack.mid"
    assert zip_path.exists()
    assert zip_path.name == "stems.zip"

    # Check MIDI structure via mido
    mid = mido.MidiFile(str(multitrack_path))
    assert mid.type == 1

    # Extract track names and channel info
    track_info = []
    for track in mid.tracks:
        name = None
        programs = []
        channels = set()
        note_channels = set()
        for msg in track:
            if msg.type == "track_name":
                name = msg.name
            elif msg.type == "program_change":
                programs.append((msg.channel, msg.program))
                channels.add(msg.channel)
            elif msg.type in ("note_on", "note_off"):
                note_channels.add(msg.channel)
        if name or programs or note_channels:
            track_info.append({"name": name, "programs": programs, "channels": channels | note_channels})

    # Expected: Keys (ch 0 / prog 0), Vocals (ch 1 / prog 54), Drums (ch 9 / prog 0)
    names = [t["name"] for t in track_info]
    assert "Keys & Accompaniment" in names
    assert "Lead Vocals" in names
    assert "Drums" in names

    keys_track = next(t for t in track_info if t["name"] == "Keys & Accompaniment")
    assert (0, 0) in keys_track["programs"]
    assert 0 in keys_track["channels"]

    vocals_track = next(t for t in track_info if t["name"] == "Lead Vocals")
    assert (1, 54) in vocals_track["programs"]
    assert 1 in vocals_track["channels"]

    drums_track = next(t for t in track_info if t["name"] == "Drums")
    assert (9, 0) in drums_track["programs"]
    assert 9 in drums_track["channels"]

    # Verify PrettyMIDI view
    pm = pretty_midi.PrettyMIDI(str(multitrack_path))
    assert len(pm.instruments) == 3
    total_notes = sum(len(inst.notes) for inst in pm.instruments)
    assert total_notes == 7  # 2 drums + 2 vocals + 3 keys

    # Verify stats
    assert stats["drums"]["totalNotes"] == 2
    assert stats["vocals"]["totalNotes"] == 2
    assert stats["keys"]["totalNotes"] == 3
    assert stats["drums"]["durationSec"] > 0
    assert stats["vocals"]["durationSec"] > 0
    assert stats["keys"]["durationSec"] > 0


def test_merge_stems_creates_stems_zip(tmp_path):
    drums_file = create_stem_midi(tmp_path / "drums.mid", pitches=(36,))
    vocals_file = create_stem_midi(tmp_path / "vocals.mid", pitches=(65,))
    keys_file = create_stem_midi(tmp_path / "keys.mid", pitches=(60,))

    out_dir = tmp_path / "output"
    multitrack_path, zip_path, stats = merge_stems(
        {"drums": drums_file, "vocals": vocals_file, "keys": keys_file},
        out_dir,
    )

    assert zip_path.exists()
    with zipfile.ZipFile(zip_path, "r") as zf:
        namelist = zf.namelist()
        assert "multitrack.mid" in namelist
        assert "drums.mid" in namelist
        assert "vocals.mid" in namelist
        assert "keys.mid" in namelist
        for name in namelist:
            assert zf.getinfo(name).file_size > 0


def test_merge_stems_fault_tolerance_empty_vocal(tmp_path):
    drums_file = create_stem_midi(tmp_path / "drums.mid", pitches=(36, 38), is_drum=True)
    keys_file = create_stem_midi(tmp_path / "keys.mid", pitches=(60, 64))
    empty_vocal_file = create_empty_midi(tmp_path / "empty_vocal.mid")

    out_dir = tmp_path / "output"
    multitrack_path, zip_path, stats = merge_stems(
        {"drums": drums_file, "vocals": empty_vocal_file, "keys": keys_file},
        out_dir,
    )

    assert multitrack_path.exists()
    assert stats["vocals"]["totalNotes"] == 0
    assert stats["vocals"]["durationSec"] == 0.0
    assert stats["drums"]["totalNotes"] == 2
    assert stats["keys"]["totalNotes"] == 2

    # Stems ZIP always contains all 4 stems (drums.mid, vocals.mid, keys.mid, multitrack.mid)
    with zipfile.ZipFile(zip_path, "r") as zf:
        namelist = zf.namelist()
        assert "multitrack.mid" in namelist
        assert "drums.mid" in namelist
        assert "keys.mid" in namelist
        assert "vocals.mid" in namelist
        for name in namelist:
            content = zf.read(name)
            assert content.startswith(b"MThd"), f"{name} must have valid MThd header"


def test_merge_stems_all_empty_raises_value_error(tmp_path):
    empty1 = create_empty_midi(tmp_path / "empty1.mid")
    empty2 = create_empty_midi(tmp_path / "empty2.mid")

    out_dir = tmp_path / "output"
    with pytest.raises(ValueError, match="No notes detected across any stem"):
        merge_stems(
            {"drums": empty1, "vocals": None, "keys": empty2},
            out_dir,
        )


def test_merge_stems_missing_stems_keys(tmp_path):
    keys_file = create_stem_midi(tmp_path / "keys.mid", pitches=(60, 62, 64))

    out_dir = tmp_path / "output"
    multitrack_path, zip_path, stats = merge_stems(
        {"keys": keys_file},
        out_dir,
    )

    assert multitrack_path.exists()
    assert stats["keys"]["totalNotes"] == 3
    assert stats["drums"]["totalNotes"] == 0
    assert stats["vocals"]["totalNotes"] == 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        namelist = zf.namelist()
        assert "multitrack.mid" in namelist
        assert "keys.mid" in namelist
        assert "drums.mid" in namelist
        assert "vocals.mid" in namelist
        for name in namelist:
            assert zf.read(name).startswith(b"MThd")


def test_merge_stems_channel_stability_when_keys_has_zero_notes(tmp_path):
    """Verify Finding 2 fix: When keys stem has 0 notes, vocals remains on Ch 1 and drums on Ch 9."""
    empty_keys = create_empty_midi(tmp_path / "empty_keys.mid")
    vocals_file = create_stem_midi(tmp_path / "vocals.mid", pitches=(65, 67), program=54, is_drum=False)
    drums_file = create_stem_midi(tmp_path / "drums.mid", pitches=(36, 38), program=0, is_drum=True)

    out_dir = tmp_path / "output"
    multitrack_path, zip_path, stats = merge_stems(
        {"keys": empty_keys, "vocals": vocals_file, "drums": drums_file},
        out_dir,
    )

    assert multitrack_path.exists()
    assert stats["keys"]["totalNotes"] == 0
    assert stats["vocals"]["totalNotes"] == 2
    assert stats["drums"]["totalNotes"] == 2

    # Check channels using mido
    mid = mido.MidiFile(str(multitrack_path))
    vocal_msgs = [m for trk in mid.tracks for m in trk if m.type == "note_on" and m.velocity > 0 and m.channel == 1]
    drum_msgs = [m for trk in mid.tracks for m in trk if m.type == "note_on" and m.velocity > 0 and m.channel == 9]
    keys_msgs = [m for trk in mid.tracks for m in trk if m.type == "note_on" and m.velocity > 0 and m.channel == 0]

    assert len(vocal_msgs) == 2, "Vocals must stay on Channel 1 even when Keys has 0 notes"
    assert len(drum_msgs) == 2, "Drums must stay on Channel 9"
    assert len(keys_msgs) == 0, "Keys has 0 notes"
