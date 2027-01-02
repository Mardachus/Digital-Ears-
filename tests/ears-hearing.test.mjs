// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Mardachus and Aurelian
import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnalyzer,createListener,analyzeSamples,feltOf,dials,DIALS,stereoSummary,paintSpectrogram,songPacket,BANDS,SURPRISE_STRIP,EARS_STRIP} from '../assets/ears-core.js';

const SR=44100;
let seed=3;const rnd=()=>((seed=seed*16807%2147483647)/2147483647)*2-1;
const tone=(hz,sec,amp=0.3)=>Float32Array.from({length:Math.round(sec*SR)},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/SR));
const feltAt=(samples,tune)=>{const a=createAnalyzer(SR,{tune});a.push(samples);const f=a.frames.slice(10);return f.reduce((s,x)=>s+x.felt,0)/f.length;};

// A kick-and-chord groove at 120 BPM. stops: [from,to] seconds where the beat holds its breath.
function groove(seconds,{stops=[],jumpAt=Infinity,jump=4}={}){
  const out=new Float32Array(seconds*SR);
  for(let i=0;i<out.length;i++){
    const t=i/SR,b=t%0.5,held=stops.some(([a,z])=>t>=a&&t<z),g=t>=jumpAt?jump:1;
    let x=0.05*(Math.sin(2*Math.PI*261.6*t)+Math.sin(2*Math.PI*329.6*t)+Math.sin(2*Math.PI*392*t));
    if(!held)x+=Math.sin(2*Math.PI*(50+80*Math.exp(-b*30))*b)*Math.exp(-b*8)*0.5+rnd()*Math.exp(-((t+0.25)%0.5)*60)*0.1;
    out[i]=x*0.5*g;
  }
  return out;
}

test('the ear: a 1 kHz tone feels louder than a 60 Hz one at the same meter reading, and a loud room evens it out',()=>{
  const quietRoom={level:65},loudRoom={level:100};
  const mid=feltAt(tone(1000,2),quietRoom),bass=feltAt(tone(60,2),quietRoom);
  assert.ok(mid>bass*3,'bass feels much softer in a quiet room ('+mid.toFixed(2)+' vs '+bass.toFixed(2)+')');
  const ratioLoud=feltAt(tone(1000,2),loudRoom)/feltAt(tone(60,2),loudRoom);
  assert.ok(ratioLoud<mid/bass,'in a loud room the bass catches up');
});

test('hair cells: ten more phons feels about twice as loud at the human squeeze, ten times with no squeeze',()=>{
  assert.ok(Math.abs(feltOf(70)/feltOf(60)-2)<0.01);
  assert.ok(Math.abs(feltOf(70,1)/feltOf(60,1)-10)<0.01);
  assert.equal(feltOf(40),1);assert.ok(feltOf(20)<0.2);
});

test('expectation: a steady groove settles into "as expected", and a skipped bar reads as a held breath',()=>{
  const r=analyzeSamples(groove(40,{stops:[[24,26]]}),SR);
  const settled=r.slices.filter(s=>s.t0>=12&&s.t1<=23);
  assert.ok(settled.every(s=>s.surprise<0.3),'nothing surprising once the groove is learned: '+settled.map(s=>s.surprise.toFixed(2)));
  const m=r.moments.find(m=>m.surprised&&m.t>=23.5&&m.t<=27);
  assert.ok(m,'the skipped bar is felt: '+r.moments.map(x=>x.t.toFixed(1)+' '+x.text).join(' | '));
  assert.match(m.text,/held breath|falls away|quiet/);
});

test('expectation: a sudden jump after a long steady stretch is a jolt, and the dial decides how big counts',()=>{
  const samples=groove(40,{jumpAt:28,jump:3});
  const r=analyzeSamples(samples,SR);
  const m=r.moments.find(m=>m.surprised&&Math.abs(m.t-28)<=3);
  assert.ok(m,'the jump surprises: '+r.moments.map(x=>x.t.toFixed(1)+' '+x.text).join(' | '));
  const strict=analyzeSamples(samples,SR,{tune:{expect:0.99,energy:0.3,beat:0.3,sound:0.3,harmony:0.3}});
  assert.ok(!strict.moments.some(m=>m.surprised),'turned right down, it lets it pass');
});

