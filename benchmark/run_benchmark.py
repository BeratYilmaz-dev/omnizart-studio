#!/usr/bin/env python3
"""
Omnizart Benchmark Runner (Phase 0 Feasibility Spike)
Measures wall-clock time, peak RSS memory, and MIDI note statistics for Piano / PianoV2 models.
"""

import argparse
import json
import os
import sys
import time
import subprocess
from pathlib import Path

try:
    import psutil
except ImportError:
    psutil = None

def get_peak_memory_mb():
    if psutil:
        process = psutil.Process(os.getpid())
        return process.memory_info().rss / (1024 * 1024)
    # Linux fallback via /proc/self/status
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return float(line.split()[1]) / 1024
    except Exception:
        pass
    return -1

def analyze_midi(midi_path):
    """Count notes and check duration from generated MIDI."""
    try:
        import pretty_midi
        pm = pretty_midi.PrettyMIDI(str(midi_path))
        total_notes = sum(len(inst.notes) for inst in pm.instruments)
        pitches = [n.pitch for inst in pm.instruments for n in inst.notes]
        return {
            "total_notes": total_notes,
            "min_pitch": min(pitches) if pitches else None,
            "max_pitch": max(pitches) if pitches else None,
            "end_time": pm.get_end_time(),
        }
    except Exception as e:
        return {"error": str(e)}

def run_benchmark(audio_path, model_name, output_dir, json_out):
    audio_path = Path(audio_path).resolve()
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    out_mid = output_dir / f"{audio_path.stem}_{model_name}.mid"

    print("=" * 60)
    print(f"BENCHMARK RUN: {audio_path.name} | Model: {model_name}")
    print(f"Audio Path: {audio_path}")
    print(f"Output MIDI: {out_mid}")
    print("=" * 60)

    start_mem = get_peak_memory_mb()
    t0 = time.perf_counter()

    # Step 1: Model Initialization
    t_init_start = time.perf_counter()
    app = None
    use_python_api = False
    try:
        from omnizart.music.app import MusicTranscription
        app = MusicTranscription()
        use_python_api = True
        print("[OK] Loaded omnizart.music.app.MusicTranscription")
    except Exception as e:
        print(f"[WARN] Python API import failed ({e}), falling back to CLI invocation")
    t_init_end = time.perf_counter()
    init_duration = t_init_end - t_init_start

    # Step 2: Transcription
    t_transcribe_start = time.perf_counter()
    if use_python_api and app:
        try:
            print(f"Running app.transcribe(input_audio='{audio_path}', model_path='{model_name}', output='{out_mid}')...")
            # omnizart output argument can be dir or file path depending on version
            res = app.transcribe(str(audio_path), model_path=model_name, output=str(output_dir))
            print("Python API transcription finished.")
        except Exception as e:
            print(f"Python API call failed ({e}), attempting CLI...")
            use_python_api = False

    if not use_python_api:
        cmd = f"omnizart music transcribe \"{audio_path}\" --model-path {model_name} --output \"{output_dir}\""
        print(f"Executing CLI: {cmd}")
        subprocess.run(cmd, shell=True, check=True)

    t_transcribe_end = time.perf_counter()
    transcribe_duration = t_transcribe_end - t_transcribe_start

    total_duration = time.perf_counter() - t0
    peak_mem = get_peak_memory_mb()

    # Locate the generated MIDI file if Omnizart named it automatically
    actual_midi = out_mid
    if not actual_midi.exists():
        # Check if it wrote <audio_stem>.mid
        candidates = list(output_dir.glob(f"*{audio_path.stem}*.mid")) + list(output_dir.glob("*.mid"))
        if candidates:
            actual_midi = candidates[0]

    midi_stats = {}
    if actual_midi.exists():
        midi_stats = analyze_midi(actual_midi)
        print(f"[SUCCESS] MIDI generated: {actual_midi} ({actual_midi.stat().st_size} bytes)")
        print(f"MIDI Stats: {midi_stats}")
    else:
        print("[WARNING] Could not locate output MIDI file!")

    result = {
        "audio_file": audio_path.name,
        "model": model_name,
        "init_duration_sec": round(init_duration, 2),
        "transcribe_duration_sec": round(transcribe_duration, 2),
        "total_wall_clock_sec": round(total_duration, 2),
        "start_memory_mb": round(start_mem, 1) if start_mem > 0 else None,
        "peak_memory_mb": round(peak_mem, 1) if peak_mem > 0 else None,
        "midi_stats": midi_stats,
        "midi_path": str(actual_midi) if actual_midi.exists() else None,
    }

    print("\n--- RESULTS ---")
    print(json.dumps(result, indent=2))
    print("----------------\n")

    if json_out:
        with open(json_out, "w") as f:
            json.dump(result, f, indent=2)

    return result

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True, help="Path to input audio WAV")
    parser.add_argument("--model", default="Piano", help="Model name: Piano or PianoV2")
    parser.add_argument("--output-dir", default="./output", help="Directory to save output MIDI")
    parser.add_argument("--json-out", default=None, help="File to write JSON benchmark metrics")
    args = parser.parse_args()

    run_benchmark(args.audio, args.model, args.output_dir, args.json_out)
