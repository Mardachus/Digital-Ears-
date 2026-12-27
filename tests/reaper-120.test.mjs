// Lumen's REAPER calibration: a 120 BPM drum exercise with an exact answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {analyzeSamples} from '../assets/ears-core.js';

const dir=new URL('./fixtures/reaper-120bpm/',import.meta.url);
function readWav(name){
  const b=fs.readFileSync(new URL(name,dir));let o=12,sr=0,ch=1,bits=16,data=null;
  while(o<b.length-8){const id=b.toString('ascii',o,o+4),n=b.readUInt32LE(o+4);
    if(id==='fmt '){ch=b.readUInt16LE(o+10);sr=b.readUInt32LE(o+12);bits=b.readUInt16LE(o+22);}
    if(id==='data')data=b.subarray(o+8,o+8+n);o+=8+n+(n&1);}
  const step=bits/8,n=Math.floor(data.length/step/ch),x=new Float32Array(n);
  for(let i=0;i<n;i++){let s=0;for(let c=0;c<ch;c++){const p=(i*ch+c)*step;s+=bits===24?data.readIntLE(p,3)/8388608:data.readInt16LE(p)/32768;}x[i]=s/ch;}
  return {sr,x};
}
// Plain linear resampling is enough for a tempo check.
function resample(x,from,to){const n=Math.floor(x.length*to/from),y=new Float32Array(n);
  for(let i=0;i<n;i++){const t=i*from/to,k=Math.floor(t),f=t-k;y[i]=(x[k]||0)*(1-f)+(x[k+1]||0)*f;}return y;}

test('REAPER 120 BPM drum exercise reads 120 at 44.1, 48 and 16 kHz',()=>{
  const {sr,x}=readWav('Drums120.wav');
  for(const to of [44100,48000,16000]){
    const bpm=analyzeSamples(to===sr?x:resample(x,sr,to),to).tempo.bpm;
    assert.ok(Math.abs(bpm-120)<=1,to+' Hz read '+bpm);
  }
});
test('a crash cymbal on its own gives no tempo',()=>{
  const {sr,x}=readWav('Crash.wav');
  assert.equal(analyzeSamples(x,sr).tempo.bpm,0);
});
