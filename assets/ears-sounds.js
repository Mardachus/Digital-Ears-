// Ears hearing everyday sounds: a door, a drawer, footsteps, keys.
// A sound becomes a small print made of numbers about how it behaves: how it starts and fades, how many hits
// it has, where its energy sits, whether it rings or hisses, whether its pitch slides (a creak). Prints are
// compared with sounds someone has named, so Ears can say "that sounds like the drawer you showed me".
// No model is downloaded; Ears only names sounds it has been shown.
import {createAnalyzer,pitch} from './ears-core.js';

const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const median=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[s.length>>1];};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
// Eight coarse bands, from rumble to air.
const EDGES=[40,150,400,800,1500,3000,5000,8000,11000];

// Very short sounds (a menu blip is 40 ms) get a little silence on each side so the analyser has a whole window.
export function hearSound(samples,sr){
  const pad=Math.round(sr*0.15),x=new Float32Array(samples.length+pad*2+4096);x.set(samples,pad);
  const a=createAnalyzer(sr,{hop:sr>=32000?256:128,voice:true});a.push(x);return {frames:a.frames,sr:a.sr,hop:a.hop,samples:x,rate:sr};
}

export function soundPrint({frames,sr,hop,samples=null,rate=sr},{lo=40,nyq=Math.min(sr/2,11000)}={}){
  const T=frames.length;if(!T)return null;
  const dt=hop/sr,dbs=frames.map(f=>f.db),peak=Math.max(...dbs);
  if(peak<-70)return null;
  const on=frames.filter(f=>f.db>peak-30),ip=dbs.indexOf(peak);
  const first=dbs.findIndex(d=>d>peak-30);let last=T-1;while(last>0&&dbs[last]<=peak-30)last--;
  const length=(last-first+1)*dt;
  // Attack: from 20 dB under the peak to the peak. Fade: from the peak down 20 dB. Measured on the raw sound in
  // 5 ms steps when it's there, because the analyser's window (about a tenth of a second) blurs a knock's edge.
  let attack,fade;
  if(samples){
    const w=Math.max(1,Math.round(rate*0.005)),env=[];for(let i=0;i+w<=samples.length;i+=w){let e=0;for(let j=i;j<i+w;j++)e+=samples[j]*samples[j];env.push(10*Math.log10(e/w+1e-12));}
    const top=Math.max(...env),k=env.indexOf(top);let a=k;while(a>0&&env[a-1]>top-20)a--;let f=k;while(f<env.length-1&&env[f+1]>top-20)f++;
    attack=(k-a)*w/rate;fade=(f-k)*w/rate;
  }else{let a=ip;while(a>0&&dbs[a-1]>peak-20)a--;let f=ip;while(f<T-1&&dbs[f+1]>peak-20)f++;attack=(ip-a)*dt;fade=(f-ip)*dt;}
  // Hits: sharp rises in the spectrum that stand out, at least 60 ms apart.
  const flux=frames.map(x=>x.flux),fm=median(flux.slice(first,last+1)),top=Math.max(...flux);
  const hits=[];for(let i=Math.max(1,first);i<=last;i++)if(flux[i]>flux[i-1]&&flux[i]>=(flux[i+1]??0)&&flux[i]>Math.max(3*fm,0.25*top)&&dbs[i]>peak-25&&(!hits.length||(i-hits.at(-1))*dt>=0.06))hits.push(i);
  // Where the energy sits: eight bands, each in dB against the loudest, over the loud part.
  const B=frames[0].bands.length,bOf=hz=>Math.max(0,Math.min(B-1,Math.floor(B*Math.log(hz/lo)/Math.log(nyq/lo))));
  const shape=EDGES.slice(0,-1).map((e,k)=>{const b0=bOf(e),b1=Math.max(b0,bOf(Math.min(EDGES[k+1],nyq))-1);
    return mean(on.map(fr=>{let s=0;for(let b=b0;b<=b1;b++)s+=10**(fr.bands[b]/10);return 10*Math.log10(s/(b1-b0+1)+1e-12);}));});
  const shapeTop=Math.max(...shape),bands=shape.map(x=>Math.max(-40,x-shapeTop));
  // Ringing or hiss: spectral flatness of the loud part (1 = hiss, near 0 = a clear tone).
  const flat=mean(on.map(fr=>{const p=fr.bands.map(d=>10**(d/10));const g=Math.exp(mean(p.map(x=>Math.log(x+1e-12))));return g/(mean(p)+1e-12);}));
  // A pitch you could hum, and whether it slides (creaks slide, bells hold).
  const v=on.filter(fr=>fr.f0>0&&fr.clarity>0.6),pitched=v.length/on.length;
  const st=v.map(fr=>12*Math.log2(fr.f0/100));
  const slide=v.length>4?Math.abs(median(st.slice(-Math.ceil(v.length/3)))-median(st.slice(0,Math.ceil(v.length/3)))):0;
  const centroids=on.map(fr=>fr.centroid),bright=median(centroids);
  const brightMove=on.length>4?Math.log2((median(centroids.slice(-Math.ceil(on.length/3)))+1)/(median(centroids.slice(0,Math.ceil(on.length/3)))+1)):0;
  // The ringing note itself: the loudest narrow band of the loud part (the voice pitch tracker stops near 500 Hz).
  const avg=new Float64Array(B);for(const fr of on)for(let b=0;b<B;b++)avg[b]+=10**(fr.bands[b]/10);
  let pb=0;for(let b=1;b<B;b++)if(avg[b]>avg[pb])pb=b;const note=lo*Math.pow(nyq/lo,(pb+0.5)/B);
  // Timbre: the average MFCCs (1 to 12) of the loud part, the usual compact picture of what makes a clarinet
  // sound unlike a trumpet at the same note.
  const mf=on.filter(fr=>fr.mfcc),timbre=mf.length?Array.from({length:12},(_,i)=>mean(mf.map(fr=>fr.mfcc[i+1]))):null;
  // The note an instrument plays: the voice tracker stops near 500 Hz and slips an octave on reeds and
  // harmonicas, so when the raw sound is here, read it again from 50 Hz to 2 kHz.
  const wide=samples?notePitch(samples,rate):0;
  return {version:1,length,attack,fade,timbre,hits:hits.length,hitRate:hits.length/Math.max(length,0.05),bands,flat,pitched,f0:wide||(v.length?median(v.map(fr=>fr.f0)):0),note,slide,bright,brightMove,peak};
}
// The print as numbers on comparable scales, for matching. Weights were set on the listening kit:
// length, hiss and pitch count double, because they split the families best.
function notePitch(x,sr){
  const N=sr>=32000?4096:2048,hop=N>>2;let peak=0;for(let i=0;i<x.length;i++)peak=Math.max(peak,Math.abs(x[i]));
  const out=[];
  for(let s=0;s+N<x.length;s+=hop){const fr=x.subarray(s,s+N);let e=0;for(let i=0;i<N;i++)e+=fr[i]*fr[i];
    if(Math.sqrt(e/N)<peak*0.05)continue;const p=pitch(fr,sr,{min:50,max:2000});if(p.f0&&p.clarity>0.6)out.push(p.f0);}
  return out.length>=3?median(out):0;
}
export let TIMBRE_WEIGHT=0.2;
export const setTimbreWeight=w=>{TIMBRE_WEIGHT=w;};
export function soundVector(p){
  const t=(p.timbre||new Array(12).fill(0)).map(x=>x*TIMBRE_WEIGHT);
  return [...t,Math.log2(p.length+0.05)*2.4,Math.log2(p.attack+0.005)*0.5,Math.log2(p.fade+0.01)*0.8,Math.log2(p.hits+1)*1.2,
    ...p.bands.map(x=>x/8),p.flat*12,p.pitched*5,Math.min(p.slide,12)/3,Math.log2((p.bright+50)/1000)*1.5,p.brightMove*1.5];
}
export function soundDistance(a,b){const x=soundVector(a),y=soundVector(b);let s=0;for(let i=0;i<x.length;i++)s+=(x[i]-y[i])**2;return Math.sqrt(s/x.length);}

