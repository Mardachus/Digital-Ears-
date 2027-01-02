// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Mardachus and Aurelian
import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnalyzer,hearKind,phrases,phrasesInRoom,roomFloor,roomWords} from '../assets/ears-core.js';
import {song} from './ears-synth.mjs';

// Speech-like test sound: syllables of 0.1 to 0.3 s whose pitch glides, short consonant hisses between,
// and a pause every few words. Sine waves and noise only.
function talker({sr=24000,seconds=20,f0=200,seed=3}={}){
  const out=new Float32Array(Math.round(seconds*sr));let s=seed;const r=()=>((s=s*16807%2147483647)/2147483647);
  let t=0.3,ph=0,n=0;const F=[[700,110],[1200,120],[2600,160]];
  while(t<seconds-0.5){
    const len=0.07+r()*r()*0.4,a=f0*2**((r()-0.5)*0.5),b=a*2**((r()-0.5)*0.5),i0=Math.round(t*sr),i1=Math.min(out.length,Math.round((t+len)*sr)),shift=(r()-0.5)*500;
    for(let i=i0;i<i1;i++){const u=(i-i0)/(i1-i0),f=a+(b-a)*u,env=Math.sin(Math.PI*u);ph+=2*Math.PI*f/sr;let x=0;
      for(let h=1;h*f<5000;h++){const hf=h*f;let g=0;F.forEach(([fc,bw],j)=>{g+=1/(1+((hf-(fc+(j===0?shift*0.4:j===1?shift:0)))/bw)**2);});x+=Math.sin(ph*h)*(0.1+g)/h;}
      out[i]=x*env*0.12;}
    t+=len;
    if(r()<0.4){const c=Math.round((0.03+r()*0.04)*sr),j0=Math.round(t*sr);for(let i=j0;i<Math.min(out.length,j0+c);i++)out[i]+=(r()*2-1)*0.03*Math.sin(Math.PI*(i-j0)/c);t+=c/sr;}
    t+=0.01+r()*r()*0.2;
    if(++n%(4+Math.floor(r()*6))===0)t+=0.4+r()*0.6;
  }
  return out;
}

// A fan: steady noise, darker than white, with a slow small wobble. Made from noise, no recordings.
function fan(n,sr,{seed=9}={}){let s=seed;const r=()=>((s=s*16807%2147483647)/2147483647)*2-1;const out=new Float32Array(n);let a=0,b=0;
  for(let i=0;i<n;i++){a+=0.08*(r()-a);b+=0.5*(r()-b);out[i]=(a*2.2+b*0.6)*(1+0.05*Math.sin(2*Math.PI*0.3*i/sr));}return out;}
const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
function mix(voice,noise,snr){const loud=[...voice].map(Math.abs).sort((p,q)=>q-p).slice(0,Math.round(voice.length*0.4));
  const vr=Math.sqrt(loud.reduce((s,v)=>s+v*v,0)/loud.length),nr=rms(noise),k=nr*10**(snr/20)/vr;return voice.map((v,i)=>v*k+noise[i]);}
const hear=(x,sr)=>{const a=createAnalyzer(sr,{hop:256,voice:true});for(let i=0;i<x.length;i+=4096)a.push(x.subarray(i,i+4096));return a;};

test('talking reads as talking, clean and over a fan, and a soft voice still splits into phrases',()=>{
  const sr=24000,v=talker({sr,seconds:20,seed:3}),f=fan(v.length,sr);
  {const a=hear(v,sr);assert.equal(hearKind(a.frames,{sr:a.sr,hop:a.hop}).kind,'talking','clean');}
  for(const snr of [6,0,-6]){
    const a=hear(mix(v,f,snr),sr),k=hearKind(a.frames,{sr:a.sr,hop:a.hop});
    assert.equal(k.kind,'talking','voice '+snr+' dB against the fan');
    assert.ok(k.background?.steady,'the fan is named as a steady background');
    const n=phrasesInRoom(a.frames,{sr:a.sr}).length;
    assert.ok(n>=6,'phrases found above the fan at '+snr+' dB: '+n);
  }
  // The old gate, set from overall loudness, loses a soft voice inside the fan.
  const soft=hear(mix(v,f,-6),sr);
  assert.ok(phrases(soft.frames).length<phrasesInRoom(soft.frames,{sr:soft.sr}).length);
});

test('a fan alone is only the room, and music is music even with a fan under it',()=>{
  const sr=24000,f=fan(sr*20,sr),a=hear(f,sr),k=hearKind(a.frames,{sr:a.sr,hop:a.hop});
  assert.equal(k.kind,'room');assert.match(k.background.text,/steady/);
  const s=song(24000).subarray(20*24000,40*24000),m=hear(s,24000);
  assert.equal(hearKind(m.frames,{sr:m.sr,hop:m.hop}).kind,'music');
  const mf=hear(mix(s,fan(s.length,24000),10),24000);
  assert.equal(hearKind(mf.frames,{sr:mf.sr,hop:mf.hop}).kind,'music');
});

test('silence and a quiet room are not called a fan',()=>{
  const sr=24000,q=new Float32Array(sr*10).map((_,i)=>0.0004*Math.sin(i*1.3)),a=hear(q,sr);
  const w=roomWords(roomFloor(a.frames,{sr:a.sr}),a.frames);assert.equal(w.steady,false);
});