test('two ears: left, centre, wide, and which ear hears first',()=>{
  const n=2*SR,mono=tone(440,2),left=Float32Array.from(mono),right=Float32Array.from(mono,x=>x*0.3);
  const lean=createAnalyzer(SR);lean.push(left,right);
  const fl=lean.frames.slice(5);
  assert.ok(fl.every(f=>f.pan<-0.3),'a sound louder in the left ear leans left');
  const centre=createAnalyzer(SR);centre.push(mono,mono);
  assert.ok(centre.frames.slice(5).every(f=>Math.abs(f.pan)<0.02&&f.width<0.01),'the same in both ears is centred and narrow');
  const a=Float32Array.from({length:n},()=>rnd()*0.2),b=Float32Array.from({length:n},()=>rnd()*0.2);
  const wide=createAnalyzer(SR);wide.push(a,b);
  assert.ok(wide.frames.slice(5).every(f=>f.width>0.4),'different sound in each ear is wide');
  // Low rumble that reaches the right ear half a millisecond late: a sound off to the left.
  let y=0;const low=Float32Array.from({length:n},()=>(y=0.97*y+0.03*rnd()));
  const lag=Math.round(0.0005*SR),late=Float32Array.from({length:n},(_,i)=>i>=lag?low[i-lag]:0);
  const timing=createAnalyzer(SR);timing.push(low,late);
  const itd=timing.frames.slice(5).map(f=>f.itd).sort((p,q)=>p-q)[Math.floor(timing.frames.length/2)];
  assert.ok(itd>0.3&&itd<0.7,'left hears it first by about half a millisecond ('+itd.toFixed(2)+' ms)');
  const mono2=createAnalyzer(SR,{tune:{stereo:false}});mono2.push(left,right);
  assert.equal(mono2.frames[5].pan,undefined,'the two-ears dial off means one ear');
});

test('two ears in the song: it opens out wide, the summary says so, and the picture grows a strip for it',()=>{
  const g=groove(40),L=new Float32Array(g.length),R=new Float32Array(g.length);
  for(let i=0;i<g.length;i++){const t=i/SR,amb=t>=16?rnd()*0.15:0;L[i]=g[i]+amb;R[i]=g[i]-amb;}
  const r=analyzeSamples(L,SR,{right:R});
  assert.ok(r.moments.some(m=>m.kind==='wide'&&Math.abs(m.t-16)<=4),'opens out at 0:16: '+r.moments.map(m=>m.t+' '+m.kind).join(', '));
  assert.match(stereoSummary(r.slices),/^Two ears: overall .*Widest around 0:(1[6-9]|[23]\d)/);
  const img=paintSpectrogram(r.frames,{width:400});
  assert.equal(img.height,BANDS+36+SURPRISE_STRIP+EARS_STRIP);assert.ok(img.two);
  const text=songPacket(r,{title:'Test'});
  assert.match(text,/two ears/);assert.match(text,/Two ears:/);
  const mono=analyzeSamples(g,SR);
  assert.doesNotMatch(songPacket(mono,{}),/Two ears:/,'a mono file says nothing about two ears');
});

test('dials: only known dials with the right kind of value get through',()=>{
  const d=dials({level:70,stereo:'yes',bogus:1,beat:2});
  assert.equal(d.level,70);assert.equal(d.stereo,DIALS.stereo);assert.equal(d.beat,2);assert.ok(!('bogus' in d));
});

test('the key finder listens to the bass, so a song in F is heard in F, not on its fifth',async()=>{
  const {analyzeSamples}=await import('../assets/ears-core.js');
  const SR=22050,hz=n=>440*2**((n-69)/12),out=new Float32Array(48*SR);
  // I–IV–I–V–I in F major, each chord a bar of 2 s, with a bass on the root and bright, overtone-rich chords.
  const prog=[[53,[65,69,72]],[58,[65,70,74]],[53,[65,69,72]],[60,[64,67,72]],[53,[65,69,72]],[58,[65,70,74]],[60,[64,67,70]],[53,[65,69,72]]];
  for(let i=0;i<out.length;i++){const t=i/SR,[bass,ch]=prog[Math.floor(t/2)%prog.length];let x=0.35*Math.sin(2*Math.PI*hz(bass-12)*t);
    for(const n of ch)for(let h=1;h<=6;h++)x+=0.12/h*Math.sin(2*Math.PI*hz(n)*h*t);out[i]=x*0.5;}
  const r=analyzeSamples(out,SR);
  assert.equal(r.key.name,'F major');
});

test('the parts inside the whole: drums, bass and held chords are heard apart, and their coming and going is noticed',async()=>{
  const {analyzeSamples,partsWord,partsSummary}=await import('../assets/ears-core.js');
  const {song}=await import('./ears-synth.mjs');
  const SR=44100,r=analyzeSamples(song(SR),SR);
  const at=t=>r.slices.find(s=>s.t0<=t&&s.t1>t).parts;
  assert.ok(!at(4).drums&&!at(4).bass,'the soft intro has no drums and no bass');
  assert.ok(at(4).held,'the intro is held chords');
  assert.ok(at(26).drums&&at(26).kick,'after the drop there are drums with a kick');
  assert.ok(at(26).bass&&at(26).bassNote===0,'and a bass on C: '+partsWord(at(26)));
  assert.ok(at(60).bass&&at(60).bassNote===2,'after the key change the bass sits on D');
  assert.ok(r.moments.some(m=>m.kind==='parts'&&/drums come in/.test(m.text)&&m.t>=12&&m.t<=24),'the drums coming in is noticed: '+r.moments.map(m=>m.t+' '+m.text).join(' | '));
  assert.match(partsSummary(r.slices),/drums most of the way|drums in parts/);
});
