// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Mardachus and Aurelian
// Ears' hearing clinic: the tests an audiologist runs, with sounds whose answers are known exactly.
//   node tests/ears-clinic.mjs                 (report in words)
//   node tests/ears-clinic.mjs --json          (the same, as JSON)
//   EARS_KIT=path/to/listening-kit node tests/ears-clinic.mjs   (adds the tests that need real voices and music)
// It only measures. Run it before and after a change. Like an audiogram, a shift smaller than one step is wobble.
// Each line: what was tested, the human mark (where one exists), Ears' result, and pass or not yet.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as E from '../assets/ears-core.js';

const SR=44100;
const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[s.length>>1]:NaN;};
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:NaN;
let seed=11;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32*2-1;};
const noise=(n,a=0.1)=>{const x=new Float32Array(n);for(let i=0;i<n;i++)x[i]=a*rnd();return x;};
const tone=(f,sec,a=0.1,sr=SR)=>{const x=new Float32Array(Math.round(sr*sec));for(let i=0;i<x.length;i++)x[i]=a*Math.sin(2*Math.PI*f*i/sr);return x;};
const harm=(f0,ks,sec=0.5,sr=SR)=>{const x=new Float32Array(Math.round(sr*sec));for(const k of ks)for(let i=0;i<x.length;i++)x[i]+=0.1/k*Math.sin(2*Math.PI*f0*k*i/sr);return x;};
const frames=(x,o={},sr=SR)=>{const a=E.createAnalyzer(sr,o);a.push(x);return a;};
const has=name=>typeof E[name]==='function';
const out=[];
function line(test,{human='',ears,pass,note=''}){out.push({test,human,ears,pass,note});}

// ---- 1. Audiogram: where each tone lands, and no ghosts from above the range ----
{
  const B=E.BANDS;const a0=frames(tone(1000,1));const sr=a0.sr,nyq=Math.min(sr/2,11000);
  const centre=b=>40*Math.pow(nyq/40,(b+0.5)/B);
  const peak=a=>{const avg=new Float64Array(B);for(const x of a.frames.slice(3,-3))for(let b=0;b<B;b++)avg[b]+=10**(x.bands[b]/10)/a.frames.length;let bb=0;for(let b=1;b<B;b++)if(avg[b]>avg[bb])bb=b;return {b:bb,db:10*Math.log10(avg[bb]+1e-30)};};
  const ref=peak(a0).db;let placed=0,tried=0;const ghosts=[];
  for(const f of [125,250,500,1000,2000,3000,4000,6000,8000,10000]){tried++;const p=peak(frames(tone(f,1)));if(Math.abs(Math.log(centre(p.b)/f))<0.06)placed++;}
  for(const f of [12000,14000,16000,18000]){const a=frames(tone(f,1)),p=peak(a),air=mean(a.frames.slice(3,-3).map(x=>x.air??-180));ghosts.push({f,ghost:Math.round(centre(p.b)),under:Math.round(ref-p.db),air:Math.round(air)});}
  line('Audiogram: tones 125 Hz to 10 kHz land where they should',{human:'every tone at its own place',ears:placed+' of '+tried,pass:placed===tried});
  const clean=ghosts.every(g=>g.under>=40);
  line('Audiogram: tones above 11 kHz make no ghost lower down',{human:'no ghost tones',ears:ghosts.map(g=>g.f/1000+' kHz '+(g.under>=40?'clean':'ghost at '+(g.ghost/1000).toFixed(1)+' kHz, '+g.under+' dB under')).join('; '),pass:clean});
  const airHeard=ghosts.filter(g=>g.f<=16000&&g.air>-60).length;
  line('Audiogram: hears the air above 11 kHz (12 to 16 kHz)',{human:'most adults hear to about 16 kHz',ears:airHeard+' of 3',pass:airHeard===3});
}

