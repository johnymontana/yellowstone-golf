"""Cuts the field recordings of the Yellowstone sound library into loops and calls for the game.

    python tools/audio/build.py CACHE [name ...]

CACHE is a directory for the downloads (public domain, National Park Service). Writes public/audio/*.webm
(Opus), the same as *.m4a (AAC, for browsers that cannot decode Opus), and src/audio/bank.ts.
Needs numpy, scipy and ffmpeg.

A loop file holds PAD seconds of the loop's end, the loop, and PAD seconds of its start, so that it closes
without a click whatever delay a codec adds. Calls of one animal share a file, with silence between them.
"""

import json
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, uniform_filter1d
from scipy.signal import butter, istft, resample_poly, sosfiltfilt, stft

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public/audio"
URL = "https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/%s.mp3"
SR = 48000
PAD = 0.25
CACHE = Path(sys.argv[1])

STREAM = "yell-030401GeyserHillStreamOffBoardwalkBackgroundGeyserRumblesAndWindBinaural0101"
PINES = "yell-040201LowerGeyserBasinWindInTreesBinaural01011"
BERYL = "yell-YELLBerylSpring20150315T45ms013"
GRAND = "yell-120101GrandMix0101"

# name: ([(recording, start s, speed, gain)], length s, low cut Hz, evenness 0..1, Opus kbit/s)
LOOPS = {
    "pines": ([(PINES, 100, 1, 1)], 24, 70, 0.6, 36),
    "stream": ([(STREAM, 12, 1, 1)], 18, 180, 0.8, 40),
    # A brook slowed down has the voice of a larger river; the boiling spring adds the rush under it.
    "river": ([(STREAM, 8, 0.62, 1), (BERYL, 34, 0.9, 0.55)], 20, 70, 0.8, 36),
    "falls": ([(BERYL, 60, 0.72, 1), (GRAND, 150, 0.8, 0.8)], 18, 35, 0.9, 36),
    "cone": ([("yell-CastleGeyser", 12, 1, 1)], 18, 35, 0.6, 36),
    "fountain": ([(GRAND, 240, 1, 1)], 20, 40, 0.4, 40),
    "spring": ([("yell-FountainPaintPot", 60, 1, 1)], 22, 60, 0.0, 40),
    "vent": ([("yell-NorrisBlackGrowler", 5, 1, 1)], 18, 120, 0.8, 36),
    "birds": ([("yell-YELLDawnChorus", 2, 1, 1)], 26, 900, 0.0, 44),
}

# name: (recording, [(start s, end s)], low cut Hz, strength of the noise gate)
CALLS = {
    "elk": [("yell-ElkBugle1", [(2.15, 8.9)], 220, 1.6), ("yell-ElkBugle2", [(1.75, 5.3), (12.5, 16.3)], 220, 1.8)],
    "bison": [("yell-YELLMM8K2005914Bison", [(1.45, 3.0), (4.65, 6.4), (8.35, 10.0)], 50, 1.3), ("yell-YELLMM8K2005918Bison", [(5.95, 7.5), (9.4, 11.0), (22.6, 25.0)], 50, 1.3)],
    "raven": [("yell-RavenBlackSandBasin", [(3.75, 5.35), (5.55, 8.9)], 300, 1.6)],
    "crane": [("yell-YELLFLBCSACR20075171", [(2.3, 4.2), (8.9, 13.3), (13.1, 16.4)], 350, 1.5)],
    "coyote": [("yell-Coyotes", [(11.5, 23.5), (62.5, 71.5)], 330, 1.5)],
    "wolf": [("yell-YELLWolvesDec252013", [(0.6, 10.4), (16.2, 24.4)], 200, 1.8)],
    "meadowlark": [("yell-YELLWEME20150425ms", [(2.0, 3.6), (11.5, 13.2), (20.9, 22.8)], 1000, 1.8)],
    "robin": [("yell-YELLAMRO20160506SM3", [(7.8, 13.8), (17.9, 23.8)], 1500, 1.8)],
    "solitaire": [("yell-YELLTSOL20160506SM3", [(3.85, 5.3), (7.5, 8.1)], 1500, 1.8)],
    "squirrel": [("yell-YELLSGYredsquirrel2004320", [(2.2, 5.6)], 900, 1.0)],
}


def recording(name: str) -> np.ndarray:
    mp3 = CACHE / f"{name}/{name}.mp3"
    if not mp3.exists():
        mp3.parent.mkdir(parents=True, exist_ok=True)
        q = urllib.request.Request(URL % name, headers={"User-Agent": "Mozilla/5.0 (compatible; asset-build)"})
        mp3.write_bytes(urllib.request.urlopen(q, timeout=80).read())
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", mp3, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, "<f4").astype(float)