// Words for a sound, from its print: what Ears says about something it can't name yet.
export function describeSound(p){
  if(!p)return 'nothing I could hear';
  const size=p.length<0.25?'very short':p.length<0.8?'short':p.length<2?'':'long';
  const body=p.bright<700?'low, dull':p.bright<1600?'mid':p.bright<3000?'bright':'thin, bright';
  // The kit's short clips stop at 3 s, so "long" here means a sound that was still going when the clip ended.
  const steady=p.length>=1.5&&p.hits<=2&&p.pitched<0.3;
  const tone=p.pitched>0.4&&p.slide>=2?'sliding, creaky':p.pitched>0.4&&p.fade>=0.3?'ringing':steady?'steady, rushing':p.flat>0.45?'hissing, scraping':
    p.hits>=4&&p.length>=1.5&&p.pitched<0.3?'crackling':p.hits>=4?'rattling':p.bright<700?'thudding':'knocking';
  const parts=[[size,body,tone].filter(Boolean).join(', ')+' sound'];
  if(p.hits>=2)parts.push(p.hits+' hits'+(p.hits>=4?' ('+p.hitRate.toFixed(0)+' a second)':''));
  // The analyser's window is about a tenth of a second, so anything under that is "sharp".
  parts.push((p.attack<0.07?'starts sharp':p.attack>0.2?'swells in':'starts quick')+(p.fade<0.12?', stops dead':p.length>1.5&&p.fade>0.5?', keeps going':', fades'));
  if(p.pitched>0.4&&p.slide>=2&&p.f0)parts.push('around '+Math.round(p.f0)+' Hz, sliding '+Math.round(Math.min(p.slide,24))+' semitones');
  else if(p.pitched>0.4&&p.fade>=0.3&&p.note)parts.push('a note around '+Math.round(p.note)+' Hz');
  if(Math.abs(p.brightMove)>0.6)parts.push(p.brightMove>0?'getting brighter':'getting darker');
  const first=parts[0];
  return (/^[aeiou]/i.test(first)?'an ':'a ')+parts.join('; ');
}
// Sounds someone has named, by example. A new sound is matched with the closest named one when it's close enough.
export function createSoundMemory(known=[],{near=0.55,unsure=0.8}={}){
  const list=known.filter(k=>k&&k.print);
  return {
    list,
    teach(label,print,{source=''}={}){if(!print)throw Error('No sound to learn from.');list.push({label:String(label).trim().slice(0,60),print,source});return list.length;},
    match(print){
      if(!print||!list.length)return null;
      const ranked=list.map(k=>({label:k.label,d:soundDistance(k.print,print)})).sort((a,b)=>a.d-b.d);
      const best=ranked[0],other=ranked.find(r=>r.label!==best.label);
      if(best.d>unsure)return {label:null,closest:best.label,d:best.d,text:'a sound I don’t know yet (closest: '+best.label.replace(/_/g,' ')+')'};
      const sure=best.d<=near&&(!other||other.d-best.d>=0.08);
      return {label:best.label,d:best.d,sure,text:(sure?'sounds like ':'maybe ')+best.label.replace(/_/g,' ')};
    }
  };
}

