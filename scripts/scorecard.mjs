// Scorecard: how well Ears hears the listening kit, in numbers anyone can rerun.
//   node scripts/scorecard.mjs            (whole kit)
//   node scripts/scorecard.mjs --json     (the same, as JSON)
// It only measures. Nothing here changes Ears; run it before and after a change to see what the change did.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {analyzeSamples} from '../assets/ears-core.js';
import {hearSound,soundPrint,soundDistance} from '../assets/ears-sounds.js';

const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','listening-kit');
const asJson=process.argv.includes('--json');

function readWav(file){
  const b=fs.readFileSync(file);let o=12,sr=16000,ch=1,bits=16,data=null;
  while(o<b.length-8){const id=b.toString('ascii',o,o+4),n=b.readUInt32LE(o+4);
    if(id==='fmt '){ch=b.readUInt16LE(o+10);sr=b.readUInt32LE(o+12);bits=b.readUInt16LE(o+22);}
    if(id==='data')data=b.subarray(o+8,o+8+n);o+=8+n+(n&1);}
  if(!data||bits!==16)throw new Error('needs 16-bit PCM WAV: '+file);
  const n=data.length/2/ch,x=new Float32Array(n);for(let i=0;i<n;i++)x[i]=data.readInt16LE(i*2*ch)/32768;
  return {sr,samples:x};
}
const median=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[s.length>>1]:NaN;};
const pct=(a,b)=>b?Math.round(100*a/b)+'%':'—';

// ---- the kit ----
const clips=[];
for(const pack of fs.readdirSync(root).filter(d=>/^\d\d_/.test(d)).sort()){
  const man=path.join(root,pack,'manifest.json');if(!fs.existsSync(man))continue;
  // answers.json beside a manifest holds checked true answers (note_hz, bpm …); they win over what a label implies.
  const af=path.join(root,pack,'answers.json'),ans=fs.existsSync(af)?JSON.parse(fs.readFileSync(af,'utf8')).answers||{}:{};
  for(const c of JSON.parse(fs.readFileSync(man,'utf8')).clips)clips.push({pack,...c,...(ans[c.file]||{}),path:path.join(root,pack,c.file)});
}

// ---- 1. tempo against a metronome (made here, so the answer is exact) ----
function metronome(bpm,sr=22050,secs=30){const x=new Float32Array(sr*secs),beat=60/bpm;let k=0;
  for(let t=0.05;t<secs-0.05;t+=beat,k++){const s=Math.round(t*sr),f=k%4?1200:2000,a=k%4?0.45:0.8;
    for(let i=0;i<0.03*sr&&s+i<x.length;i++)x[s+i]+=a*Math.sin(2*Math.PI*f*i/sr)*Math.exp(-i/sr*150);}return x;}
const metro=[];for(let bpm=60;bpm<=200;bpm+=10)metro.push({bpm,ears:analyzeSamples(metronome(bpm),22050).tempo.bpm});
const near=(e,t,tol)=>Math.abs(e-t)<=tol,halfDouble=(e,t)=>near(e*2,t,3)||near(e/2,t,2);

// ---- 2. tempo on clips that carry a labelled BPM ----
const tempoRows=[];
for(const c of clips){const want=+c.bpm||+((c.label.match(/_(\d{2,3})_bpm/)||[])[1]);if(!want)continue;
  const {sr,samples}=readWav(c.path),reps=Math.max(1,Math.ceil(15*sr/samples.length)),x=new Float32Array(samples.length*reps);
  for(let k=0;k<reps;k++)x.set(samples,k*samples.length);// short loops are repeated to about 15 s
  tempoRows.push({clip:c.pack+'/'+c.label,want,ears:analyzeSamples(x,sr).tempo.bpm});}