def low_cut(x, hz):
    return sosfiltfilt(butter(3, hz, "highpass", fs=SR, output="sos"), x)


def loud(x):
    return np.sqrt(np.mean(x**2))


def seamless(x, n):
    """n samples whose end runs into their start: the overlap fades with equal power."""
    f = len(x) - n
    t = np.linspace(0, np.pi / 2, f)
    y = x[:n].copy()
    y[:f] = x[:f] * np.sin(t) + x[n:] * np.cos(t)
    return y


def loop(name):
    parts, length, cut, even, rate = LOOPS[name]
    n = int(length * SR)
    y = np.zeros(n)
    for rec, start, speed, gain in parts:
        x = recording(rec)
        need = int((n + 2.5 * SR) * speed) + SR // 2
        x = x[int(start * SR) :][:need]
        if speed != 1:
            x = resample_poly(x, 100, round(100 * speed))
        x = low_cut(x, cut)[: int(n + 2 * SR)]
        # Slow swells give a loop away when they come round again.
        env = np.sqrt(uniform_filter1d(x**2, int(1.6 * SR), mode="nearest"))
        x = x / (env / env.mean()) ** even
        y += gain * seamless(x, n) / loud(x)
    y *= 10 ** (-23 / 20) / loud(y)
    # A rare spike would set the level of everything else.
    y = np.tanh(y / 0.7) * 0.7
    p = int(PAD * SR)
    encode(name, np.concatenate([y[-p:], y, y[:p]]), rate)
    return {"pad": PAD, "length": length}


def gate(x, strength):
    """Takes the steady background of a recording out from under a call."""
    f, t, X = stft(x, SR, nperseg=2048, noverlap=1536)
    m = np.abs(X)
    floor = np.percentile(m, 25, axis=1, keepdims=True)
    k = np.clip((m - strength * 1.6 * floor) / (m + 1e-12), 0, 1)
    k = gaussian_filter(k, (1.0, 1.2)) ** 1.4
    return istft(X * k, SR, nperseg=2048, noverlap=1536)[1][: len(x)]


def calls(name):
    clips, out, at = [], [np.zeros(int(0.15 * SR))], 0.15
    for rec, spans, cut, strength in CALLS[name]:
        whole = gate(low_cut(recording(rec), cut), strength)
        for a, b in spans:
            x = whole[int(a * SR) : int(b * SR)].copy()
            fi, fo = int(0.03 * SR), int(0.18 * SR)
            x[:fi] *= np.linspace(0, 1, fi)
            x[-fo:] *= np.linspace(1, 0, fo) ** 2
            # Level by the loudest quarter second: calls have long quiet tails.
            x *= 0.22 / np.sqrt(uniform_filter1d(x**2, SR // 4)).max()
            x = np.tanh(x / 0.8) * 0.8
            clips.append([round(at, 3), round(len(x) / SR, 3)])
            gap = np.zeros(int(0.2 * SR))
            out += [x, gap]
            at += (len(x) + len(gap)) / SR
    encode(name, np.concatenate(out), 40)
    return {"clips": clips}


def encode(name, x, rate):
    raw = np.clip(x, -1, 1).astype("<f4").tobytes()
    src = ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-map_metadata", "-1", "-fflags", "+bitexact"]
    subprocess.run([*src, "-c:a", "libopus", "-b:a", f"{rate}k", "-application", "audio", OUT / f"{name}.webm"], input=raw, check=True)
    subprocess.run([*src, "-c:a", "aac", "-b:a", f"{rate + 12}k", "-movflags", "+faststart", OUT / f"{name}.m4a"], input=raw, check=True)
    print(name, [(OUT / f"{name}.{e}").stat().st_size for e in ("webm", "m4a")], f"peak {np.abs(x).max():.2f}", flush=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    bank = ROOT / "src/audio/bank.ts"
    todo = sys.argv[2:]
    keep = {}
    if todo and bank.exists():
        keep = json.loads(bank.read_text().split("= ", 1)[1].rsplit(" as const", 1)[0])
    loops = {k: loop(k) if not todo or k in todo else keep["loops"][k] for k in LOOPS}
    voices = {k: calls(k) if not todo or k in todo else keep["calls"][k] for k in CALLS}
    text = json.dumps({"loops": loops, "calls": voices}, indent=2)
    bank.write_text(f"// Written by tools/audio/build.py. Seconds: where a loop starts and how long it is; start and length of each call.\nexport const BANK = {text} as const;\n")
