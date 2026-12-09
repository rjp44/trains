"""Convert a supplied bus recording into the WAV shared by the tablet and web player."""
import argparse
from pathlib import Path
import subprocess
import wave

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("recording", type=Path)
args = parser.parse_args()
rate = 16000
pcm = subprocess.check_output([
    "ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(args.recording),
    "-map", "0:a:0", "-ac", "1", "-ar", str(rate), "-f", "s16le", "pipe:1",
])
# Write a canonical 44-byte header so the firmware can stream from flash.
output = Path(__file__).resolve().parents[1] / "web/panel/bus-alert.wav"
with wave.open(str(output), "wb") as wav:
    wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
    wav.writeframes(pcm)
