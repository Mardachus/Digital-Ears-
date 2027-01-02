// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Mardachus and Aurelian
// The audiology round (Jan 2): each check has an answer known exactly. The full hearing clinic is tests/ears-clinic.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../assets/ears-core.js';
const SR=44100;
let seed=5;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32*2-1;};
const tone=(f,sec,a=0.1,sr=SR)=>Float32Array.from({length:Math.round(sr*sec)},(_,i)=>a*Math.sin(2*Math.PI*f*i/sr));
const harm=(f0,sec=0.5)=>{const x=new Float32Array(SR*sec);for(let k=1;k<=5;k++)for(let i=0;i<x.length;i++)x[i]+=0.1/k*Math.sin(2*Math.PI*f0*k*i/SR);return x;};
const frames=(x,o={})=>{const a=E.createAnalyzer(SR,o);a.push(x);return a.frames;};
const med=a=>{const s=[...a].sort((p,q)=>p-q);return s[s.length>>1];};

test('K-weighting matches the BS.1770 table at 48 kHz, and a full-scale 997 Hz tone reads -3.01 LUFS',()=>{
  const [s1,s2]=E.kWeightingFor(48000);
  for(const [got,want] of [[s1.b0,1.53512485958697],[s1.b1,-2.69169618940638],[s1.b2,1.19839281085285],[s1.a1,-1.69065929318241],[s1.a2,0.73248077421585],[s2.a1,-1.99004745483398],[s2.a2,0.99007225036621]])
    assert.ok(Math.abs(got-want)<1e-6,got+' vs '+want);
  assert.ok(Math.abs(E.lufs(tone(997,5,1,48000),48000).integrated+3.01)<0.05);
});
test('no ghost tones: a 16 kHz tone leaves the picture clean and shows up as air',()=>{
  const f=frames(tone(16000,1)).slice(3,-3),top=Math.max(...f.map(x=>Math.max(...x.bands)));
  const ref=Math.max(...frames(tone(1000,1)).slice(3,-3).map(x=>Math.max(...x.bands)));
  assert.ok(ref-top>=40,'ghost only '+(ref-top).toFixed(1)+' dB down');
  assert.ok(f.every(x=>x.air>-40),'air heard');
});
test('sung pitch from a bass E to a soprano top C, no octave slips',()=>{
  for(const f0 of [82,196,523,784,1047]){const v=frames(harm(f0),{hop:256,voice:true}).slice(4,-4).filter(f=>f.f0>0).map(f=>f.f0);
    assert.ok(Math.abs(1200*Math.log2(med(v)/f0))<10,f0+' read as '+med(v));}
});
test('a 6 ms gap in noise is heard, and a click is placed within a millisecond or two',()=>{
  const x=Float32Array.from({length:SR*2},()=>0.2*rnd());for(let i=SR;i<SR+Math.round(0.006*SR);i++)x[i]=0;
  assert.ok(E.gaps(frames(x,{hop:256})).some(g=>Math.abs(g.t-1)<0.02));
  const sr=22050,y=new Float32Array(sr*8),clicks=[];for(let t=0.5;t<7.5;t+=0.5){clicks.push(t);const s=Math.round(t*sr);for(let i=0;i<0.03*sr;i++)y[s+i]+=0.6*Math.sin(2*Math.PI*1200*i/sr)*Math.exp(-i/sr*150);}
  const on=E.analyzeSamples(y,sr).onsets,err=clicks.slice(1).map(c=>Math.min(...on.map(t=>Math.abs(t-c))));
  assert.ok(med(err)<0.003,'median '+(med(err)*1000).toFixed(1)+' ms');
});
test('ISO 226: tones at the same phon feel about the same, and a wide sound feels louder than a narrow one',()=>{
  const felt=x=>{const f=frames(x).slice(12);return f.reduce((s,z)=>s+z.felt,0)/f.length;};
  const at=f=>felt(tone(f,1.5,Math.SQRT2*10**((E.splOfPhon(60,f)-E.DIALS.level)/20)));
  const v=[125,1000,4000].map(at);assert.ok(20*Math.log10(Math.max(...v)/Math.min(...v))<3);
  const band=bw=>{const n=SR*1.5,x=new Float32Array(n),k=Math.max(1,Math.round(bw/10));for(let j=0;j<k;j++){const f=1000-bw/2+bw*(j+0.5)/k,ph=rnd()*6;for(let i=0;i<n;i++)x[i]+=Math.sin(2*Math.PI*f*i/SR+ph);}let p=0;for(const s of x)p+=s*s;const g=0.05/Math.sqrt(p/n);return x.map(s=>s*g);};
  assert.ok(felt(band(3000))/felt(band(50))>1.3);
});
test('masking: a quiet tone just above a loud one is hidden, the same tone just below it is not',()=>{
  const mix=(a,b,drop)=>{const x=tone(a,1),y=tone(b,1,0.1*10**(-drop/20));return x.map((s,i)=>s+y[i]);};
  assert.equal(E.audible(frames(mix(1000,1250,10))[10],1250),true);
  assert.equal(E.audible(frames(mix(1000,1250,40))[10],1250),false);
  assert.equal(E.audible(frames(mix(1250,1000,30))[10],1000),true);
});
test('two ears: half a millisecond is read as half a millisecond, on the right side',()=>{
  const n=SR,src=Float32Array.from({length:n},()=>0.1*rnd()),d=Math.round(0.0005*SR);
  const L=Float32Array.from(src),R=Float32Array.from({length:n},(_,i)=>i>=d?src[i-d]:0);
  const a=E.createAnalyzer(SR);a.push(L,R);const itd=med(a.frames.slice(3,-3).map(f=>f.itd));
  assert.ok(itd>0.4&&itd<0.6,'left first by '+itd.toFixed(2)+' ms');
});
test('room echo: a hall-like 1.2 s fade is measured close to 1.2 s',()=>{
  const n=SR*12,x=new Float32Array(n);for(let s=0.5;s<11;s+=2.5){const a=Math.round(s*SR);for(let i=0;i<0.4*SR;i++)x[a+i]=0.2*rnd();for(let i=0;i<1.44*SR&&a+0.4*SR+i<n;i++)x[a+Math.round(0.4*SR)+i]=0.2*rnd()*10**(-3*i/SR/1.2);}
  for(let i=0;i<n;i++)x[i]+=0.0002*rnd();
  const a=E.createAnalyzer(SR,{hop:256,voice:true});a.push(x);const r=E.roomEcho(a.frames,{sr:a.sr,hop:256});
  assert.ok(Math.abs(r.rt60-1.2)<0.2,'read '+r.rt60);assert.match(r.text,/echoing/);
});
