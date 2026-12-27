// Lumen — independent click grids and sparse transients.
import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeSamples} from '../assets/ears-core.js';
function clicks(sr,bpm){
  const x=new Float32Array(sr*12);
  for(let i=.2;i<12;i+=60/bpm)
    for(let k=0;k<sr*.04;k++)x[Math.round(sr*i)+k]=Math.sin(2*Math.PI*400*k/sr)*Math.exp(-k/sr*110);
  return analyzeSamples(x,sr).tempo.bpm;
}
for(const sr of [16000,44100,48000])test('tempo grid at '+sr,()=>{
  for(const bpm of [72,83,97,110,120,131,145,160,181]){
    const got=clicks(sr,bpm);
    assert.ok(Math.abs(got-bpm)<=1,bpm+' measured '+got);
  }
  assert.equal(clicks(sr,15),0);
  assert.equal(analyzeSamples(new Float32Array(sr*10),sr).tempo.bpm,0);
});