// ---------- named sounds, sealed like the songs ----------
export const SOUNDS_SLOT='private-room.ears.sounds.v1';
export const SOUNDS_KEPT=200;
export function createSoundStore({vault,rpc=null,storage=()=>globalThis.localStorage,slot=SOUNDS_SLOT}){
  let data={version:1,sounds:[]},note='';
  async function load(){
    note='';let local=null,remote=null;
    try{const p=storage().getItem(slot);local=p?JSON.parse((await vault.unseal(p,slot)).core):null;}catch{note='The copy on this device could not be read.';}
    if(rpc)try{const row=await rpc({op:'get',slot});remote=row?.sealed?JSON.parse((await vault.unseal(row.sealed,slot)).core):null;}catch{note=(note?note+' ':'')+'The Supabase copy could not be reached.';}
    const pick=[local,remote].filter(Boolean).sort((a,b)=>String(b.saved||'').localeCompare(String(a.saved||'')))[0];
    data=pick?{version:1,sounds:[],...pick}:{version:1,sounds:[]};
    return data;
  }
  async function save(){
    data.saved=new Date().toISOString();
    const sealed=await vault.seal({core:JSON.stringify(data)},slot);
    storage().setItem(slot,sealed);
    if(rpc){try{if(await rpc({op:'put',slot,sealed})!==true)throw Error();note='';}catch{note='Saved on this device. The Supabase backup did not go through; it will try again next save.';}}
  }
  return {load,save,get data(){return data;},get note(){return note;},
    memory:()=>createSoundMemory(data.sounds),
    async teach(label,print,{at=new Date().toISOString()}={}){
      const name=String(label||'').trim().slice(0,60);if(!name)throw Error('Give the sound a name first.');if(!print)throw Error('No sound to learn from.');
      data.sounds.push({id:'s'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),label:name,print,at});
      if(data.sounds.length>SOUNDS_KEPT)data.sounds=data.sounds.slice(-SOUNDS_KEPT);
      await save();
    },
    async forget(label){data.sounds=data.sounds.filter(s=>s.label!==label);await save();},
    async forgetAll(){data.sounds=[];storage().removeItem(slot);if(rpc)try{await rpc({op:'delete',slot});}catch{}}};
}
// One line per name, with how many examples it has.
export function soundNames(list){const m=new Map();for(const s of list)m.set(s.label,(m.get(s.label)||0)+1);return [...m].map(([label,n])=>({label,n}));}
export function soundPacket(print,match,{source='a sound'}={}){
  return '[Ears · '+source+' · measured, not heard]\n'+describeSound(print).replace(/^a/,'A')+'.'+(match?'\n'+match.text.replace(/^./,c=>c.toUpperCase())+'.':'');
}