// ---- 2. Equal loudness (ISO 226): tones set to the same phon should feel the same ----
if(has('splOfPhon')){
  for(const phon of [40,60,80]){
    const felts=[];for(const f of [100,250,500,1000,2000,4000,8000]){const spl=E.splOfPhon(phon,f),dbfs=spl-E.DIALS.level,a=Math.SQRT2*10**(dbfs/20);
      const x=frames(tone(f,1.5,a));felts.push(mean(x.frames.slice(12).map(z=>z.felt)));}
    const spread=20*Math.log10(Math.max(...felts)/Math.min(...felts));
    line('Equal loudness at '+phon+' phon (100 Hz to 8 kHz)',{human:'all feel the same',ears:'felt spread '+spread.toFixed(1)+' dB',pass:spread<=3});
  }
}else line('Equal loudness (ISO 226)',{ears:'not built yet',pass:false});

// ---- 3. Loudness adds up across ear channels ----
{
  const bandNoise=(bw,sec=1.5)=>{const n=Math.round(SR*sec),x=new Float32Array(n);const k=Math.max(1,Math.round(bw/10));for(let j=0;j<k;j++){const f=1000-bw/2+bw*(j+0.5)/k,ph=rnd()*Math.PI;for(let i=0;i<n;i++)x[i]+=Math.sin(2*Math.PI*f*i/SR+ph);}let p=0;for(const v of x)p+=v*v;const g=0.05/Math.sqrt(p/n);for(let i=0;i<n;i++)x[i]*=g;return x;};
  const f=bw=>mean(frames(bandNoise(bw)).frames.slice(12).map(z=>z.felt));
  const narrow=f(50),wide=f(3000),ratio=wide/narrow;
  line('Loudness summation: same energy spread from 50 Hz wide to 3 kHz wide',{human:'the wide one feels louder',ears:'wide/narrow '+ratio.toFixed(2)+'x',pass:ratio>=1.3});
}

// ---- 4. Pitch clinic (bass to soprano), missing fundamental, fine steps ----
{
  const f0Of=x=>{const a=frames(x,{hop:256,voice:true});const v=a.frames.slice(4,-4).filter(f=>f.f0>0&&f.clarity>0.6).map(f=>f.f0);return v.length>3?med(v):0;};
  const notes=[65,82,110,147,196,262,330,440,523,659,784,880,1047];let right=0,slips=0;const bad=[];
  for(const f0 of notes){const g=f0Of(harm(f0,[1,2,3,4,5]));const c=g?1200*Math.log2(g/f0):NaN;if(Math.abs(c)<=10)right++;else{bad.push(f0+'→'+(g?Math.round(g):'none'));if(g&&Math.abs(Math.abs(c)-1200)<60)slips++;}}
  line('Pitch: sung-like notes 65 to 1047 Hz (bass to soprano) within 10 cents',{human:'about 0.2 to 0.5% (3 to 9 cents)',ears:right+' of '+notes.length+(bad.length?' (missed '+bad.join(', ')+')':''),pass:right===notes.length,note:slips?slips+' octave slips':''});
  const mf=[[200,[2,3,4,5,6]],[100,[3,4,5,6,7]],[150,[4,5,6,7,8]],[440,[2,3,4,5]]].map(([f0,ks])=>{const g=f0Of(harm(f0,ks));return Math.abs(1200*Math.log2((g||1)/f0))<=10;});
  line('Pitch: missing fundamental (overtones only)',{human:'the note is still heard',ears:mf.filter(Boolean).length+' of '+mf.length,pass:mf.every(Boolean)});
  const a=f0Of(harm(440,[1,2,3,4,5])),b=f0Of(harm(441,[1,2,3,4,5]));
  line('Pitch: 440 against 441 Hz (4 cents apart)',{human:'trained ears can just tell',ears:(1200*Math.log2(b/a)).toFixed(1)+' cents heard',pass:Math.abs(1200*Math.log2(b/a)-3.9)<1.5});
}

