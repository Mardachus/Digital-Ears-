"""Digital Ears classical exam — Lumen, from Rebecca's scoring idea.
python3 scripts/classical.py [solo.musicxml] [--bpm 60] [--json] [--check]
Python 3.9+, Node 20+. No network, recordings, or third-party packages.
Default: J.S. Bach BWV 1007 Prelude bars 1–2, pitch/rhythm transcription
after Alfred Dörffel, Bach-Gesellschaft Ausgabe 27.1 (1879), p.57.
https://symphonyatlas.com/work/bach-cello-suite-no-1-bwv-1007/score
Use only cleared, uncompressed concert-pitch single-line scores in
written order. Explicit accidentals via alter. Fixed quarter BPM, equal
temperament, synthetic detached tones. No expressive performance grading.
--check pins the default regression floor. --json includes note diagnostics.
"""
# SPDX-License-Identifier: AGPL-3.0-or-later
import argparse
import json
import math
from pathlib import Path
import statistics
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ENGINE = """
import {createAnalyzer, onsets, tempo, FRAME} from './assets/ears-core.js';
import fs from 'node:fs';
const sr=44100, hop=256;
const pcm=new Float32Array(Uint8Array.from(fs.readFileSync(0)).buffer);
const a=createAnalyzer(sr,{hop,voice:true});
for(let i=0;i<pcm.length;i+=32768) a.push(pcm.subarray(i,i+32768));
const center=FRAME/(2*a.sr);
console.log(JSON.stringify({
  frames:a.frames.filter(f=>f.clarity>0.6 && f.f0>0).map(f=>[f.t+center,f.f0]),
  attacks:onsets(a.frames,a.sr,hop).map(t=>t+center),
  tempo:tempo(a.frames,a.sr,hop).bpm
}));
"""


def bach():
    score = ET.Element('score-partwise', version='4.0')
    parts = ET.SubElement(score, 'part-list')
    ET.SubElement(ET.SubElement(parts, 'score-part', id='P1'), 'part-name').text = 'Cello'
    part = ET.SubElement(score, 'part', id='P1')
    for bar, pattern in enumerate(('G2 D3 B3 A3 B3 D3 B3 D3',
                                   'G2 E3 C4 B3 C4 E3 C4 E3'), 1):
        measure = ET.SubElement(part, 'measure', number=str(bar))
        if bar == 1:
            ET.SubElement(ET.SubElement(measure, 'attributes'), 'divisions').text = '4'
        for step, octave in pattern.split() * 2:
            note = ET.SubElement(measure, 'note')
            pitch = ET.SubElement(note, 'pitch')
            ET.SubElement(pitch, 'step').text = step
            ET.SubElement(pitch, 'octave').text = octave
            ET.SubElement(note, 'duration').text = '1'
            ET.SubElement(note, 'type').text = '16th'
    return score


def read(score, bpm):
    for tag in 'backup forward chord grace tie tied transpose repeat unpitched cue'.split():
        if score.find('.//' + tag) is not None:
            raise ValueError('Unsupported notation: ' + tag)
    part, = score.findall('part')
    notes, divisions, t = [], None, 0.4
    for bar in part.findall('measure'):
        for n in bar:
            if n.tag == 'attributes' and n.find('divisions') is not None:
                divisions = int(n.findtext('divisions'))
            if n.tag != 'note':
                continue
            if not divisions or divisions < 0:
                raise ValueError('Missing or invalid divisions')
            d = int(n.findtext('duration')) * 60 / (bpm * divisions)
            if d <= 0 or t+d > 120:
                raise ValueError('Use positive durations and excerpts under 119 seconds')
            if n.find('rest') is None:
                p = n.find('pitch')
                midi = (12*(int(p.findtext('octave'))+1) +
                        'C D EF G A B'.index(p.findtext('step')) + int(p.findtext('alter','0')))
                hz = 440 * 2**((midi-69)/12)
                if not 70 <= hz <= 500 or d < .14:
                    raise ValueError('Use 70–500 Hz and notes >=140 ms for this detector')
                notes.append((bar.get('number'), t, d, midi))
            t += d
    if not notes:
        raise ValueError('No pitched notes')
    return notes


def listen(notes):
    from array import array
    sr = 44100
    pcm = array('f', [0]) * math.ceil((sum(notes[-1][1:3])+.4)*sr)
    for _, start, duration, midi in notes:
        omega = math.tau*440*2**((midi-69)/12)/sr
        length = round(.88*duration*sr)
        base = round(start*sr)
        for i in range(length):
            x = omega*i
            pcm[base+i] = .55*min(1,i/220,(length-i)/440)*(
                math.sin(x)+.28*math.sin(2*x)+.12*math.sin(3*x))
    return json.loads(subprocess.check_output(
        ['node','--input-type=module','-e',ENGINE], input=pcm.tobytes(),cwd=ROOT))


def grade(notes, heard):
    attacks = heard['attacks'].copy()
    rows = []
    for bar,t,d,midi in notes:
        # Non-overlapping 60 ms windows, each attack consumed at most once.
        a = min(attacks, key=lambda x:abs(x-t), default=math.inf)
        delta = None
        if abs(a-t) <= .060:
            attacks.remove(a)
            delta = round(1000*(a-t),2)
        pitches = [f for time,f in heard['frames'] if t+.2*d <= time <= t+.7*d]
        cents = None
        if pitches:
            cents = 100*(69+12*math.log2(statistics.median(pitches)/440)-midi)
        rows.append(dict(bar=bar,seconds=t,midi=midi,attack_ms=delta,
                         cents=None if cents is None else round(cents,2),
                         pitch_ok=cents is not None and abs(cents)<50))
    hits = sum(r['attack_ms'] is not None for r in rows)
    return dict(notes=len(rows),pitch_hits=sum(r['pitch_ok'] for r in rows),
                attack_hits=hits,missed=len(rows)-hits,extra=len(attacks),
                joint_hits=sum(r['pitch_ok'] and r['attack_ms'] is not None for r in rows),
                detected_bpm=heard['tempo'],extra_seconds=attacks,detail=rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file',nargs='?')
    parser.add_argument('--bpm',type=float,default=60)
    parser.add_argument('--json',action='store_true')
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    if not 1 <= args.bpm <= 300 or (args.check and (args.file or args.bpm != 60)):
        parser.error('BPM must be 1–300. --check requires default fixture and tempo.')
    notes = read(ET.parse(args.file).getroot() if args.file else bach(),args.bpm)
    report = grade(notes,listen(notes))
    report.update(score=args.file or 'BWV 1007, Prelude mm.1–2',quarter_bpm=args.bpm)
    print(json.dumps(report if args.json else {k:v for k,v in report.items()
                     if k not in ('detail','extra_seconds')},indent=2))
    if args.check and (report['pitch_hits'] < 32 or report['joint_hits'] < 25 or report['extra'] > 8):
        raise SystemExit('Classical regression')
    if args.check:
        # Grade independent observations with one wrong pitch, missing
        # second attack, and a duplicate first attack.
        fake = dict(frames=[(.5,110),(.75,146.83)],attacks=[.4,.41],tempo=60)
        trial = grade(notes[:2],fake)
        if [trial[k] for k in ('pitch_hits','attack_hits','extra','missed','joint_hits')] != [1,1,1,1,0]:
            raise SystemExit('Scorer failed negative control')
