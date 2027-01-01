"""Makes every sound in public/audio from CC0 recordings (VCSL) and lines spoken by an open voice model (Kokoro).

    python scripts/sounds.py <folder with the VCSL files> <folder with the spoken lines> public/audio

Everything is built around one number: a 33 1/3 rpm record turns once in 1.8 seconds. At 100 beats a minute that is
exactly three beats, so the record and the beat never drift apart. See NOTICE.md for where each recording comes from.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt, sosfiltfilt

SR = 48000
BPM = 100
BEAT = 60 / BPM
TURN = 1.8
SAMPLES, LINES, OUT = (Path(p) for p in sys.argv[1:4])
rng = np.random.default_rng(33)


def load(path, mono=True):
    x, sr = sf.read(path, always_2d=True)
    x = x.mean(1) if mono else x
    if sr != SR:
        g = np.gcd(sr, SR)
        x = resample_poly(x, SR // g, sr // g, axis=0)
    return x


def hit(name):
    """A recording that starts exactly where its sound starts, at a peak of 1."""
    x = load(SAMPLES / f"{name}.wav")
    loud = np.flatnonzero(np.abs(x) > 0.03 * np.abs(x).max())[0]
    x = x[max(0, loud - 48) :]
    return x / np.abs(x).max()


def band(x, lo=None, hi=None, order=2):
    if lo:
        x = sosfilt(butter(order, lo, "high", fs=SR, output="sos"), x, axis=0)
    if hi:
        x = sosfilt(butter(order, hi, "low", fs=SR, output="sos"), x, axis=0)
    return x


def tilt(x, low_db, high_db, low_hz=120, high_hz=1100):
    """Turns the bass and the treble knob."""
    low = sosfiltfilt(butter(1, low_hz, "low", fs=SR, output="sos"), x, axis=0)
    high = x - sosfiltfilt(butter(1, high_hz, "low", fs=SR, output="sos"), x, axis=0)
    return x + low * (10 ** (low_db / 20) - 1) + high * (10 ** (high_db / 20) - 1)


def shift(x, semitones):
    """Plays a recording faster or slower, like a sampler does."""
    k = 2 ** (semitones / 12)
    at = np.arange(0, len(x) - 1, k)
    return np.interp(at, np.arange(len(x)), x)


def shape(x, seconds, attack=0.001, release=0.03, decay=None):
    n = int(seconds * SR)
    x = np.pad(x, (0, max(0, n - len(x))))[:n].copy()
    t = np.arange(n) / SR
    env = np.minimum(1, t / attack) * np.minimum(1, (seconds - t) / release)
    if decay:
        env *= np.exp(-t / decay)
    return x * np.clip(env, 0, 1)


def grit(x, bits=12, rate=26040, drive=1.3):
    """An old drum sampler: fewer bits, fewer samples, a bit too loud. It is where boom-bap gets its weight."""
    k = SR / rate
    held = x[(np.floor(np.arange(len(x)) / k) * k).astype(int)]
    return np.tanh(np.round(held * 2 ** (bits - 1)) / 2 ** (bits - 1) * drive) / np.tanh(drive)


class Loop:
    """A bar counter with a tape that wraps round, so every tail ends up back at the start and no seam is heard."""

    def __init__(self, beats):
        self.n = round(beats * BEAT * SR)
        self.tape = np.zeros((self.n, 2))

    def put(self, x, beat, gain=1.0, pan=0.0):
        at = round(beat * BEAT * SR)
        idx = (at + np.arange(len(x))) % self.n
        angle = (pan + 1) * np.pi / 4
        np.add.at(self.tape, idx, np.outer(x * gain, [np.cos(angle) * 1.414, np.sin(angle) * 1.414]))


def swing(sixteenth, amount=0.57):
    """Position of a 16th in beats. Every second one comes late, which is what makes heads nod."""
    pair, late = divmod(sixteenth, 2)
    return pair * 0.5 + (0.5 * amount if late else 0)


def note(name):
    step = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[name[0]]
    return 12 * (int(name[-1]) + 1) + step + name.count("#") - name[1:-1].count("b")


def room(x, seconds=0.9, mix=0.16, lo=250, hi=5200):
    """A small dark room: noise that dies away, different in each ear, wrapped round like the tape."""
    n = int(seconds * SR * 1.4)
    t = np.arange(n) / SR
    wet = np.zeros_like(x)
    for c in range(2):
        ir = band(rng.standard_normal(n) * np.exp(-t / (seconds / 4)), lo, hi)
        ir /= np.sqrt((ir**2).sum())
        m = len(x)
        wet[:, c] = np.real(np.fft.ifft(np.fft.fft(x[:, c]) * np.fft.fft(np.pad(ir, (0, max(0, m - n)))[:m])))
    return x + wet * mix


def loudness(x):
    """Integrated loudness in LUFS (BS.1770, without gating: these are loops)."""
    y = np.atleast_2d(x.T).T
    f0, g, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = np.tan(np.pi * f0 / SR)
    vh = 10 ** (g / 20)
    vb = vh**0.4996667741545416
    a0 = 1 + k / q + k * k
    shelf = [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]
    f0, q = 38.13547087602444, 0.5003270373238773
    k = np.tan(np.pi * f0 / SR)
    a0 = 1 + k / q + k * k
    high = [1, -2, 1, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]
    z = sosfilt(np.array([shelf, high]), np.concatenate([y, y]), axis=0)[len(y) :]
    return -0.691 + 10 * np.log10((z**2).mean(0).sum() + 1e-12)


def master(x, lufs, ceiling=0.89):
    """To a target loudness, with a limiter that looks both ways along the loop."""
    for _ in range(4):
        x = x * 10 ** ((lufs - loudness(x)) / 20)
        over = np.maximum(1, np.abs(x).max(1) / ceiling)
        need = np.concatenate([over] * 3)
        w = int(0.004 * SR)
        peak = np.lib.stride_tricks.sliding_window_view(np.pad(need, w), 2 * w + 1).max(1)
        gain = sosfiltfilt(butter(1, 60, fs=SR, output="sos"), 1 / peak)[len(x) : 2 * len(x)]
        x = x * np.minimum(gain, 1 / over)[:, None]
    return np.clip(x, -ceiling, ceiling)


# ---------------------------------------------------------------- the beat

def kick():
    t = np.arange(int(0.34 * SR)) / SR
    hz = 47 + 120 * np.exp(-t / 0.022)
    body = np.sin(2 * np.pi * np.cumsum(hz) / SR) * np.exp(-t / 0.13)
    skin = shape(band(hit("bassdrum_hit_ff"), 60, 2600), 0.34, decay=0.06)
    click = shape(hit("Darbuka_1_hit_vl2_rr1"), 0.34, decay=0.012)
    return grit(np.tanh(1.6 * (body + 0.35 * skin + 0.22 * click)), drive=1.2)


def snare(soft=False):
    main = shape(hit("Snare2_HitSN_v3_rr1_Mid" if soft else "Snare2_HitSN_v9_rr1_Mid"), 0.3, decay=0.05 if soft else 0.085)
    if soft:
        return grit(band(main, 200, 6000))
    t = np.arange(len(main)) / SR
    thump = np.sin(2 * np.pi * (186 + 60 * np.exp(-t / 0.01)) * t) * np.exp(-t / 0.05)
    clap = shape(band(hit("Clap_rr2"), 900, 9000), 0.3, decay=0.06)
    return grit(main + 0.42 * thump + 0.33 * clap, drive=1.7)


def electric(midi, seconds):
    """The electric piano, from the nearest recorded note."""
    have = {note(n.replace("s", "#")): n for n in ("C2", "E2", "C3", "E3", "Gs3", "C4", "E4", "Gs4", "C5")}
    near = min(have, key=lambda m: abs(m - midi))
    return shape(shift(hit(f"FMPiano_{have[near]}_vl2"), midi - near), seconds, 0.004, 0.12, decay=1.1)


def zither(midi, seconds, bend=0.0, gain=1.0):
    """A plucked string. `bend` slides into the note from that many semitones away, as a sitar player pulls the string."""
    have = {note(p.stem.split("_")[0].replace("s", "#")): p.stem for p in SAMPLES.glob("[A-G]*_f_1.wav")}
    near = min(have, key=lambda m: abs(m - midi))
    x = hit(have[near])
    n = int(seconds * SR)
    t = np.arange(n) / SR
    slide = bend * np.exp(-np.maximum(0, t - 0.03) / 0.045)
    at = np.cumsum(2 ** ((midi - near + slide) / 12))
    y = np.interp(at, np.arange(len(x)), x, right=0)
    return shape(band(y, 180), seconds, 0.001, 0.08, decay=0.75) * gain


def bass(midi, seconds):
    t = np.arange(int(seconds * SR)) / SR
    hz = 440 * 2 ** ((midi - 69) / 12)
    x = np.sin(2 * np.pi * hz * t) + 0.45 * np.sin(4 * np.pi * hz * t + 0.4) + 0.16 * np.sin(6 * np.pi * hz * t)
    return np.tanh(1.5 * shape(x, seconds, 0.006, 0.05, decay=0.55)) * 0.8


def beat():
    bars = 4
    drums, hands, keys, strings, low = (Loop(4 * bars) for _ in range(5))
    k, s, ghost = kick(), snare(), snare(soft=True)
    closed = [band(hit(f"HiHat_HitC_{v}_Mid"), 5200) for v in ("v2_rr1", "v1_rr1", "v3_rr2", "v2_rr2")]
    opened = band(hit("HiHat_HitO_rr1_Mid"), 4200)
    kicks = {0: [0, 7, 10], 1: [0, 3, 10], 2: [0, 7, 10], 3: [0, 6, 9, 10]}
    for bar in range(bars):
        for i in kicks[bar]:
            drums.put(k, 4 * bar + swing(i), 0.95 if i in (0, 10) else 0.72)
        for i in (4, 12):
            drums.put(s, 4 * bar + swing(i) + 0.012, 0.8)
        for i in (7, 9, 15) if bar % 2 else (9, 15):
            drums.put(ghost, 4 * bar + swing(i), 0.13 + 0.05 * rng.random())
        for i in range(0, 16, 2):
            x = shape(closed[(i // 2) % 4], 0.09, decay=0.03)
            drums.put(x, 4 * bar + swing(i) + 0.006 * rng.standard_normal() * 0.5, (0.3 if i % 4 == 0 else 0.2) + 0.04 * rng.random(), 0.38)
        drums.put(shape(closed[1], 0.06, decay=0.02), 4 * bar + swing(11), 0.13, 0.38)
        if bar == 3:
            drums.put(shape(opened, 0.32, decay=0.14), 4 * bar + swing(14), 0.2, 0.38)

        # keherwa, the eight-beat cycle under half of all Hindi songs: dha ge na ti | na ka dhi na
        for i, (stroke, gain) in enumerate([(1, 0.5), (5, 0.24), (3, 0.34), (4, 0.2), (3, 0.3), (5, 0.22), (1, 0.4), (3, 0.3)]):
            x = shape(hit(f"Darbuka_{stroke}_hit_vl2_rr1"), 0.3, decay=0.09)
            hands.put(x, 4 * bar + swing(2 * i) + 0.008, gain * (0.9 + 0.2 * rng.random()), -0.5)
        if bar % 2:
            for i, g in ((11, 0.16), (13, 0.2), (15, 0.24)):
                hands.put(shape(hit("Darbuka_4_hit_vl1_rr1"), 0.12, decay=0.04), 4 * bar + swing(i), g, -0.38)

    chords = [["F3", "A3", "D4", "E4"], ["D3", "F3", "Bb3", "D4"], ["F3", "Bb3", "D4", "G4"], ["G3", "Bb3", "C#4", "E4"]]
    for bar, chord in enumerate(chords):
        for at, seconds, gain in ((0, 1.5, 0.2), (2.5 + 0.04, 0.5, 0.13), (3.5 + 0.04, 0.35, 0.1)):
            for j, n in enumerate(chord):
                keys.put(electric(note(n), seconds), 4 * bar + at + 0.012 * j, gain, (j - 1.5) * 0.42)

    for bar, line in enumerate([[("D2", 0, 1.3), ("D2", 1.75, 0.5), ("A1", 2.5, 0.9), ("C2", 3.5, 0.45)],
                                [("Bb1", 0, 1.3), ("Bb1", 0.79, 0.3), ("F2", 2.5, 0.9), ("A1", 3.5, 0.45)],
                                [("G1", 0, 1.3), ("G1", 1.75, 0.5), ("D2", 2.5, 0.9), ("F2", 3.5, 0.45)],
                                [("A1", 0, 1.2), ("A1", 1.5, 0.5), ("C#2", 2.5, 0.7), ("E2", 3.25, 0.6)]]):
        for n, at, beats in line:
            low.put(bass(note(n), beats * BEAT), 4 * bar + at, 0.5)

    # raga Kirwani: D E F G A Bb C#
    riff = [("A4", 0.0, 1, -1), ("Bb4", 0.75, 0.5, -1), ("A4", 1.0, 1, 1), ("F4", 1.75, 0.5, 0), ("G4", 2.0, 0.5, 2), ("E4", 2.5, 0.75, 1), ("F4", 3.25, 0.75, -1),
            ("D4", 4.0, 2, 1), ("C#4", 5.5, 0.5, 0), ("D4", 5.75, 0.5, 0), ("F4", 6.0, 1, -1), ("E4", 7.0, 1, 1),
            ("G4", 8.0, 1, -2), ("A4", 8.75, 0.5, 0), ("Bb4", 9.0, 1, -1), ("A4", 9.75, 0.5, 0), ("G4", 10.0, 0.5, 2), ("F4", 10.5, 0.75, 1), ("G4", 11.25, 0.75, -1),
            ("A4", 12.0, 2, -1), ("C#4", 13.5, 0.5, 0), ("E4", 13.75, 0.5, 0), ("G4", 14.0, 0.5, -1), ("F4", 14.5, 0.5, 1), ("E4", 15.0, 1, 1)]
    for n, at, beats, bend in riff:
        late = 0.02 if at % 0.5 else 0.008
        strings.put(zither(note(n), beats * BEAT + 0.35, bend, 0.3), at + late, 1, 0.42)

    # everything melodic makes room for the kick, as if the speaker had to choose
    duck = np.ones(drums.n)
    for bar in range(bars):
        for i in kicks[bar]:
            t = (np.arange(drums.n) - round((4 * bar + swing(i)) * BEAT * SR)) % drums.n / SR
            duck = np.minimum(duck, 1 - 0.42 * np.exp(-t / 0.11))
    music = room(band(keys.tape, 140, 7000) * 1.6 + strings.tape * 1.1, mix=0.34)
    mix = room(drums.tape, 0.35, 0.05) + room(hands.tape, 0.6, 0.12) * 0.8 + (music + low.tape * 0.95) * duck[:, None]
    return master(np.tanh(tilt(np.concatenate([mix] * 3), -2.5, 7.5)[len(mix) : 2 * len(mix)] * 0.8), -15.5)


# ---------------------------------------------------------------- the battle record

def robot(x, hz, mix=0.6, bands=22):
    """A vocoder: the voice opens and closes the filters of a buzzing chord."""
    t = np.arange(len(x)) / SR
    buzz = sum(2 * ((f * t + p) % 1) - 1 for f, p in ((hz, 0), (hz * 1.006, 0.3), (hz * 1.5, 0.6), (hz * 2, 0.1), (hz * 2.997, 0.8)))
    buzz = buzz / 5 + 0.16 * rng.standard_normal(len(x))
    edges = np.geomspace(110, 9000, bands + 1)
    y = np.zeros_like(x)
    slow = butter(2, 42, fs=SR, output="sos")
    for lo, hi in zip(edges, edges[1:]):
        f = butter(2, (lo, min(hi, 0.45 * SR)), "band", fs=SR, output="sos")
        y += sosfilt(f, buzz) * np.maximum(0, sosfiltfilt(slow, np.abs(sosfilt(f, x)))) * (hi / 900) ** 0.28
    y *= np.sqrt((x**2).mean() / (y**2).mean())
    return mix * y + (1 - mix) * x


def squeeze(x, amount=0.55):
    """Evens out the loudness, so a slow pull through the sound never falls into a hole."""
    env = np.sqrt(np.maximum(1e-9, sosfiltfilt(butter(1, 14, fs=SR, output="sos"), x**2)))
    return x * (env.max() / np.maximum(env, 0.06 * env.max())) ** amount


def turn(x, lufs=-15, fade=0.012):
    """One turn of the record: the sound at the start, silence after it, no click anywhere."""
    n = round(TURN * SR)
    x = x[: n - 480].copy()
    x[:96] *= np.linspace(0, 1, 96)
    m = int(fade * SR)
    x[-m:] *= np.linspace(1, 0, m)
    y = np.zeros((n, 1))
    y[: len(x), 0] = x
    y = band(y, 55)
    loud = y[np.abs(y[:, 0]) > 0.02 * np.abs(y).max()]
    y *= 10 ** ((lufs - loudness(loud)) / 20)
    return np.tanh(y * 1.1) * min(1, 0.9 / np.abs(np.tanh(y * 1.1)).max())


def line(name, hz, stretch=1.0, **k):
    x = load(LINES / f"{name}.wav")
    x = x / np.abs(x).max()
    if stretch != 1:  # slower and lower, like a record at the wrong speed
        x = np.interp(np.arange(0, len(x) - 1, 1 / stretch), np.arange(len(x)), x)
    return turn(squeeze(np.tanh(1.8 * robot(x, hz, **k))))


def stab():
    horn = [shift(hit("BrettTenor_NV_Main_D3_vl3_rr1"), s) for s in (0, 3, 7, 12)]
    n = int(0.62 * SR)
    x = sum(shape(h, 0.62, 0.006, 0.2) for h in horn) + 0.8 * sum(electric(note(m), 0.62)[:n] for m in ("D3", "F3", "A3", "D4"))
    return turn(squeeze(np.tanh(band(x, 120, 7000) * 0.9), 0.3))


def drums():
    tape = Loop(3)
    for i, g in ((0, 1), (3, 0.8), (8, 0.95)):
        tape.put(kick(), swing(i), g * 0.9)
    for i in (4,):
        tape.put(snare(), swing(i), 0.95)
    tape.put(snare(), swing(10), 0.7)
    for i in range(0, 12, 2):
        tape.put(shape(band(hit("HiHat_HitC_v2_rr1_Mid"), 5000), 0.08, decay=0.03), swing(i), 0.28)
    x = tape.tape.mean(1, keepdims=True)
    return np.tanh(x * 10 ** ((-14 - loudness(x)) / 20))


def strings():
    tape = Loop(3)
    for i, (n, bend) in enumerate([("D4", -2), ("F4", -1), ("A4", -1), ("Bb4", 1), ("A4", 0), ("G4", 2), ("F4", 1), ("E4", 1), ("C#4", 0), ("D4", -1)]):
        tape.put(zither(note(n), 0.5, bend), 0.25 * i, 0.5)
    x = np.tanh(1.5 * tape.tape.mean(1, keepdims=True))
    return x * 10 ** ((-15 - loudness(x)) / 20)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    made = {
        "beat": beat(),
        "aah": line("aah_m", 146.8, 1.25, mix=0.62),
        "oye": line("oye_f", 220.0, 1.12, mix=0.36),
        "fresh": line("fresh_m", 146.8, 1.2, mix=0.5),
        "handcut": line("handcut_m", 146.8, 1.1, mix=0.5),
        "stab": stab(),
        "drums": drums(),
        "strings": strings(),
    }
    for name, x in made.items():
        sf.write(OUT / f"{name}.flac", x, SR, subtype="PCM_16")
        size = (OUT / f"{name}.flac").stat().st_size / 1024
        print(f"{name:8} {len(x) / SR:.3f} s  {loudness(x):6.1f} LUFS  peak {np.abs(x).max():.2f}  {size:5.0f} KB")