// ---- 5. Gaps in noise (GIN-style), found by a two-down-one-up staircase ----
{
  const heard=(g)=>{const x=noise(SR*2,0.2),s=SR,e=s+Math.round(g/1000*SR);for(let i=s;i<e;i++)x[i]=0;const a=frames(x,{hop:256});
    if(has('gaps'))return E.gaps(a.frames).some(q=>Math.abs(q.t-1)<0.06);
    const dbs=a.frames.map(f=>f.db);return med(dbs)-Math.min(...dbs)>=3;};
  // Levitt (1971): two right in a row -> shorter, one miss -> longer; the average of the turns is the threshold.
  let g=40,ok=0,dir=0;const turns=[];for(let i=0;i<40&&turns.length<8;i++){if(heard(g)){ok++;if(ok===2){ok=0;if(dir===1)turns.push(g);dir=-1;g=Math.max(1,g/1.41);}}else{ok=0;if(dir===-1)turns.push(g);dir=1;g=Math.min(200,g*1.41);}}
  const th=turns.length?Math.exp(mean(turns.slice(-6).map(Math.log))):g;
  line('Gaps in noise: shortest gap heard',{human:'about 4.5 ms (GIN), 3 ms (lab)',ears:th.toFixed(1)+' ms',pass:th<=10,note:'first goal 10 ms'});
}

// ---- 6. LUFS (ITU-R BS.1770) ----
if(has('lufs')){
  const x=tone(997,5,1,48000),r=E.lufs(x,48000),y=tone(997,5,0.1,48000),s=E.lufs(y,48000);
  line('LUFS: a full-scale 997 Hz tone reads -3.01',{human:'-3.01 LUFS (the standard)',ears:r.integrated.toFixed(2)+' and '+s.integrated.toFixed(2)+' at -20 dB',pass:Math.abs(r.integrated+3.01)<0.1&&Math.abs(s.integrated+23.01)<0.1});
}else line('LUFS (BS.1770)',{ears:'not built yet',pass:false});

// ---- 7. Masking: a quiet tone just above a loud one ----
if(has('audible')){
  const res=[];for(const drop of [10,20,30,40,50]){const x=tone(1000,1,0.1),y=tone(1250,1,0.1*10**(-drop/20));for(let i=0;i<x.length;i++)x[i]+=y[i];
    const a=frames(x),f=a.frames[10];res.push({drop,heard:E.audible(f,1250)});}
  const flips=res.filter((r,i)=>i&&r.heard!==res[i-1].heard).length,first=res.find(r=>!r.heard);
  line('Masking: 1250 Hz under a loud 1 kHz tone, lowered 10 dB at a time',{human:'heard at first, then hidden about 20 to 30 dB down',ears:first?'hidden from '+first.drop+' dB down':'always heard',pass:flips===1&&first&&first.drop>=20&&first.drop<=40});
  const b=frames((()=>{const x=tone(1250,1,0.1),y=tone(1000,1,0.1*10**(-30/20));for(let i=0;i<x.length;i++)x[i]+=y[i];return x;})()).frames[10];
  line('Masking reaches up more than down: 1 kHz 30 dB under a 1250 Hz tone',{human:'still heard (masking spreads upward)',ears:E.audible(b,1000)?'heard':'hidden',pass:E.audible(b,1000)});
}else line('Masking',{ears:'not built yet',pass:false});

// ---- 8. Two ears: level and timing differences ----
{
  const res=[];for(const [ild,itdMs] of [[0,0],[6,0],[-6,0],[0,0.5],[0,-0.5]]){const n=SR;const src=noise(n,0.1);const L=new Float32Array(n),R=new Float32Array(n),d=Math.round(itdMs/1000*SR);
    for(let i=0;i<n;i++){const j=i-Math.max(0,d),k=i-Math.max(0,-d);L[i]=(j>=0?src[j]:0)*10**(-Math.max(0,ild)/20);R[i]=(k>=0?src[k]:0)*10**(-Math.max(0,-ild)/20);}
    const a=E.createAnalyzer(SR);a.push(L,R);const fr=a.frames.slice(3,-3);res.push({ild,itdMs,pan:mean(fr.map(f=>f.pan)),itd:mean(fr.map(f=>f.itd))});}
  // ild>0: the left is turned down, so the sound sits right (pan>0). itdMs>0: the left hears it later (Ears' itd<0).
  const sideOk=res.every(r=>r.ild===0?true:Math.sign(r.pan)===Math.sign(r.ild));
  const timeOk=res.filter(r=>r.itdMs).every(r=>Math.abs(Math.abs(r.itd)-0.5)<0.15&&Math.sign(r.itd)===-Math.sign(r.itdMs));
  line('Two ears: louder side named (6 dB)',{human:'always',ears:sideOk?'right side every time':'wrong side',pass:sideOk});
  line('Two ears: half a millisecond early on one side',{human:'heard as off to that side (max 0.66 ms)',ears:res.filter(r=>r.itdMs).map(r=>r.itd.toFixed(2)+' ms').join(', '),pass:timeOk});
}

