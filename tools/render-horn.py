"""Rebuild the shared 16 kHz stereo station alert using only Python's standard library."""
import math
from pathlib import Path
import random
import struct
import wave

RATE = 16000
OUT = Path(__file__).resolve().parents[1] / 'web/panel/train-horn.wav'


def note(hz, harmonics, valve, tail, seed):
    """Generate the reed and bell harmonics as the valve opens and closes."""
    rng = random.Random(seed)
    flutter = phase = 0.0
    dry = []
    for i in range(round((valve + tail) * RATE)):
        t = i / RATE
        release = max(0.0, t - valve)
        pressure = (1 - math.exp(-t / .019)) * math.exp(-release / .095)
        # The reed starts slightly flat, settles, then sags as the valve closes.
        flutter += .014 * (rng.uniform(-1, 1) - flutter)
        pitch = 1 - .027 * math.exp(-t / .023) - .012 * (1 - math.exp(-release / .08))
        phase += math.tau * hz / RATE * (pitch + .006 * flutter)
        tone = sum(amplitude * math.sin(n * phase + .23 * n * (n - 1)) * pressure ** (.14 * n)
                   for n, amplitude in enumerate(harmonics, 1))
        dry.append(tone * pressure * (1 + .13 * flutter))

    # Short, decaying reflections let the bright harmonics blend into the tail.
    taps = [(round(ms * RATE / 1000), gain) for ms, gain in
            ((19, .14), (37, .10), (58, -.075), (83, .055), (119, .035))]
    wet = [value + sum(g * dry[i - d] for d, g in taps if i >= d)
           for i, value in enumerate(dry)]
    level = math.sqrt(sum(v*v for v in wet[RATE//10:RATE//4]) / (RATE//4 - RATE//10))
    for i, value in enumerate(wet):
        # Ramp the last quiet samples to digital silence before the amplifier mutes.
        fade = min(1.0, (len(wet) - 1 - i) / (.075 * RATE))
        wet[i] = round(value * fade * 1770 / level)
    return wet


def main():
    # The reference high note has a strong octave; the low bell favours harmonics 2 and 3.
    high = note(660, [1, .86, .20, .16, .10, .05, .025, .03], .39, .54, 660)
    low = note(370, [.44, .68, 1, .35, .16, .15, .12, .075, .08, .05], .48, .65, 370)
    onset = round(.47 * RATE)
    frames = bytearray()
    # Down moves left to right. The players swap the channels for Up.
    for i in range(max(len(high), onset + len(low)) + 1024):
        left = high[i] if i < len(high) else 0
        right = low[i-onset] if 0 <= i-onset < len(low) else 0
        frames.extend(struct.pack('<hh', left, right))
    with wave.open(str(OUT), 'wb') as sound:
        sound.setparams((2, 2, RATE, 0, 'NONE', 'not compressed'))
        sound.writeframes(frames)


if __name__ == '__main__':
    main()
