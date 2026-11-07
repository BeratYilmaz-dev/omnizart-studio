"""Unit tests for MuseScore sheet music generation (PDF & MusicXML)."""

import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import MagicMock, patch
import pytest

# Ensure worker package is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sheet_music import (
    build_musescore_cmd,
    find_musescore_binary,
    get_headless_env,
    render_midi_to_sheets,
    render_sheet_format,
)


def test_build_musescore_cmd_default():
    """Verify standard command construction for PDF output."""
    output_pdf = Path("/tmp/output/score.pdf")
    midi_path = Path("/tmp/input/song.mid")
    cmd = build_musescore_cmd("mscore", output_pdf, midi_path)
    assert cmd == ["mscore", "-o", str(output_pdf), str(midi_path)]


def test_build_musescore_cmd_musicxml():
    """Verify standard command construction for MusicXML output."""
    output_xml = Path("/tmp/output/score.musicxml")
    midi_path = Path("/tmp/input/song.mid")
    cmd = build_musescore_cmd("musescore3", output_xml, midi_path)
    assert cmd == ["musescore3", "-o", str(output_xml), str(midi_path)]


def test_build_musescore_cmd_xvfb():
    """Verify xvfb-run wrapping when requested."""
    output_pdf = Path("/tmp/output/score.pdf")
    midi_path = Path("/tmp/input/song.mid")
    cmd = build_musescore_cmd("mscore", output_pdf, midi_path, use_xvfb=True)
    assert cmd == ["xvfb-run", "-a", "mscore", "-o", str(output_pdf), str(midi_path)]


def test_get_headless_env():
    """Verify headless Qt platform abstraction is configured."""
    env = get_headless_env()
    assert env.get("QT_QPA_PLATFORM") == "offscreen"


def test_find_musescore_binary_env_override():
    """Verify MUSESCORE_BIN environment variable overrides system search."""
    with patch.dict(os.environ, {"MUSESCORE_BIN": "/custom/bin/mscore"}):
        assert find_musescore_binary() == "/custom/bin/mscore"


def test_find_musescore_binary_which_lookup():
    """Verify candidate lookups through shutil.which."""
    with patch.dict(os.environ, {}, clear=True):
        with patch("shutil.which", side_effect=lambda x: f"/usr/bin/{x}" if x == "musescore3" else None):
            assert find_musescore_binary() == "/usr/bin/musescore3"


def test_find_musescore_binary_fallback():
    """Verify fallback to 'mscore' when not found on PATH."""
    with patch.dict(os.environ, {}, clear=True):
        with patch("shutil.which", return_value=None):
            with patch("pathlib.Path.is_file", return_value=False):
                assert find_musescore_binary() == "mscore"


def test_render_midi_to_sheets_invokes_musescore_for_pdf_and_musicxml(tmp_path):
    """Verify render_midi_to_sheets constructs and invokes commands for both formats and returns paths."""
    midi_file = tmp_path / "song.mid"
    midi_file.write_bytes(b"MThd dummy midi")

    target_pdf = tmp_path / "my_score.pdf"
    target_xml = tmp_path / "my_score.musicxml"

    executed_cmds = []

    def fake_subprocess_run(cmd, env=None, check=True, capture_output=True, text=True, timeout=None):
        executed_cmds.append(cmd)
        assert env is not None
        assert env.get("QT_QPA_PLATFORM") == "offscreen"
        mock_proc = MagicMock()
        mock_proc.returncode = 0
        mock_proc.stdout = "OK"
        mock_proc.stderr = ""
        return mock_proc

    with patch("subprocess.run", side_effect=fake_subprocess_run):
        result = render_midi_to_sheets(
            midi_file,
            output_pdf=target_pdf,
            output_musicxml=target_xml,
            mscore_bin="mscore",
        )

    assert len(executed_cmds) == 2
    # Verify PDF command invocation
    assert executed_cmds[0] == ["mscore", "-o", str(target_pdf.resolve()), str(midi_file.resolve())]
    # Verify MusicXML command invocation
    assert executed_cmds[1] == ["mscore", "-o", str(target_xml.resolve()), str(midi_file.resolve())]

    # Verify output paths are properly returned
    assert result == {
        "pdf": target_pdf.resolve(),
        "musicxml": target_xml.resolve(),
    }