// ---- 9. Room echo: noise bursts with known fade times ----
if(has('roomEcho')){
  const errs=[];for(const rt of [0.4,0.8,1.2,2.0]){const n=SR*12,x=new Float32Array(n);
    for(let s=0.5;s<11;s+=2.5){const a=Math.round(s*SR);for(let i=0;i<0.4*SR;i++)x[a+i]=0.2*rnd();for(let i=0;i<rt*1.2*SR&&a+0.4*SR+i<n;i++)x[a+Math.round(0.4*SR)+i]=0.2*rnd()*10**(-3*i/SR/rt);}
    for(let i=0;i<n;i++)x[i]+=0.0002*rnd();
    const a=frames(x,{hop:256,voice:true}),r=E.roomEcho(a.frames,{sr:a.sr,hop:256});errs.push({rt,got:r.rt60});}
  const ok=errs.filter(e=>e.got&&Math.abs(e.got-e.rt)/e.rt<=0.25).length;
  line('Room echo: fade times 0.4 to 2 s',{human:'rooms told apart: dry, some echo, a hall',ears:errs.map(e=>e.rt+'→'+(e.got?e.got.toFixed(2):'?')).join(', ')+' s',pass:ok>=3});
}else line('Room echo',{ears:'not built yet',pass:false});

// ---- 10. Music answer sheets: tempo, beats, key ----
{
  const metro=(bpm,sr=22050,secs=30)=>{const x=new Float32Array(sr*secs),beat=60/bpm,clicks=[];let k=0;for(let t=0.05;t<secs-0.05;t+=beat,k++){clicks.push(t);const s=Math.round(t*sr),f=k%4?1200:2000,a=k%4?0.45:0.8;for(let i=0;i<0.03*sr&&s+i<x.length;i++)x[s+i]+=a*Math.sin(2*Math.PI*f*i/sr)*Math.exp(-i/sr*150);}return {x,clicks};};
  let acc1=0,acc2=0,n=0,beatHit=0,beatAll=0;
  for(let bpm=60;bpm<=200;bpm+=10){n++;const m=metro(bpm),r=E.analyzeSamples(m.x,22050);const e=r.tempo.bpm;if(Math.abs(e-bpm)<=0.04*bpm)acc1++;if([1,2,0.5,3,1/3].some(k=>Math.abs(e*k-bpm)<=0.04*bpm))acc2++;
    const on=r.onsets;for(const c of m.clicks){beatAll++;if(on.some(t=>Math.abs(t-c)<=0.07))beatHit++;}}
  line('Tempo: metronomes 60 to 200 BPM within 4% (Accuracy 1)',{human:'tappers get most of these',ears:acc1+' of '+n+' ('+acc2+' counting half or double)',pass:acc1>=13});
  line('Beats: clicks found within 70 ms',{human:'the field\'s standard window',ears:Math.round(100*beatHit/beatAll)+'%',pass:beatHit/beatAll>=0.9});
  // Key: I-IV-V-I chord loops in all 24 keys.
  const PC=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];let keyRight=0;
  for(const mode of ['major','minor'])for(let t=0;t<12;t++){const third=mode==='major'?4:3,prog=[[0,third,7],[5,5+(mode==='major'?4:3),12],[7,11,14],[0,third,7]];
    const sr=22050,x=new Float32Array(sr*8);prog.forEach((ch,ci)=>{for(let rep=0;rep<2;rep++){const s=(ci*2+rep)*sr;for(const iv of [...ch,-12]){const f=130.81*2**((t+iv)/12);for(let i=0;i<sr;i++)x[s+i]+=0.05*Math.sin(2*Math.PI*f*i/sr)*Math.exp(-i/sr*1.5);}}});
    const r=E.analyzeSamples(x,sr);if(r.key&&r.key.tonic===t&&r.key.mode===mode)keyRight++;}
  line('Key: simple chord loops in all 24 keys',{human:'a trained ear names the home key',ears:keyRight+' of 24',pass:keyRight>=22});
}

