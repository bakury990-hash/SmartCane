from __future__ import annotations

import math
import wave
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "assets" / "audio"
RATE = 22_050
PATTERNS = {
    "startup": [(660, 0.10), (880, 0.12)],
    "connected": [(880, 0.09), (1175, 0.12)],
    "disconnected": [(880, 0.09), (587, 0.14)],
    "obstacle": [(1046, 0.08), (0, 0.06), (1046, 0.08), (0, 0.06), (1046, 0.11)],
    "object_detected": [(740, 0.12)],
    "error": [(440, 0.12), (0, 0.05), (330, 0.16)],
}


def samples(frequency: int, duration: float) -> list[int]:
    count = round(RATE * duration)
    result = []
    for index in range(count):
        if frequency == 0:
            result.append(0)
            continue
        edge = min(1.0, index / (RATE * 0.008), (count - index) / (RATE * 0.012))
        amplitude = 0.26 * max(0.0, edge)
        value = amplitude * math.sin(2 * math.pi * frequency * index / RATE)
        result.append(round(value * 32767))
    return result


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, notes in PATTERNS.items():
        audio = []
        for frequency, duration in notes:
            audio.extend(samples(frequency, duration))
        destination = OUTPUT / f"{name}.wav"
        with wave.open(str(destination), "wb") as stream:
            stream.setnchannels(1)
            stream.setsampwidth(2)
            stream.setframerate(RATE)
            stream.writeframes(b"".join(sample.to_bytes(2, "little", signed=True) for sample in audio))
        print(f"Generated {destination}")


if __name__ == "__main__":
    main()
