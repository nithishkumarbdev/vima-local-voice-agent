from __future__ import annotations

import json
import math
import os
import queue
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel


TARGET_SAMPLE_RATE = 16_000
BLOCK_SECONDS = 0.1
INITIAL_SILENCE_SECONDS = 8.0
END_SILENCE_SECONDS = 1.2
MAX_RECORDING_SECONDS = 20.0


def emit_error(message: str, exit_code: int = 1) -> None:
    print(json.dumps({"error": message}), flush=True)
    raise SystemExit(exit_code)


def resample(audio: np.ndarray, source_rate: int) -> np.ndarray:
    if source_rate == TARGET_SAMPLE_RATE:
        return audio.astype(np.float32, copy=False)
    output_length = max(1, round(len(audio) * TARGET_SAMPLE_RATE / source_rate))
    source_positions = np.arange(len(audio), dtype=np.float64)
    target_positions = np.linspace(0, len(audio) - 1, output_length, dtype=np.float64)
    return np.interp(target_positions, source_positions, audio).astype(np.float32)


def record_until_silence() -> np.ndarray:
    try:
        input_device = sd.query_devices(kind="input")
        source_rate = int(input_device["default_samplerate"])
    except Exception as error:
        emit_error(f"No usable microphone was found: {error}")

    audio_queue: queue.Queue[np.ndarray] = queue.Queue()
    block_size = max(256, round(source_rate * BLOCK_SECONDS))
    pre_roll: deque[np.ndarray] = deque(maxlen=5)
    captured: list[np.ndarray] = []
    speech_started = False
    silence_blocks = 0
    noise_floor = 0.003
    started_at = time.monotonic()

    def callback(indata: np.ndarray, frames: int, time_info: object, status: sd.CallbackFlags) -> None:
        del frames, time_info
        if status:
            print(str(status), file=sys.stderr, flush=True)
        audio_queue.put(indata[:, 0].copy())

    try:
        with sd.InputStream(
            device=input_device["index"],
            samplerate=source_rate,
            channels=1,
            dtype="float32",
            blocksize=block_size,
            callback=callback,
        ):
            while time.monotonic() - started_at < MAX_RECORDING_SECONDS:
                try:
                    block = audio_queue.get(timeout=1.0)
                except queue.Empty:
                    continue

                rms = float(np.sqrt(np.mean(np.square(block), dtype=np.float64)))
                speech_threshold = max(0.010, noise_floor * 3.2)

                if not speech_started:
                    pre_roll.append(block)
                    if rms >= speech_threshold:
                        speech_started = True
                        captured.extend(pre_roll)
                    else:
                        noise_floor = (noise_floor * 0.92) + (rms * 0.08)
                        if time.monotonic() - started_at >= INITIAL_SILENCE_SECONDS:
                            emit_error("I didn't hear speech. Check the microphone level and try again.", 0)
                    continue

                captured.append(block)
                if rms < max(0.008, noise_floor * 2.4):
                    silence_blocks += 1
                else:
                    silence_blocks = 0

                if silence_blocks * BLOCK_SECONDS >= END_SILENCE_SECONDS:
                    break
    except SystemExit:
        raise
    except Exception as error:
        emit_error(f"The local microphone could not be opened: {error}")

    if not captured:
        emit_error("I didn't hear clear speech. Please try again.", 0)

    audio = np.concatenate(captured)
    return resample(audio, source_rate)


def transcribe(audio: np.ndarray, model_path: Path) -> tuple[str, float]:
    if not model_path.is_dir():
        emit_error(f"The local Whisper model is missing at {model_path}.")

    try:
        model = WhisperModel(
            str(model_path),
            device="cpu",
            compute_type="int8",
            cpu_threads=min(8, os.cpu_count() or 4),
        )
        segments, _ = model.transcribe(
            audio,
            language="en",
            beam_size=5,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        segment_list = list(segments)
    except Exception as error:
        emit_error(f"Whisper could not transcribe the recording: {error}")

    transcript = " ".join(segment.text.strip() for segment in segment_list).strip()
    if not transcript:
        emit_error("Whisper couldn't make out the speech. Please try again.", 0)

    probabilities = [math.exp(min(0.0, segment.avg_logprob)) for segment in segment_list]
    confidence = sum(probabilities) / len(probabilities) if probabilities else 0.0
    return transcript, confidence


def main() -> None:
    if len(sys.argv) != 2:
        emit_error("Expected the local Whisper model path.")
    model_path = Path(sys.argv[1]).resolve()
    audio = record_until_silence()
    transcript, confidence = transcribe(audio, model_path)
    print(json.dumps({"transcript": transcript, "confidence": confidence}), flush=True)


if __name__ == "__main__":
    main()