// ---- tests that need real voices and music: the listening kit ----
const kit=process.env.EARS_KIT;
if(kit&&fs.existsSync(kit)){
  const readWav=file=>{const b=fs.readFileSync(file);let o=12,sr=16000,ch=1,data=null;while(o<b.length-8){const id=b.toString('ascii',o,o+4),n=b.readUInt32LE(o+4);if(id==='fmt '){ch=b.readUInt16LE(o+10);sr=b.readUInt32LE(o+12);}if(id==='data')data=b.subarray(o+8,o+8+n);o+=8+n+(n&1);}
    const n=data.length/2/ch,x=new Float32Array(n);for(let i=0;i<n;i++)x[i]=data.readInt16LE(i*2*ch)/32768;return {sr,x};};
  const clips=p=>{const d=path.join(kit,p);if(!fs.existsSync(d))return [];const m=JSON.parse(fs.readFileSync(path.join(d,'manifest.json'),'utf8'));return m.clips.map(c=>({...c,path:path.join(d,c.file)})).filter(c=>fs.existsSync(c.path));};
  const speech=['52_English_Voice_Prosody','39_Matched_Speech_Prosody_DE','60_Matched_Emotional_Speech_DE'].flatMap(clips);
  const music=['55_Original_CC0_Music','68_Original_Funk_Rock','25_Beat_Loops'].flatMap(clips);
  // a) talking or music
  const kind=c=>{const {sr,x}=readWav(c.path);const a=E.createAnalyzer(sr,{hop:256,voice:true});a.push(x);return E.hearKind(a.frames,{sr:a.sr,hop:256}).kind;};
  const sOk=speech.filter(c=>kind(c)==='talking').length,mOk=music.filter(c=>kind(c)==='music').length;
  line('Talking or music: kit speech clips read as talking',{ears:sOk+' of '+speech.length,pass:sOk>=0.9*speech.length});
  line('Talking or music: kit music clips read as music',{ears:mOk+' of '+music.length,pass:mOk>=0.9*music.length});
  // b) speech in babble, QuickSIN-style steps from 25 dB down: Ears' speech audibility should fall the way the SII
  //    does. With noise shaped like speech, each band sits at 0 dB at an overall 0 dB, so the SII is 0.5 there, and 1
  //    from +15 dB up. (People need about +2 dB in babble to catch half the key words: babble is harder than the SII says.)
  if(has('speechAudibility')){
    const pool=speech.slice(20,40).map(c=>readWav(c.path).x);
    const babble=n=>{const y=new Float32Array(n);for(let k=0;k<6;k++){const src=pool[(k*7)%pool.length];let off=Math.floor(Math.abs(rnd())*src.length);for(let i=0;i<n;i++)y[i]+=src[(off+i)%src.length];}return y;};
    const rows=[];for(const snr of [25,20,15,10,5,0,-5]){const vals=[];for(const c of speech.slice(0,20)){const {sr,x}=readWav(c.path);let p=0;for(const v of x)p+=v*v;p/=x.length;
      const pad=Math.round(sr*0.6),y=new Float32Array(x.length+2*pad),nz=babble(y.length);let q=0;for(const v of nz)q+=v*v;q/=nz.length;const g=Math.sqrt(p/q)*10**(-snr/20);
      for(let i=0;i<y.length;i++)y[i]=g*nz[i]+(i>=pad&&i<pad+x.length?x[i-pad]:0);
      const a=E.createAnalyzer(sr,{hop:256,voice:true});a.push(y);const quiet=a.frames.filter(f=>f.t+2048/a.sr<pad/sr||f.t>(pad+x.length)/sr),room=E.roomFloor(a.frames,{sr:a.sr});
      const only=a.frames.filter(f=>f.t>=pad/sr&&f.t+2048/a.sr<=(pad+x.length)/sr);vals.push(E.speechAudibility(a.frames,room,{only,noise:quiet}));}
      rows.push({snr,sii:mean(vals)});}
    const mono=rows.every((r,i)=>!i||r.sii<=rows[i-1].sii+0.02),at0=rows.find(r=>r.snr===0).sii;
    line('Speech audibility in babble falls as the babble rises (25 to -5 dB)',{human:'SII 1 from +15 dB up, 0.5 at 0 dB in speech-shaped noise',ears:rows.map(r=>r.snr+' dB '+r.sii.toFixed(2)).join(', '),pass:mono&&rows[0].sii>=0.95&&at0>=0.42&&at0<=0.58});
  }else line('Speech audibility (SII-style)',{ears:'not built yet',pass:false});
  // c) voice inside music: how far voice focus pulls the voice forward. The output is split, by least squares,
  //    into a part that is the voice and a part that is the music; the ratio of the two is compared with the mix's.
  {
    const v=speech.filter(c=>c.duration_seconds>=1.5).slice(0,10),m=music.filter(c=>c.duration_seconds>=4);const gain=[];
    const dot=(a,b,n)=>{let s=0;for(let j=0;j<n;j++)s+=a[j]*b[j];return s;};
    const sir=(est,A,M,n)=>{const vv=dot(A,A,n),mm=dot(M,M,n),vm=dot(A,M,n),ev=dot(est,A,n),em=dot(est,M,n),det=vv*mm-vm*vm;
      const a=(ev*mm-em*vm)/det,b=(em*vv-ev*vm)/det;return 10*Math.log10((a*a*vv)/((b*b*mm)||1e-30));};
    for(let i=0;i<v.length&&m.length;i++){const A=readWav(v[i].path),Mw=readWav(m[i%m.length].path);const n=Math.min(A.x.length,Mw.x.length);
      let pa=0,pm=0;for(let j=0;j<n;j++){pa+=A.x[j]**2;pm+=Mw.x[j]**2;}const g=Math.sqrt(pa/pm);
      // Harder than a studio mix: most of the music sits in the middle with the voice; a little of it is wide.
      const L=new Float32Array(n),R=new Float32Array(n),shift=Math.round(0.0004*A.sr);for(let j=0;j<n;j++){const mm=g*Mw.x[j],m2=g*(Mw.x[j+shift]??0);L[j]=A.x[j]+mm;R[j]=A.x[j]+0.8*mm+0.2*m2;}
      const musicMid=Float32Array.from(L,(x,j)=>(x+R[j])/2-A.x[j]),mix=Float32Array.from(L,(x,j)=>(x+R[j])/2);
      const y=E.voiceFocus(L,R,A.sr).samples,y1=E.voiceFocus(mix,null,A.sr).samples;
      gain.push({st:sir(y,A.x,musicMid,n)-sir(mix,A.x,musicMid,n),mono:sir(y1,A.x,musicMid,n)-sir(mix,A.x,musicMid,n)});}
    const st=mean(gain.map(g=>g.st)),mo=mean(gain.map(g=>g.mono));
    line('Voice focus: a voice pulled forward out of music (music mostly in the middle too)',{human:'you can follow one voice in a band',ears:gain.length?'stereo '+st.toFixed(1)+' dB, one ear '+mo.toFixed(1)+' dB further forward than in the mix':'no clips',pass:gain.length&&st>=3&&mo>=3});
  }
}else line('Real voices and music (needs EARS_KIT)',{ears:'skipped',pass:null});

// ---- report ----
const passed=out.filter(o=>o.pass===true).length,counted=out.filter(o=>o.pass!==null).length;
if(process.argv.includes('--json'))console.log(JSON.stringify({passed,counted,results:out},null,1));
else{console.log('Ears hearing clinic: '+passed+' of '+counted+' passed\n');for(const o of out)console.log((o.pass===null?'·':o.pass?'✓':'✗')+' '+o.test+'\n    Ears: '+o.ears+(o.human?'\n    Human mark: '+o.human:'')+(o.note?'\n    Note: '+o.note:''));}
export {out};