def test_render_midi_to_sheets_default_paths(tmp_path):
    """Verify default paths (score.pdf and score.musicxml) are used when no output paths provided."""
    midi_file = tmp_path / "input.mid"
    midi_file.write_bytes(b"MThd dummy midi")

    expected_pdf = (tmp_path / "score.pdf").resolve()
    expected_xml = (tmp_path / "score.musicxml").resolve()

    with patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0, stdout="", stderr="")
        result = render_midi_to_sheets(midi_file, mscore_bin="mscore")

    assert mock_run.call_count == 2
    assert result == {
        "pdf": expected_pdf,
        "musicxml": expected_xml,
    }


def test_render_midi_to_sheets_only_pdf(tmp_path):
    """Verify rendering only PDF when output_pdf is explicitly given and output_musicxml is None."""
    midi_file = tmp_path / "solo.mid"
    midi_file.write_bytes(b"MThd dummy midi")

    custom_pdf = tmp_path / "custom.pdf"

    with patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0, stdout="", stderr="")
        result = render_midi_to_sheets(midi_file, output_pdf=custom_pdf, mscore_bin="mscore")

    assert mock_run.call_count == 1
    cmd = mock_run.call_args_list[0][0][0]
    assert cmd == ["mscore", "-o", str(custom_pdf.resolve()), str(midi_file.resolve())]
    assert result == {"pdf": custom_pdf.resolve()}
    assert "musicxml" not in result


def test_render_midi_to_sheets_only_musicxml(tmp_path):
    """Verify rendering only MusicXML when output_musicxml is explicitly given and output_pdf is None."""
    midi_file = tmp_path / "solo.mid"
    midi_file.write_bytes(b"MThd dummy midi")

    custom_xml = tmp_path / "custom.musicxml"

    with patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0, stdout="", stderr="")
        result = render_midi_to_sheets(midi_file, output_musicxml=custom_xml, mscore_bin="mscore")

    assert mock_run.call_count == 1
    cmd = mock_run.call_args_list[0][0][0]
    assert cmd == ["mscore", "-o", str(custom_xml.resolve()), str(midi_file.resolve())]
    assert result == {"musicxml": custom_xml.resolve()}
    assert "pdf" not in result


def test_render_midi_to_sheets_nonzero_exit_code_raises_descriptive_error(tmp_path):
    """Verify non-zero exit codes raise descriptive RuntimeError including exit code and stderr."""
    midi_file = tmp_path / "corrupt.mid"
    midi_file.write_bytes(b"corrupt data")

    target_pdf = tmp_path / "corrupt.pdf"

    cpe = subprocess.CalledProcessError(
        returncode=1,
        cmd=["mscore", "-o", str(target_pdf), str(midi_file)],
        stderr="Cannot read file: invalid MIDI header signature",
    )

    with patch("subprocess.run", side_effect=cpe):
        with pytest.raises(RuntimeError) as exc_info:
            render_midi_to_sheets(midi_file, output_pdf=target_pdf)

    err_msg = str(exc_info.value)
    assert "MuseScore conversion" in err_msg
    assert "exit code 1" in err_msg
    assert "Cannot read file: invalid MIDI header signature" in err_msg


def test_render_midi_to_sheets_timeout_raises_descriptive_error(tmp_path):
    """Verify subprocess timeout raises descriptive TimeoutError."""
    midi_file = tmp_path / "complex.mid"
    midi_file.write_bytes(b"MThd complex midi")

    timeout_err = subprocess.TimeoutExpired(
        cmd=["mscore", "-o", str(tmp_path / "score.pdf"), str(midi_file)],
        timeout=120,
    )

    with patch("subprocess.run", side_effect=timeout_err):
        with pytest.raises(TimeoutError) as exc_info:
            render_midi_to_sheets(midi_file, timeout=120)

    err_msg = str(exc_info.value)
    assert "timed out after 120 seconds" in err_msg


def test_render_midi_to_sheets_missing_input_file(tmp_path):
    """Verify FileNotFoundError is raised when input MIDI does not exist."""
    missing_midi = tmp_path / "does_not_exist.mid"

    with pytest.raises(FileNotFoundError) as exc_info:
        render_midi_to_sheets(missing_midi)

    assert "Input MIDI file does not exist" in str(exc_info.value)