// ---- 3. pitch on clips with a known note: note_hz in answers.json, or a note in the label (harmonica_c4 …) ----
const NOTE={c:0,d:2,e:4,f:5,g:7,a:9,b:11};
const pitchRows=[];
for(const c of clips){let want=+c.note_hz||0;
  if(!want){const m=c.label.match(/(?:^|_)([a-g])(sharp|flat|s|b)?(\d)(?:_|$)/i);if(!m||/bpm/.test(c.label))continue;
    // No answer sheet: read the label as scientific pitch (middle C = C4). Libraries differ, so add answers.json.
    const pc=NOTE[m[1].toLowerCase()]+(/^(sharp|s)$/i.test(m[2]||'')?1:/^(flat|b)$/i.test(m[2]||'')?-1:0);want=440*2**((12*(+m[3]+1)+pc-69)/12);}
  const {sr,samples}=readWav(c.path),p=soundPrint(hearSound(samples,sr));if(!p||!p.f0)continue;
  const cents=1200*Math.log2(p.f0/want),fold=((cents%1200)+1800)%1200-600;
  pitchRows.push({clip:c.pack+'/'+c.label,want:+want.toFixed(1),ears:+p.f0.toFixed(1),cents:Math.round(cents),octaveOff:Math.abs(cents)>600&&Math.abs(fold)<=50});}

// ---- 4. sound families: is the nearest other clip from the same category? ----
const prints=[];for(const c of clips){const {sr,samples}=readWav(c.path),p=soundPrint(hearSound(samples,sr));if(p)prints.push({c,p});}
let famOk=0;const byCat={};
for(const a of prints){let best=null,bd=Infinity;for(const b of prints){if(b===a)continue;const d=soundDistance(a.p,b.p);if(d<bd){bd=d;best=b;}}
  const ok=best.c.category===a.c.category;famOk+=ok;(byCat[a.c.category]??=[0,0])[1]++;if(ok)byCat[a.c.category][0]++;}
const biggest=Math.max(...Object.values(byCat).map(v=>v[1]));

const res={
  clips:clips.length,packs:new Set(clips.map(c=>c.pack)).size,
  metronome:{within2:metro.filter(r=>near(r.ears,r.bpm,2)).length,halfOrDouble:metro.filter(r=>halfDouble(r.ears,r.bpm)).length,of:metro.length,rows:metro},
  labelledTempo:{within2:tempoRows.filter(r=>near(r.ears,r.want,2)).length,halfOrDouble:tempoRows.filter(r=>halfDouble(r.ears,r.want)).length,of:tempoRows.length,rows:tempoRows},
  notePitch:{within50cents:pitchRows.filter(r=>Math.abs(r.cents)<=50).length,octaveOff:pitchRows.filter(r=>r.octaveOff).length,medianAbsCents:Math.round(median(pitchRows.filter(r=>Math.abs(r.cents)<=50).map(r=>Math.abs(r.cents)))),of:pitchRows.length,rows:pitchRows},
  families:{right:famOk,of:prints.length,categories:Object.keys(byCat).length,alwaysBiggest:biggest,byCategory:byCat},
};
if(asJson){console.log(JSON.stringify(res,null,1));process.exit(0);}
const L=s=>console.log(s);
L(`Ears scorecard · ${res.clips} clips in ${res.packs} packs`);
L(`Tempo, metronome 60-200 BPM:   ${res.metronome.within2}/${res.metronome.of} within 2 BPM (${res.metronome.halfOrDouble} at half or double)`);
L(`Tempo, labelled clips:         ${res.labelledTempo.within2}/${res.labelledTempo.of} within 2 BPM (${res.labelledTempo.halfOrDouble} at half or double)`);
L(`Pitch, clips with a known note:${res.notePitch.within50cents}/${res.notePitch.of} within 50 cents, median ${res.notePitch.medianAbsCents} cents, ${res.notePitch.octaveOff} an octave off`);
L(`Sound family, nearest clip:    ${res.families.right}/${res.families.of} (${pct(res.families.right,res.families.of)}) across ${res.families.categories} categories; always guessing the biggest gets ${res.families.alwaysBiggest}`);
const cats=Object.entries(byCat).filter(([,v])=>v[1]>=4).map(([k,[a,b]])=>[k,a/b,a,b]).sort((x,y)=>y[1]-x[1]);
L('  best:  '+cats.slice(0,5).map(([k,,a,b])=>`${k} ${a}/${b}`).join(', '));
L('  worst: '+cats.slice(-5).map(([k,,a,b])=>`${k} ${a}/${b}`).join(', '));
