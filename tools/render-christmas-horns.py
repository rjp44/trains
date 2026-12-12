"""Turn the panel's clean left/right horn blasts into a small sample instrument."""
from array import array
from pathlib import Path
import math, wave

root = Path(__file__).resolve().parents[1]
source = root / 'web/panel/train-horn.wav'
with wave.open(str(source)) as wav:
    rate = wav.getframerate()
    assert (rate, wav.getnchannels(), wav.getsampwidth()) == (16000, 2, 2)
    pcm = array('h', wav.readframes(wav.getnframes()))
high = pcm[::2]
low = pcm[1::2][round(.47 * rate):]

def interp(samples, p):
    i = int(p)
    if i + 1 >= len(samples):
        return 0
    f = p - i
    return samples[i] * (1-f) + samples[i+1] * f

def bell(samples, base, release, midi, seconds, sag):
    # The attack, valve closure and reflections all come from the real asset.
    # Stay in its sounding section for long notes. Align joins in whole reed
    # cycles and crossfade to the recorded release before each note ends.
    step = (440 * 2 ** ((midi - 69)/12)) / base
    period = rate / base
    valve = round(seconds * rate)
    loop_length = 4 * period
    loop_end = rate * .30
    close = round(release * rate)
    tail = round(.30 * rate)
    pos = 0
    values = []
    def body(p):
        if p < loop_end:
            return interp(samples, p)
        return interp(samples, loop_end - loop_length + (p-loop_end) % loop_length)
    for i in range(valve + tail):
        if i == valve:
            p = pos if pos < loop_end else loop_end - loop_length + (pos-loop_end) % loop_length
            release_pos = p + round((close-p) / period) * period
            tail_pos = release_pos
        if i < valve:
            value = body(pos)
        else:
            elapsed = i-valve
            w = min(1, elapsed/(.018*rate))
            value = (1-w)*body(pos) + w*interp(samples, tail_pos)
            value *= min(1, (tail-1-elapsed)/(.055*rate))
            # A slightly uneven loss of pressure as the valve seats. Only
            # selected releases drift, leaving the attack and melody intact.
            t = elapsed/rate
            cents = sag * (1-math.exp(-t/.060)) * (1+.12*math.sin(2*math.pi*7*t))
            tail_pos += step * 2**(cents/1200)
        values.append(value)
        pos += step
    return values

def phrase(out, score, bpm, bright, releases):
    beat = 60/bpm
    samples, base, release = (high,660,.39) if bright else (low,370,.48)
    dur = sum(length for _,length in score)*beat
    n = int((dur+.42)*rate)
    channels = [[0.0]*n for _ in range(2)]
    beats = 0
    for j,(midi,length) in enumerate(score):
        hold = length*beat*(.69 if bright else .76)
        start = round((.055+beats*beat)*rate)
        values = bell(samples,base,release,midi,hold,releases.get(j,0))
        pan = .22+.56*beats/(dur/beat)
        gain = 1 if beats % 4 == 0 else (.90 if j%2 else .95)
        for i,value in enumerate(values):
            if start+i >= n: break
            channels[0][start+i] += gain*math.cos(pan*math.pi/2)*value
            channels[1][start+i] += gain*math.sin(pan*math.pi/2)*value
        beats += length
    # Retain the modest level of the device alert. Trim only surplus silence.
    last = max(i for i in range(n) if max(abs(c[i]) for c in channels) > 1)
    frames = array('h',(round(c[i]) for i in range(min(last+int(rate*.07),n)) for c in channels))
    with wave.open(str(root/'public/data'/out),'wb') as wav:
        wav.setparams((2,2,rate,0,'NONE','not compressed')); wav.writeframes(frames.tobytes())
    print(out,round(len(frames)/2/rate,2),'seconds; peak',max(abs(x) for x in frames))

phrase('polar-express-jingle-bells.wav',
       [(76,1),(76,1),(76,2), (76,1),(76,1),(76,2),
        (76,1),(79,1),(72,1),(74,1),(76,4)],148,True,{2:-28,5:-17,8:-13,10:-38})
phrase('santa-enterprises-deck-the-halls.wav',
       [(69,1.5),(67,.5),(66,1),(64,1), (62,1),(64,1),(66,1),(62,1),
        (64,.5),(66,.5),(67,.5),(64,.5),(66,1),(64,1),
        (62,1),(61,1),(62,2)],130,False,{0:-24,4:-15,7:-28,12:-19,16:-35})

# Opening call from the title song by Alan Silvestri and Glen Ballard.
# Raise the vocal pickup an octave into the horn's range.
phrase('polar-express-theme.wav',
       [(69,.5),(70,.5), (72,1),(72,1),(72,1),(77,1), (70,1),(70,1),(70,2),
        (72,1),(72,1),(72,1),(77,1),(70,3)],228,True,{5:-19,8:-34,13:-28})
phrase('we-wish-you-a-merry-christmas.wav',
       [(67,1),(72,1),(72,.5),(74,.5),(72,.5),(71,.5),(69,1),(69,1),
        (69,1),(74,1),(74,.5),(76,.5),(74,.5),(72,.5),(71,1),(67,1.5)],
       145,True,{1:-13,6:-21,9:-14,15:-35})
phrase('joy-to-the-world.wav',
       [(79,1.5),(78,.5),(76,.75),(74,.25),(72,1.5),(71,.5),(69,1),(67,2),
        (74,1),(76,1),(76,1),(78,1),(78,1),(79,2)],130,False,{0:-18,4:-15,7:-28,13:-33})
phrase('happy-birthday.wav',
       [(67,.75),(67,.25),(69,1),(67,1),(72,1),(71,2),
        (67,.75),(67,.25),(69,1),(67,1),(74,1),(72,2),
        (67,.75),(67,.25),(79,1),(76,1),(72,1),(71,1),(69,2),
        (77,.75),(77,.25),(76,1),(72,1),(74,1),(72,2.5)],
       128,True,{3:-12,5:-24,11:-19,14:-26,18:-17,24:-38})
