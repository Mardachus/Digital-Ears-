// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Mardachus and Aurelian
// Ears: turns sound into what a text-and-picture model can take in.
// Everything here is plain arithmetic on samples. No network, no model, no storage.
// The panel (ears-panel.js) feeds it samples from a file, the mic or a shared tab.
//
// What comes out, in plain words:
// - frames: tiny measurements about 23 times a second (loudness, brightness, pitch classes, pitch for voices)
// - slices: a few seconds each, turned into a readable line ("big · bright · busy · tense")
// - moments: the beat drops, a key change, a section coming back, the music going quiet
// - a spectrogram picture: pitch up, time across, loudness as brightness
// - for voices: phrases with pitch, pace, pauses, softness and laughter-like bursts

// Who the words are about. The House sets who.human to the person's name when it starts.
export const who={human:'my person'};

export const FRAME=2048;
const PC=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
const MAJOR=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const MINOR=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
export const BANDS=160;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
export const median=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
const pct=(a,p)=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.max(0,Math.round(p*(s.length-1))))];};
export const clock=t=>{t=Math.max(0,Math.round(t));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0');};
const dbOf=x=>x>1e-9?20*Math.log10(x):-180;

// ---------- FFT (radix 2, in place) ----------
const fftCache=new Map();
function fftTables(n){
  if(fftCache.has(n))return fftCache.get(n);
  const rev=new Uint32Array(n),bits=Math.log2(n);
  for(let i=0;i<n;i++){let r=0;for(let b=0;b<bits;b++)r=(r<<1)|((i>>b)&1);rev[i]=r;}
  const cos=new Float64Array(n/2),sin=new Float64Array(n/2);
  for(let i=0;i<n/2;i++){cos[i]=Math.cos(-2*Math.PI*i/n);sin[i]=Math.sin(-2*Math.PI*i/n);}
  const hann=new Float64Array(n);for(let i=0;i<n;i++)hann[i]=0.5-0.5*Math.cos(2*Math.PI*i/(n-1));
  const t={rev,cos,sin,hann};fftCache.set(n,t);return t;
}
export function magnitudes(frame){
  const {re,im}=spectrum(frame),n=frame.length;
  const mag=new Float32Array(n/2);
  for(let i=0;i<n/2;i++)mag[i]=Math.hypot(re[i],im[i])*2/n*2; // Hann gain back to amplitude
  return mag;
}
// The complex spectrum, for comparing the two ears (phase holds the timing).
export function spectrum(frame){
  const n=frame.length,{rev,cos,sin,hann}=fftTables(n);
  const re=new Float64Array(n),im=new Float64Array(n);
  for(let i=0;i<n;i++)re[rev[i]]=frame[i]*hann[i];
  for(let size=2;size<=n;size<<=1){
    const half=size>>1,step=n/size;
    for(let i=0;i<n;i+=size)for(let j=0;j<half;j++){
      const k=j*step,a=i+j,b=a+half;
      const tr=re[b]*cos[k]-im[b]*sin[k],ti=re[b]*sin[k]+im[b]*cos[k];
      re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
    }
  }
  return {re,im};
}

// ---------- pitch for voices (normalised difference, YIN style) ----------
// 60 to 1100 Hz covers a bass's low notes up to a soprano's top C (about 1047 Hz). Talking sits inside it.
// The old 500 Hz ceiling made every sung note above about 520 Hz come out an octave low (hearing clinic, Jan 2).
export function pitch(frame,sr,{min=60,max=1100}={}){
  const w=Math.min(frame.length>>1,1024),lo=Math.max(2,Math.floor(sr/max)),hi=Math.min(Math.ceil(sr/min),frame.length-w-1);
  const d=new Float64Array(hi+1);
  for(let tau=1;tau<=hi;tau++){let s=0;for(let i=0;i<w;i++){const x=frame[i]-frame[i+tau];s+=x*x;}d[tau]=s;}
  let run=0;const cm=new Float64Array(hi+1);cm[0]=1;
  for(let tau=1;tau<=hi;tau++){run+=d[tau];cm[tau]=run?d[tau]*tau/run:1;}
  let best=-1;
  for(let tau=Math.max(2,lo);tau<hi;tau++){if(cm[tau]<0.15){while(tau+1<hi&&cm[tau+1]<cm[tau])tau++;best=tau;break;}}
  if(best<0){let m=1;for(let tau=Math.max(2,lo);tau<hi;tau++)if(cm[tau]<m){m=cm[tau];best=tau;}if(m>0.35)return {f0:0,clarity:1-m};}
  // A best guess stuck at the edge of the window is a note outside it: say "not sure" rather than a wrong pitch.
  if(best<=lo||best>=hi-1)return {f0:0,clarity:clamp(1-cm[best])};
  const a=cm[best-1],b=cm[best],c=cm[best+1]??b,den=a-2*b+c;
  const t=den?best+clamp(0.5*(a-c)/den,-1,1):best;
  return {f0:sr/t,clarity:clamp(1-b)};
}

// ---------- two ears ----------
// Level difference says which side a sound leans to; the mid/side balance says how wide it is;
// the timing says which ear hears it first. Timing comes from lining the two ears up (GCC-PHAT) over
// 80 to 1500 Hz, inside ±0.8 ms, the most a human head allows (about 0.66 ms). Reading it from phase
// alone broke above about 700 Hz, where one cycle is shorter than the head is wide (clinic, Jan 2).
const SPLITS=[[40,250,'low'],[250,2000,'mid'],[2000,11000,'high']];
// cos and sin of every trial delay at every low bin, made once per frame size (no trig in the per-frame loop).
const lagCache=new Map();
function lagTable(n,binHz){const key=n+':'+binHz;if(lagCache.has(key))return lagCache.get(key);
  const maxLag=0.0008*binHz*n,kMax=Math.ceil(1500/binHz)+1,lags=[],cos=[],sin=[];
  for(let lag=-maxLag;lag<=maxLag+1e-9;lag+=0.25){lags.push(lag);const C=new Float32Array(kMax+1),S=new Float32Array(kMax+1);
    for(let k=0;k<=kMax;k++){const w=2*Math.PI*k*lag/n;C[k]=Math.cos(w);S[k]=Math.sin(w);}cos.push(C);sin.push(S);}
  const t={lags,cos,sin};lagCache.set(key,t);return t;}
function twoEars(left,right,binHz){
  const L=spectrum(left),R=spectrum(right),n=left.length;
  const pan={},e={};let mid=0,side=0,tot=0,panS=0;
  for(const [,,name] of SPLITS){pan[name]=0;e[name]=0;}
  const cr=[],ci=[],ck=[];let lowP=0;
  for(let k=1;k<n/2;k++){
    const f=k*binHz;
    const lr=L.re[k],li=L.im[k],rr=R.re[k],ri=R.im[k];
    const pl=lr*lr+li*li,pr=rr*rr+ri*ri,p=pl+pr;
    if(p<1e-14)continue;
    const mr=lr+rr,mi=li+ri,sr=lr-rr,si=li-ri;
    mid+=mr*mr+mi*mi;side+=sr*sr+si*si;
    const lean=(Math.sqrt(pr)-Math.sqrt(pl))/(Math.sqrt(pr)+Math.sqrt(pl));
    panS+=lean*p;tot+=p;
    for(const [a,b,name] of SPLITS)if(f>=a&&f<b){pan[name]+=lean*p;e[name]+=p;}
    if(f>=80&&f<=1500){const xr=lr*rr+li*ri,xi=li*rr-lr*ri,m=Math.hypot(xr,xi)||1;cr.push(xr/m);ci.push(xi/m);ck.push(k);lowP+=p;}
  }
  // Left times the right's conjugate: if the left hears it later, its phase lags by 2πf·d.
  let best=0,bestS=-Infinity;const scores=[];
  if(cr.length>=4&&lowP>tot*1e-3){const T=lagTable(n,binHz);
    for(let li=0;li<T.lags.length;li++){const C=T.cos[li],S=T.sin[li];let s=0;for(let j=0;j<ck.length;j++){const k=ck[j];s+=cr[j]*C[k]-ci[j]*S[k];}
      scores.push(s);if(s>bestS){bestS=s;best=T.lags[li];}}
  }
  const sharp=scores.length?bestS/ck.length:0;
  // itd in ms: positive means the left ear hears it first (the same sign Ears always used).
  const itd=sharp>0.3?-best/(binHz*n)*1000:0;
  const out={pan:tot?panS/tot:0,width:mid+side?side/(mid+side):0,itd};
  for(const [,,name] of SPLITS)out['pan_'+name]=e[name]?pan[name]/e[name]:0;
  return out;
}

// ---------- the dials: one per layer of hearing ----------
// The person can turn these in the panel. Each one copies a layer of human hearing.
export const DIALS={
  level:85,      // ear (felt loudness): how loud full volume would be in the room, in dB. Louder rooms make bass feel bigger.
  squeeze:0.3,   // hair cells: how much the ear squeezes loud and soft together. 0.3 is the textbook human value; 1 is no squeeze.
  stereo:true,   // two ears: compare left and right when a file has both.
  expect:0.55,   // prediction: how big a surprise has to be before Ears calls it a moment. Lower hears more surprises.
  memory:8,      // prediction: how many seconds of the song Ears leans on when it guesses what comes next.
  beat:1,energy:1,harmony:1,sound:1, // prediction: how much each kind of broken guess counts
};
export const dials=o=>({...DIALS,...Object.fromEntries(Object.entries(o||{}).filter(([k,v])=>k in DIALS&&typeof v===typeof DIALS[k]))});

// A-weighting, a standard stand-in for how quiet sounds feel. Felt loudness now uses ISO 226 (below);
// the parts finder still uses this for its shares.
function aWeightDb(f){const f2=f*f,ra=(12194**2*f2*f2)/((f2+20.6**2)*Math.sqrt((f2+107.7**2)*(f2+737.9**2))*(f2+12194**2));return 20*Math.log10(ra)+2;}
// Phons to felt loudness. 40 phons feels like 1; at the textbook squeeze each +10 phons feels about twice as loud.
export function feltOf(phon,squeeze=DIALS.squeeze){
  if(phon<=0)return 0;
  return phon<40?(phon/40)**2.642:10**(squeeze*(phon-40)/10);
}
const phonOfFelt=(n,squeeze=DIALS.squeeze)=>n<=0?0:n<1?40*n**(1/2.642):40+10/squeeze*Math.log10(n);
export const feltWord=r=>r<0.35?'feels hushed':r<0.7?'feels softer':r<1.4?'feels steady':r<2.2?'feels big':'feels huge';
// Left/right, in words. pan runs from -1 (left) to 1 (right); width from 0 (one point) to 1 (all around).
export function whereWord(pan,width){
  const side=Math.abs(pan)<0.12?'centred':pan<0?(pan<-0.4?'far left':'leans left'):(pan>0.4?'far right':'leans right');
  const w=width<0.06?'narrow':width<0.2?'a little spread':width<0.4?'wide':'very wide';
  return side+', '+w;
}

// ---------- the cochlea's own channels ----------
// ERB: the width of one hearing channel, about 25 Hz at the bottom and 11% of the pitch higher up
// (Moore and Glasberg). The ERB-rate scale counts channels; the human range holds about 40.
export const erbOf=f=>24.7+0.108*f;
export const erbRate=f=>21.4*Math.log10(0.00437*f+1);
export const erbHz=e=>(10**(e/21.4)-1)/0.00437;
// Bark (Zwicker and Terhardt, 1980), used for how far masking spreads.
export const barkOf=f=>13*Math.atan(0.00076*f)+3.5*Math.atan((f/7500)**2);
// ISO 226:2003 equal-loudness contours: how loud (dB SPL) a tone at each pitch must be to feel as loud
// as a 1 kHz tone at a given phon level. Table and formula as published (reproduced in MOSQITO).
const ISO_F=[20,25,31.5,40,50,63,80,100,125,160,200,250,315,400,500,630,800,1000,1250,1600,2000,2500,3150,4000,5000,6300,8000,10000,12500];
const ISO_AF=[0.532,0.506,0.480,0.455,0.432,0.409,0.387,0.367,0.349,0.330,0.315,0.301,0.288,0.276,0.267,0.259,0.253,0.250,0.246,0.244,0.243,0.243,0.243,0.242,0.242,0.245,0.254,0.271,0.301];
const ISO_LU=[-31.6,-27.2,-23.0,-19.1,-15.9,-13.0,-10.3,-8.1,-6.2,-4.5,-3.1,-2.0,-1.1,-0.4,0.0,0.3,0.5,0.0,-2.7,-4.1,-1.0,1.7,2.5,1.2,-2.1,-7.1,-11.2,-10.7,-3.1];
const ISO_TF=[78.5,68.7,59.5,51.1,44.0,37.5,31.5,26.5,22.1,17.9,14.4,11.4,8.6,6.2,4.4,3.0,2.2,2.4,3.5,1.7,-1.3,-4.2,-6.0,-5.4,-1.5,6.0,12.6,13.9,12.3];
function isoAt(f){
  const x=Math.log(clamp(f,20,12500));let i=0;while(i<ISO_F.length-2&&Math.log(ISO_F[i+1])<x)i++;
  const t=clamp((x-Math.log(ISO_F[i]))/(Math.log(ISO_F[i+1])-Math.log(ISO_F[i])));
  const lerp=a=>a[i]+(a[i+1]-a[i])*t;return {af:lerp(ISO_AF),lu:lerp(ISO_LU),tf:lerp(ISO_TF)};
}
export function splOfPhon(phon,f){
  const {af,lu,tf}=isoAt(f),A=4.47e-3*(10**(0.025*phon)-1.15)+(0.4*10**((tf+lu)/10-9))**af;
  return A>0?10/af*Math.log10(A)-lu+94:-Infinity;
}
// The hearing threshold at a pitch, in dB SPL (the quietest tone a young ear hears there).
export const thresholdAt=f=>isoAt(f).tf;
// dB SPL back to phons, by a table made once per pitch.
function phonTable(f){const t=[];for(let p=0;p<=120;p+=0.5)t.push(splOfPhon(p,f));return t;}
function phonFrom(table,spl){
  if(!(spl>table[0]))return 0;if(spl>=table.at(-1))return 120;
  let a=0,b=table.length-1;while(b-a>1){const m=(a+b)>>1;if(table[m]<spl)a=m;else b=m;}
  return 0.5*(a+(spl-table[a])/(table[b]-table[a]||1));
}
// Masking: a loud sound hides quieter ones near it, reaching further up in pitch than down
// (a simple triangle: 25 dB per Bark below the masker, 10 dB per Bark above it).
const MASK_DOWN=25,MASK_UP=10,MASK_OFFSET=10;
// Is a sound at pitch f audible in this frame, or hidden by the rest? Needs frames with .erb (every frame has it).
export function audible(frame,f,{offset=MASK_OFFSET,level=DIALS.level}={}){
  const ch=frame.erbHz,L=frame.erb;if(!ch||!L)return true;
  let c=0;for(let j=1;j<ch.length;j++)if(Math.abs(ch[j]-f)<Math.abs(ch[c]-f))c=j;
  const zc=barkOf(ch[c]);let mask=-Infinity;
  for(let j=0;j<ch.length;j++){if(j===c)continue;const dz=zc-barkOf(ch[j]);const m=L[j]-(dz>0?MASK_UP*dz:MASK_DOWN*-dz);if(m>mask)mask=m;}
  return L[c]>Math.max(mask-offset,thresholdAt(ch[c]));
}

// ---------- programme loudness (ITU-R BS.1770, the LUFS broadcasters use) ----------
// K-weighting: a head-shaped lift above about 1.5 kHz, then a gentle cut of the deep bass. Designed from the
// standard's analogue filters so it works at any sample rate; at 48 kHz it matches the published table.
function kWeighting(fs){
  let f0=1681.974450955533,G=3.999843853973347,Q=0.7071752369554196;
  let K=Math.tan(Math.PI*f0/fs);const Vh=10**(G/20),Vb=Vh**0.4996667741545416,a0=1+K/Q+K*K;
  const s1={b0:(Vh+Vb*K/Q+K*K)/a0,b1:2*(K*K-Vh)/a0,b2:(Vh-Vb*K/Q+K*K)/a0,a1:2*(K*K-1)/a0,a2:(1-K/Q+K*K)/a0};
  f0=38.13547087602444;Q=0.5003270373238773;K=Math.tan(Math.PI*f0/fs);const a=1+K/Q+K*K;
  const s2={b0:1,b1:-2,b2:1,a1:2*(K*K-1)/a,a2:(1-K/Q+K*K)/a};
  return [s1,s2];
}
export const kWeightingFor=kWeighting;
function biquadRun(c,s,x){const y=c.b0*x+s[0];s[0]=c.b1*x-c.a1*y+s[1];s[1]=c.b2*x-c.a2*y;return y;}
export function createLoudnessMeter(fs){
  const [k1,k2]=kWeighting(fs),st=[[0,0],[0,0],[0,0],[0,0]],sub=Math.round(fs/10),subs=[];let acc=0,cnt=0;
  function push(left,right=null){
    for(let i=0;i<left.length;i++){
      let z=biquadRun(k2,st[1],biquadRun(k1,st[0],left[i]));let e=z*z;
      if(right){z=biquadRun(k2,st[3],biquadRun(k1,st[2],right[i]));e+=z*z;}
      acc+=e;if(++cnt===sub){subs.push(acc/sub);acc=0;cnt=0;}
    }
  }
  const lk=z=>z>0?-0.691+10*Math.log10(z):-Infinity;
  function blocks(n){const out=[];for(let j=0;j+n<=subs.length;j++){let s=0;for(let q=j;q<j+n;q++)s+=subs[q];out.push(s/n);}return out;}
  function result(){
    const mom=blocks(4),abs=mom.filter(z=>lk(z)>-70);
    let integrated=-Infinity;
    if(abs.length){const rel=lk(mean(abs))-10,g=abs.filter(z=>lk(z)>rel);integrated=lk(mean(g.length?g:abs));}
    const short=blocks(30).map(lk),sAbs=short.filter(x=>x>-70);let range=0;
    if(sAbs.length>2){const rel=10*Math.log10(mean(sAbs.map(x=>10**(x/10))))-20,g=sAbs.filter(x=>x>rel);if(g.length>2)range=pct(g,0.95)-pct(g,0.1);}
    return {integrated,momentaryMax:mom.length?Math.max(...mom.map(lk)):-Infinity,shortTermMax:short.length?Math.max(...short):-Infinity,range};
  }
  return {push,result};
}
// Whole-file loudness in one call.
export function lufs(samples,sampleRate,right=null){const m=createLoudnessMeter(sampleRate);m.push(samples,right);return m.result();}
export function lufsWords(r){
  if(!r||!isFinite(r.integrated))return '';
  const v=r.integrated,how=v>-9?'very loud, mastered hot':v>-12?'loud, like a modern master':v>-17?'about where streaming services play music (near -14)':v>-24?'moderate, like speech or broadcast (near -23)':'quiet';
  return 'Programme loudness '+v.toFixed(1)+' LUFS, '+how+(r.range?'; loudness range '+r.range.toFixed(1)+' LU':'')+'.';
}

// ---------- analyser: samples in, frames out ----------
// Works the same for a whole decoded file and for a live stream fed in pieces.
// push(left) for one channel, or push(left,right) to hear with two ears.
// Half-band low-pass for halving the sample rate: a windowed-sinc filter, so sound above the picture's top
// (cymbals, hiss, breath) is removed instead of folding back down as ghost tones (clinic, Jan 2).
function lowpassTaps(fs,cut,n=121){const h=new Float64Array(n),m=(n-1)/2,fc=cut/fs;let s=0;
  for(let i=0;i<n;i++){const x=i-m,sinc=x?Math.sin(2*Math.PI*fc*x)/(Math.PI*x):2*fc,w=0.42-0.5*Math.cos(2*Math.PI*i/(n-1))+0.08*Math.cos(4*Math.PI*i/(n-1));h[i]=sinc*w;s+=h[i];}
  for(let i=0;i<n;i++)h[i]/=s;return h;}
// Two-pole Butterworth high-pass, run twice, for the "air" above the picture.
function highpass(fs,f0){const K=Math.tan(Math.PI*f0/fs),Q=Math.SQRT1_2,a0=1+K/Q+K*K;return {b0:1/a0,b1:-2/a0,b2:1/a0,a1:2*(K*K-1)/a0,a2:(1-K/Q+K*K)/a0};}
const BLOCK_MS=1;
export function createAnalyzer(sampleRate,{hop=1024,voice=false,tune}={}){
  const d=dials(tune);
  const down=sampleRate>=32000?2:1,sr=sampleRate/down;
  const nyq=Math.min(sr/2,11000),lo=40;
  const edges=Array.from({length:BANDS+1},(_,i)=>lo*Math.pow(nyq/lo,i/BANDS));
  const binHz=sr/FRAME,bandOf=new Int16Array(FRAME/2).fill(-1),pcOf=new Int8Array(FRAME/2).fill(-1);
  for(let k=1;k<FRAME/2;k++){
    const f=k*binHz;
    if(f>=lo&&f<nyq){let b=0;while(b<BANDS-1&&edges[b+1]<=f)b++;bandOf[k]=b;}
    if(f>=180&&f<=4200)pcOf[k]=((Math.round(12*Math.log2(f/440))+9)%12+12)%12;
  }
  const kLo=Math.max(2,Math.ceil(50/binHz)),kHi=Math.min(FRAME/2-2,Math.floor(5000/binHz));
  const buf=new Float32Array(FRAME*4),bufL=new Float32Array(FRAME*4),bufR=new Float32Array(FRAME*4),bufA=new Float32Array(FRAME*4);
  let fill=0,made=0,prevLog=null,felt=0,two=false,shifted=0;
  // Hearing channels, one ERB wide, from 50 Hz to the top of the picture, plus one for the air above it.
  const chHz=[],chOf=new Int16Array(FRAME/2).fill(-1);
  {const e0=erbRate(50),e1=erbRate(Math.min(sr/2,nyq));for(let e=e0;e<e1;e+=1)chHz.push(erbHz(e+0.5));
   for(let k=1;k<FRAME/2;k++){const f=k*binHz;if(f>=50&&f<Math.min(sr/2,nyq))chOf[k]=Math.min(chHz.length-1,Math.floor(erbRate(f)-e0));}}
  const airHz=13000,hasAir=down===2;if(hasAir)chHz.push(airHz);
  const erbHzArr=Float32Array.from(chHz),tables=chHz.map(phonTable);
  const dt=hop/sr,up=1-Math.exp(-dt/0.05),down2=1-Math.exp(-dt/0.3);
  const frames=[];
  // Going in: programme loudness (at the input rate), the anti-ghost low-pass, the air meter and the 1 ms track.
  const meter=createLoudnessMeter(sampleRate);
  const taps=down===2?lowpassTaps(sampleRate,0.236*sampleRate):null,NT=taps?taps.length:1,MID=(NT-1)>>1;
  let tailL=new Float32Array(NT-1),tailR=new Float32Array(NT-1),gIn=0;
  const hpC=hasAir?highpass(sampleRate,0.236*sampleRate+1000):null,hpS=[[0,0],[0,0],[0,0],[0,0]];
  const BS=Math.max(8,Math.round(sr*BLOCK_MS/1000)),RING=Math.ceil(4*sr/BS);const ring=new Float32Array(RING);let bAcc=0,bCnt=0,bNo=0;
  // For voices: a mel filter bank for MFCCs, the usual compact description of a voice's timbre.
  const MEL=26,melOf=f=>2595*Math.log10(1+f/700),hzOf=m=>700*(10**(m/2595)-1);
  const mpts=Array.from({length:MEL+2},(_,i)=>hzOf(melOf(80)+(melOf(Math.min(7600,sr/2-1))-melOf(80))*i/(MEL+1)));
  const fbank=voice?Array.from({length:MEL},(_,m)=>{const w=[];for(let k=1;k<FRAME/2;k++){const f=k*binHz,a=mpts[m],c=mpts[m+1],d=mpts[m+2];
    const g=f<=a||f>=d?0:f<=c?(f-a)/(c-a):(d-f)/(d-c);if(g>0)w.push([k,g]);}return w;}):null;
  // The 1 ms track inside one hop: the longest near-silent run that starts here, and the sharpest rise.
  function fastLook(absStart){
    const b0=Math.ceil(absStart/BS),b1=Math.floor((absStart+hop)/BS),bEnd=Math.min(bNo,Math.floor((absStart+FRAME)/BS));
    if(b1<=b0||bNo-b0>RING-2)return {gap:0,gapAt:0,attack:0,attackAt:0};
    const at=b=>ring[((b%RING)+RING)%RING];
    const around=[];for(let b=Math.max(0,b0-50,bNo-RING+2);b<Math.min(bEnd,b1+50);b++)around.push(at(b));
    const ref=pct(around,0.8),bar=ref-12;let gap=0,gapAt=0,attack=0,attackAt=0;
    for(let b=b0;b<b1;b++){
      if(at(b)<bar&&(b===0||at(b-1)>=bar)){let e=b;while(e+1<bEnd&&at(e+1)<bar)e++;const ms=(e-b+1)*BS/sr*1000;if(e+1<bEnd&&ms>gap){gap=ms;gapAt=b*BS/sr;}}
      if(b>=3){const rise=at(b)-Math.min(at(b-1),at(b-2),at(b-3));if(rise>attack){attack=rise;attackAt=b*BS/sr;}}
    }
    return {gap,gapAt,attack,attackAt};
  }
  function frameAt(frame,left,right,air,absStart){
    const mag=magnitudes(frame);
    let power=0,cw=0,cs=0,low=0,mid=0,high=0,flux=0;
    const chroma=new Float32Array(12),bands=new Float32Array(BANDS),counts=new Uint16Array(BANDS),chP=new Float64Array(chHz.length);
    const logm=new Float32Array(mag.length);
    for(let k=1;k<mag.length;k++){
      const m=mag[k],p=m*m,f=k*binHz;
      power+=p;cw+=f*m;cs+=m;
      if(chOf[k]>=0)chP[chOf[k]]+=p;
      if(f<250)low+=p;else if(f<2000)mid+=p;else high+=p;
      if(bandOf[k]>=0){bands[bandOf[k]]+=p;counts[bandOf[k]]++;}
      if(pcOf[k]>=0)chroma[pcOf[k]]+=m;
      logm[k]=Math.log1p(m*100);
      if(prevLog&&f<8000){const dx=logm[k]-prevLog[k];if(dx>0)flux+=dx;}
    }
    prevLog=logm;
    let rms=0;for(let i=0;i<frame.length;i++)rms+=frame[i]*frame[i];rms=Math.sqrt(rms/frame.length);
    for(let b=0;b<BANDS;b++)bands[b]=10*Math.log10((counts[b]?bands[b]/counts[b]:0)+1e-12);
    // Narrow low bands can hold no FFT bin; borrow the neighbour so the picture has no stripes.
    for(let b=1;b<BANDS;b++)if(!counts[b])bands[b]=bands[b-1];
    const cTot=chroma.reduce((s,x)=>s+x,0)||1;for(let i=0;i<12;i++)chroma[i]/=cTot;
    // Tonal notes, for the key: only the real spectral peaks, placed between bins, from the bass (50 Hz) up.
    // The bass is where a song's home note usually lives; leaving it out made Ears hear the fifth as home.
    const tonal=new Float32Array(12);let mx=0,bassAt=0,bassAmp=0;for(let k=1;k<mag.length;k++)if(mag[k]>mx)mx=mag[k];
    for(let k=kLo;k<=kHi;k++){const m=mag[k];
      if(m<=mag[k-1]||m<mag[k+1]||m<mx*0.01)continue;
      const a=mag[k-1],g=mag[k+1],den=a-2*m+g,dd=den?0.5*(a-g)/den:0;
      const semi=12*Math.log2((k+dd)*binHz/440)+69,near=Math.round(semi),off=semi-near,side=off>=0?1:-1;
      if((k+dd)*binHz<=250&&m>bassAmp){bassAmp=m;bassAt=near;}
      for(const [pc,x] of [[near,off],[near+side,off-side]])if(Math.abs(x)<0.665)tonal[((pc%12)+12)%12]+=m*Math.cos(Math.PI*x/1.33)**2;
    }
    const tTot=tonal.reduce((s,x)=>s+x,0)||1;for(let i=0;i<12;i++)tonal[i]/=tTot;
    const tot=low+mid+high||1;
    const db=dbOf(rms);
    // Felt loudness, the ear's way: each hearing channel's level (dB SPL at the room's loudness) is turned into
    // phons with ISO 226, then into felt loudness, and the channels add up. A sound spread over many channels
    // feels louder than the same energy in one; the power mean (exponent 5/3) puts a sound 30 channels wide at
    // about 2.8 times one channel, in the range the loudness literature reports. That constant is my fit, not a standard.
    const erb=new Float32Array(chHz.length);let sum=0;
    let airMs=0;if(air){for(let i=0;i<air.length;i++)airMs+=air[i];airMs/=air.length;}
    for(let c=0;c<chHz.length;c++){
      const spl=hasAir&&c===chHz.length-1?dbOf(Math.sqrt(airMs))+d.level:db+10*Math.log10((chP[c]||1e-30)/(power||1e-30))+d.level;
      erb[c]=spl;const n=feltOf(phonFrom(tables[c],spl),d.squeeze);sum+=n**(5/3);
    }
    const now=sum**0.6,phon=phonOfFelt(now,d.squeeze);
    // The ear rises fast and lets go slowly, so a hit stays felt for a moment after it ends.
    felt+=(now-felt)*(now>felt?up:down2);
    const fast=fastLook(absStart);
    const out={t:made*hop/sr,rms,db,phon,felt,centroid:cs?cw/cs:0,flux,chroma,tonal,bass:bassAmp>mx*0.05?((bassAt%12)+12)%12:-1,bands,low:low/tot,mid:mid/tot,high:high/tot,f0:0,clarity:0,
      air:hasAir?dbOf(Math.sqrt(airMs)):null,gap:fast.gap,gapAt:fast.gapAt,attack:fast.attack,attackAt:fast.attackAt};
    Object.defineProperty(out,'erb',{value:erb,enumerable:false});Object.defineProperty(out,'erbHz',{value:erbHzArr,enumerable:false});
    if(left&&right&&d.stereo)Object.assign(out,twoEars(left,right,binHz));
    if(voice&&out.db>-55){
      const p=pitch(frame,sr);out.f0=p.f0;out.clarity=p.clarity;
      const e=fbank.map(w=>Math.log(w.reduce((t,[k,g])=>t+mag[k]*mag[k]*g,0)+1e-10));
      out.mfcc=Array.from({length:13},(_,c)=>e.reduce((t,x,m)=>t+x*Math.cos(Math.PI*c*(m+0.5)/MEL),0));
    }
    made++;
    return out;
  }
  function put(l,r,a){bufL[fill]=l;bufR[fill]=r;bufA[fill]=a;const m=(l+r)/2;buf[fill++]=m;
    bAcc+=m*m;if(++bCnt===BS){ring[bNo%RING]=dbOf(Math.sqrt(bAcc/BS));bNo++;bAcc=0;bCnt=0;}}
  function push(samples,right=null){
    const fresh=[];
    if(right&&right.length!==samples.length)right=null;
    two=Boolean(right);
    meter.push(samples,right);
    const r=right||samples;
    if(down===2){
      const xl=new Float32Array(NT-1+samples.length),xr=new Float32Array(NT-1+samples.length);
      xl.set(tailL);xl.set(samples,NT-1);xr.set(tailR);xr.set(r,NT-1);
      for(let n=NT-1;n<xl.length;n++){
        const g=gIn+n-(NT-1);
        let a=biquadRun(hpC,hpS[1],biquadRun(hpC,hpS[0],xl[n]));let e=a*a;
        if(right){a=biquadRun(hpC,hpS[3],biquadRun(hpC,hpS[2],xr[n]));e=(e+a*a)/2;}
        if(g%2)continue;
        let yl=taps[MID]*xl[n-MID],yr=taps[MID]*xr[n-MID];if(right){for(let k=0;k<MID;k++){const h=taps[k];yl+=h*(xl[n-k]+xl[n-NT+1+k]);yr+=h*(xr[n-k]+xr[n-NT+1+k]);}}else{for(let k=0;k<MID;k++)yl+=taps[k]*(xl[n-k]+xl[n-NT+1+k]);yr=yl;}
        put(yl,yr,e);
        if(fill===buf.length)fill=drain(fresh);
      }
      gIn+=samples.length;tailL=xl.slice(xl.length-(NT-1));tailR=xr.slice(xr.length-(NT-1));
    }else for(let i=0;i<samples.length;i++){put(samples[i],r[i],0);if(fill===buf.length)fill=drain(fresh);}
    fill=drain(fresh);
    frames.push(...fresh);
    return fresh;
  }
  function drain(fresh){
    let start=0;
    while(fill-start>=FRAME){
      const S=buf.subarray(start,start+FRAME),A=hasAir?bufA.subarray(start,start+FRAME):null;
      fresh.push(two?frameAt(S,bufL.subarray(start,start+FRAME),bufR.subarray(start,start+FRAME),A,shifted+start):frameAt(S,null,null,A,shifted+start));
      start+=hop;
    }
    buf.copyWithin(0,start,fill);bufL.copyWithin(0,start,fill);bufR.copyWithin(0,start,fill);bufA.copyWithin(0,start,fill);
    shifted+=start;
    return fill-start;
  }
  return {sr,hop,push,frames,tune:d,loudness:meter.result,get seconds(){return made*hop/sr;}};
}
// Short silences the 1 ms track found (a gap of min ms or more), for the clinic and for choppy playing.
export function gaps(frames,{min=3}={}){return frames.filter(f=>f.gap>=min).map(f=>({t:f.gapAt,ms:f.gap}));}

// ---------- song-level reads ----------
function corr(a,b){const ma=mean(a),mb=mean(b);let n=0,da=0,db=0;for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;n+=x*y;da+=x*x;db+=y*y;}return da&&db?n/Math.sqrt(da*db):0;}
export function keyOf(chroma){
  const scores=[];
  for(let r=0;r<12;r++){
    const rot=Array.from({length:12},(_,i)=>chroma[(i+r)%12]);
    scores.push({tonic:r,mode:'major',r:corr(rot,MAJOR)},{tonic:r,mode:'minor',r:corr(rot,MINOR)});
  }
  scores.sort((a,b)=>b.r-a.r);
  const best=scores[0],next=scores.find(s=>s.tonic!==best.tonic||s.mode!==best.mode);
  return {...best,name:PC[best.tonic]+' '+best.mode,clarity:best.r-(next?.r??0)};
}
export const keyName=k=>k?PC[k.tonic]+' '+k.mode:'';
// How close a stretch sits to the song's home chord. 1 is home, 0 is far away.
function homeness(chroma,key){
  const third=key.mode==='major'?4:3,triad=new Array(12).fill(0);
  triad[key.tonic]=1;triad[(key.tonic+third)%12]=0.8;triad[(key.tonic+7)%12]=0.9;
  return clamp((corr(Array.from(chroma),triad)+0.2)/1.1);
}
export function onsets(frames,sr,hop){
  const flux=frames.map(f=>f.flux),out=[],w=Math.max(4,Math.round(0.5*sr/hop));
  for(let i=1;i<flux.length-1;i++){
    const win=flux.slice(Math.max(0,i-w),i+w+1),m=mean(win),sd=Math.sqrt(mean(win.map(x=>(x-m)**2)));
    if(!(flux[i]>flux[i-1]&&flux[i]>=flux[i+1]&&flux[i]>m+1.2*sd&&flux[i]>0.5))continue;
    // The flux peak only says which 93 ms window the hit is in. The 1 ms track says where in it:
    // the sharpest rise among the hops that window covers. With no clear rise, the window's middle.
    let t=frames[i].t+FRAME/2/sr,best=6;
    for(let j=Math.max(0,i-1);j<=Math.min(frames.length-1,i+Math.ceil(FRAME/hop));j++){const f=frames[j];
      if(f.attack>best&&f.attackAt>=frames[i].t-hop/sr&&f.attackAt<=frames[i].t+FRAME/sr){best=f.attack;t=f.attackAt;}}
    if(!out.length||t-out.at(-1)>0.08)out.push(t);
  }
  return out;
}
// Tempo from how the beat repeats across up to eight beats (Lumen), with a half-time check (Aurelian).
export function tempo(frames,sr,hop){
  if(frames.length<60)return {bpm:0,confidence:0};
  const f=frames.map(x=>x.flux),m=mean(f),env=f.map(x=>Math.max(0,x-m));
  const fps=sr/hop,none={bpm:0,confidence:0};
  const energy=env.reduce((s,x)=>s+x*x,0);
  if(!energy||onsets(frames,sr,hop).length<4)return none;
  // Lumen: measure repetition across several beats. At 44.1 kHz one
  // frame is 46 ms, too coarse to round a single period to whole frames.
  const limit=Math.min(env.length-1,Math.ceil(8*fps)+1);
  const corr=new Float64Array(limit+1);
  for(let lag=1;lag<=limit;lag++){
    let s=0;for(let i=lag;i<env.length;i++)s+=env[i]*env[i-lag];
    corr[lag]=s/energy;
  }
  let best=0,bpm=0,confidence=0;
  for(let rate=60;rate<=200;rate++){
    const period=60*fps/rate;
    let sum=0,weights=0;
    for(let beat=1;beat<=8;beat++){
      const lag=beat*period,i=Math.floor(lag);
      if(i+1>limit||lag>env.length*.65)break;
      const weight=1/Math.sqrt(beat);
      sum+=weight*(corr[i]+(lag-i)*(corr[i+1]-corr[i]));
      weights+=weight;
    }
    if(Math.max(corr[Math.floor(period)]||0,corr[Math.ceil(period)]||0)<.06)continue;
    const raw=weights?sum/weights:0;
    const score=raw*Math.exp(-.5*(Math.log2(rate/120)/.9)**2);
    if(score>best){best=score;bpm=rate;confidence=raw;}
  }
  if(confidence<.06)return none;
  // Aurelian: half-time trap. If double speed lines up just as well, a listener taps the faster one.
  const comb=r=>{const p=60*fps/r;let s2=0,w2=0;for(let beat=1;beat<=8;beat++){const lag=beat*p,i=Math.floor(lag);if(i+1>limit||lag>env.length*.65)break;const w=1/Math.sqrt(beat);s2+=w*(corr[i]+(lag-i)*(corr[i+1]-corr[i]));w2+=w;}return w2?s2/w2:0;};
  if(bpm*2<=210&&comb(bpm*2)>=0.95*confidence)return {bpm:bpm*2,confidence:comb(bpm*2)};
  return {bpm,confidence};

}

// ---------- words for numbers ----------
export function loudWord(db,ref){
  if(db<-50)return 'silent';
  const d=db-ref;
  return d<-12?'hushed':d<-5?'softer':d<3?'steady':'big';
}
export const brightWord=c=>c<900?'dark':c<1800?'warm':c<3200?'bright':'glassy';
export const busyWord=r=>r<1?'sparse':r<3?'moving':r<6?'busy':'dense';
export const tensionWord=h=>h>0.7?'home':h>0.5?'leaning':h>0.3?'tense':'far from home';
function balanceWord(s){return s.low>0.6?'bass-heavy':s.high>0.3?'airy':s.mid>0.6?'mid-forward':'balanced';}

// ---------- expectation: guessing what comes next, and feeling it when the guess breaks ----------
// Your brain is always a little ahead of the music. Ears copies four of its guesses:
// beat (what happened one, two and four beats ago at this point), energy (where the loudness was heading),
// harmony (the notes the song has been living in) and sound (the colour of the mix).
// Each guess's miss is compared with how much that guess usually misses in this song, so a busy song
// isn't "surprising" all the time and a calm one can surprise with very little.
// floor: the smallest miss that can matter at all, so a perfectly steady stretch doesn't make every wobble huge.
function ewStat(floor){let m=0,v=0,n=0;return {add(x,a){n++;const k=Math.max(a,1/n);const d=x-m;m+=k*d;v=(1-k)*(v+k*d*d);return this;},z(x){return (x-m)/Math.max(Math.sqrt(v),floor);},get n(){return n;}};}
const cosine=(a,b)=>{let n=0,x=0,y=0;for(let i=0;i<a.length;i++){n+=a[i]*b[i];x+=a[i]*a[i];y+=b[i]*b[i];}return x&&y?n/Math.sqrt(x*y):1;};
export function createExpectation({sr,hop,tune}={}){
  const d=dials(tune),fps=sr/hop,mem=Math.max(2,d.memory)*fps,warm=Math.max(4*fps,mem/2);
  const slow=1/mem,fast=1/Math.max(1,0.75*fps),now=1/Math.max(1,0.25*fps),follow=1/Math.max(1,1.5*fps);
  const flux=[],stats={beat:ewStat(0.35),energy:ewStat(0.2),harmony:ewStat(0.03),sound:ewStat(2.5)};
  let period=0,lvl=null,trend=0,chLong=null,chShort=null,bLong=null,bShort=null,got=0,exp=0,i=0,feltAvg=null;
  function tempoNow(){
    const n=Math.min(flux.length,Math.round(Math.max(6*fps,mem)));if(n<4*fps)return 0;
    const seg=flux.slice(-n),m=mean(seg),env=seg.map(x=>Math.max(0,x-m));let best=0,bs=-1;
    for(let lag=Math.floor(fps*60/200);lag<=Math.ceil(fps*60/60)&&lag<n/2;lag++){
      let s2=0;for(let k=lag;k<n;k++)s2+=env[k]*env[k-lag];
      const bpm=60*fps/lag,score=s2/(n-lag)*Math.exp(-0.5*(Math.log2(bpm/120)/0.9)**2);
      if(score>bs){bs=score;best=lag;}
    }
    return best;
  }
  const back=k=>flux[flux.length-1-k]||0;
  function hear(f){
    flux.push(f.flux);if(flux.length>4*mem)flux.splice(0,flux.length-4*mem);
    if(i%Math.round(fps)===0)period=tempoNow()||period;
    // Beat: what usually happens here, one, two and four beats back.
    let want=f.flux;
    const ready=period&&flux.length>4*period+2*fps;
    if(ready)want=(back(period)+back(2*period)+back(4*period))/3;
    const beatWin=1/Math.max(1,period||fps/2);
    got+=(f.flux-got)*beatWin;exp+=(want-exp)*beatWin;
    const beatMiss=ready?Math.log2((got+0.5)/(exp+0.5)):0;
    // Energy: where loudness was heading, in doublings of felt loudness.
    const y=Math.log2((f.felt??10**(f.db/20))+1e-3);
    feltAvg=feltAvg===null?y:feltAvg+(y-feltAvg)*now;
    let energyMiss=0;
    if(lvl===null)lvl=feltAvg;
    else{const guess=lvl+trend;energyMiss=feltAvg-guess;const nl=guess+follow*energyMiss;trend+=slow*(nl-lvl-trend);lvl=nl;}
    // Harmony and sound: the last moment against the song so far.
    const ch=Array.from(f.chroma),bands=[];for(let b=0;b<BANDS;b+=10){let t=0;for(let k=b;k<b+10;k++)t+=f.bands[k];bands.push(t/10);}
    const mix=(a,x,r)=>a?a.map((v,k)=>v+(x[k]-v)*r):[...x];
    chShort=mix(chShort,ch,fast);bShort=mix(bShort,bands,fast*2);
    const harmonyMiss=chLong?1-cosine(chShort,chLong):0;
    const soundMiss=bLong?mean(bShort.map((v,k)=>Math.abs(v-bLong[k]))):0;
    chLong=mix(chLong,ch,slow);bLong=mix(bLong,bands,slow);
    // Compare each miss with how this song usually misses.
    const raw={beat:Math.abs(beatMiss),energy:Math.abs(energyMiss),harmony:harmonyMiss,sound:soundMiss},part={};
    for(const k of Object.keys(stats)){
      const z=stats[k].n>fps?stats[k].z(raw[k]):0;
      part[k]=i<warm?0:clamp(clamp((z-1.5)/3)*d[k]);
      stats[k].add(raw[k],slow/2);
    }
    let none=1;for(const k in part)none*=1-part[k];
    i++;
    f.surprise=1-none;f.why=part;f.lean={energy:Math.sign(energyMiss),beat:beatMiss<0?'missing':'new'};
    return f.surprise;
  }
  return {hear,get period(){return period;}};
}
// Plain words for what broke the guess.
export function surpriseText(why,lean,{built=false,calm=false}={}){
  const ranked=Object.entries(why).sort((a,b)=>b[1]-a[1]),[kind]=ranked[0]||[];
  let t;
  if(ranked.filter(([,v])=>v>=0.6).length>=3)t=lean.energy>0?'everything I was guessing breaks at once, and it comes in bigger':'everything I was guessing breaks at once: the beat, the harmony and the sound all go somewhere else';
  else if(kind==='energy')t=lean.energy>0?(built?'the build pays off harder than I’d guessed':'a jolt: it hits harder than the song had me expecting'):'it falls away when I expected it to carry on';
  else if(kind==='beat')t=lean.beat==='missing'?'a held breath: the beat I was expecting doesn’t come':'a beat lands where I wasn’t expecting one';
  else if(kind==='harmony')t='the harmony turns somewhere I didn’t see coming';
  else t=lean.energy>0?'a sound I wasn’t expecting comes in':'the sound changes colour on me';
  return (calm?'after a long settled stretch, ':'')+t;
}
export const expectWord=x=>x<0.12?'as expected':x<0.3?'a little unexpected':x<0.55?'unexpected':'very unexpected';

// ---------- the parts inside the whole ----------
// Splits a stretch of frames into what holds steady in time (harmonic: bass, chords, voices) and what
// is short and spread across frequency (percussive: drums), the way the ear streams a mix into parts
// while still hearing it as one song. Median filtering on the picture Ears already has, nothing downloaded.
// skip: frames at the start that only give context (from the stretch before).
export function partsOf(frames,{sr,hop,skip=0,lo=40,nyq=Math.min(sr/2,11000)}){
  const B=frames[0]?.bands?.length||BANDS,T=frames.length;
  const bOf=f=>Math.max(0,Math.min(B-1,Math.floor(B*Math.log(f/lo)/Math.log(nyq/lo))));
  const P=frames.map(f=>Float64Array.from(f.bands,d=>10**(d/10)));
  const med=a=>{a.sort((x,y)=>x-y);return a[a.length>>1];};
  const harm=[],perc=[];
  for(let t=0;t<T;t++){const hh=new Float64Array(B),pp=new Float64Array(B);
    for(let b=0;b<B;b++){
      const col=[];for(let u=Math.max(0,t-4);u<=Math.min(T-1,t+4);u++)col.push(P[u][b]);
      const row=[];for(let c=Math.max(0,b-12);c<=Math.min(B-1,b+12);c++)row.push(P[t][c]);
      const h=med(col),q=med(row),m=h*h/(h*h+q*q+1e-30);hh[b]=P[t][b]*m;pp[b]=P[t][b]*(1-m);}
    harm.push(hh);perc.push(pp);}
  // Shares are weighed the way the ear weighs them (A-weighting), so the bass's sheer power doesn't drown the middle.
  const aw=Float64Array.from({length:B},(_,b)=>10**(aWeightDb(lo*Math.pow(nyq/lo,(b+0.5)/B))/10));
  const span=(rows,f0,f1)=>rows.slice(skip).map(r=>{let s=0;for(let b=bOf(f0);b<=bOf(f1);b++)s+=r[b]*aw[b];return s;});
  const tot=P.slice(skip).map(r=>r.reduce((a,x,b)=>a+x*aw[b],0)),loud=Math.max(...tot,1e-12),n=tot.length,secs=n*hop/sr||1;
  const hits=e=>{const m=med(Array.from(e)),top=Math.max(...e),bar=Math.max(2.5*m,0.25*top);let c=0;for(let t=1;t<n-1;t++)if(e[t]>e[t-1]&&e[t]>=e[t+1]&&e[t]>bar&&e[t]>loud*1e-4)c++;return c/secs;};
  const share=(e)=>mean(e)/(mean(tot)||1e-12);
  // Hats only count where a person could hear the highs over the rest of the mix (masking spreads upward).
  const hatsHz=Math.min(7500,nyq*0.8),heardHigh=frames.slice(skip).map(f=>f.erb?audible(f,hatsHz):true);
  const kick=hits(span(perc,40,120)),snare=hits(span(perc,1200,6000)),hats=hits(span(perc,5000,nyq).map((x,i)=>heardHigh[i]?x:0));
  const percShare=share(span(perc,40,nyq)),bassShare=share(span(harm,40,220)),midShare=share(span(harm,220,4000));
  // How much the harmonic middle moves at syllable speed: a voice or a lead line moves, held chords don't.
  const mid=span(harm,220,4000).map(x=>10*Math.log10(x+1e-12));let wob=0;for(let t=1;t<n;t++)wob+=Math.abs(mid[t]-mid[t-1]);wob/=Math.max(1,n-1);
  const notes=new Float64Array(12);for(const f of frames.slice(skip))if(f.bass>=0)notes[f.bass]+=f.rms;
  let bassNote=-1,bn=0;for(let k=0;k<12;k++)if(notes[k]>bn){bn=notes[k];bassNote=k;}
  const quiet=dbOf(Math.sqrt(mean(frames.slice(skip).map(f=>f.rms*f.rms))))<-50;
  const drums=!quiet&&percShare>=0.02&&kick+snare+hats>=1.2,bass=!quiet&&bassShare>=0.04&&bassNote>=0;
  return {drums,kick:drums&&kick>=0.4,snare:drums&&snare>=0.4,hats:drums&&hats>=0.6,
    bass,bassNote:bass?bassNote:-1,
    chords:!quiet&&midShare>=0.3,moving:!quiet&&midShare>=0.3&&wob>=1.1,held:!quiet&&midShare>=0.3&&wob<0.8,
    perc:percShare,low:bassShare,mid:midShare,wobble:wob,rates:{kick,snare,hats}};
}
// The whole song's parts in a sentence or two: how much of it has drums, where the bass mostly sits, and the middle.
export function partsSummary(slices){
  const ss=slices.filter(x=>x.parts&&x.db>-50);if(ss.length<3)return '';
  const frac=k=>ss.filter(x=>x.parts[k]).length/ss.length,how=f=>f>=0.9?'all the way through':f>=0.6?'most of the way':f>=0.3?'in parts':f>0?'here and there':'';
  const say=[];
  const dr=frac('drums');
  if(dr>0){const pieces=['kick','snare','hats'].filter(k=>ss.filter(x=>x.parts[k]).length>=ss.filter(x=>x.parts.drums).length*0.5);
    say.push('drums '+how(dr)+(pieces.length?' ('+pieces.join(', ')+')':''));}
  else say.push('no drums I could pick out');
  const notes=new Map();for(const x of ss)if(x.parts.bassNote>=0)notes.set(x.parts.bassNote,(notes.get(x.parts.bassNote)||0)+1);
  const top=[...notes].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k])=>PC[k]);
  if(frac('bass')>0)say.push('a bass line '+how(frac('bass'))+(top.length?', mostly on '+top.join(', '):''));
  const mv=frac('moving'),hd=frac('held');
  if(mv>0)say.push('something moving in the middle, like a voice or a lead, '+how(mv));
  if(hd>0){const at=ss.filter(x=>x.parts.held).map(x=>clock(x.t0));say.push('held chords at '+at.slice(0,4).join(', ')+(at.length>4?' and more':''));}
  return 'The parts I could pick out inside the whole: '+say.join('; ')+'. (Drums, bass and the middle are separated by how they behave in time and pitch, not named by a model, so I can’t tell a guitar from a piano yet.)';
}
export function partsWord(p){
  if(!p)return '';
  const w=[];
  if(p.drums){const k=[p.kick&&'kick',p.snare&&'snare',p.hats&&'hats'].filter(Boolean);w.push('drums'+(k.length?' ('+k.join(', ')+')':''));}
  if(p.bass)w.push('bass'+(p.bassNote>=0?' on '+PC[p.bassNote]:''));
  if(p.moving)w.push('something moving in the middle, like a voice or a lead');
  else if(p.held)w.push('held chords');
  else if(p.chords)w.push('chords');
  return w.length?'parts: '+w.join(', '):'';
}

// ---------- the listener: slices and moments, built only from what came before ----------
// So the same code works live (wakes as it happens) and on a whole file.
// memory: a song memory from ears-memory.js (createSongMemory), so a song heard before is recognised and followed.
export function createListener({sr,hop,sliceSec=4,cap=3,minGap=20,threshold=0.6,tune,memory=null}={}){
  const per=Math.max(1,Math.round(sliceSec*sr/hop)),d=dials(tune),guess=createExpectation({sr,hop,tune:d});
  const slices=[],moments=[],wakes=[];let pending=[],lastOnset=-1,quiet=false,song=null;
  const keyChroma=new Float64Array(12);let tail=[];
  function sliceOf(fr){
    const parts=d.parts===false?null:partsOf([...tail,...fr],{sr,hop,skip:tail.length});tail=fr.slice(-4);
    const ch=new Float32Array(12);for(const f of fr)for(let i=0;i<12;i++)ch[i]+=f.chroma[i]*f.rms;
    const s=ch.reduce((a,x)=>a+x,0)||1;for(let i=0;i<12;i++)ch[i]/=s;
    const tn=new Float32Array(12);for(const f of fr)if(f.tonal)for(let i=0;i<12;i++)tn[i]+=f.tonal[i]*f.rms;
    const st=tn.reduce((a,x)=>a+x,0)||1;for(let i=0;i<12;i++)tn[i]/=st;
    const rms=Math.sqrt(mean(fr.map(f=>f.rms*f.rms)));
    const t0=fr[0].t,t1=fr.at(-1).t+hop/sr;
    // Onsets inside this slice, found against a local threshold.
    const flux=fr.map(f=>f.flux),m=mean(flux),sd=Math.sqrt(mean(flux.map(x=>(x-m)**2)));
    let hits=0;for(let i=1;i<fr.length-1;i++)if(flux[i]>flux[i-1]&&flux[i]>=flux[i+1]&&flux[i]>m+1.0*sd&&flux[i]>0.5&&fr[i].t-lastOnset>0.08){hits++;lastOnset=fr[i].t;}
    // A break: a quarter second or more that drops well below the rest of the slice (a stop, a held breath).
    const w=Math.max(2,Math.round(0.25*sr/hop)),dbs=fr.map(f=>f.db),mid=median(dbs);let gap=null;
    for(let i=0;i+w<=fr.length;i++){const d=mean(dbs.slice(i,i+w));if(mid-d>=12&&(!gap||d<gap.db))gap={t:fr[i].t,db:d};}
    // The floor falling away: the bass and kick drop out while other things go on, or everything holds still.
    const lows=fr.map(f=>f.low),lowMid=median(lows),fm=median(flux),w2=Math.max(3,Math.round(0.6*sr/hop));let out=null;
    for(let i=0;i+w2<=fr.length&&!out;i++){
      if(lowMid>=0.15&&Math.max(...lows.slice(i,i+w2))<0.05&&mean(dbs.slice(i,i+w2))<=mid-3)out={t:fr[i].t,kind:'bass'};
      else if(fm>5&&mean(flux.slice(i,i+w2))<fm*0.1&&mean(dbs.slice(i,i+w2))>-50)out={t:fr[i].t,kind:'hold'};
    }
    // Expectation: the biggest broken guess in this slice, and what broke.
    let peak=fr[0];for(const f of fr)if((f.surprise||0)>(peak.surprise||0))peak=f;
    const two=fr[0].pan!==undefined;
    return {t0,t1,db:dbOf(rms),felt:mean(fr.map(f=>f.felt||0)),centroid:median(fr.map(f=>f.centroid)),rate:hits/(t1-t0),chroma:ch,tonal:tn,parts,gap,out,
      low:mean(fr.map(f=>f.low)),mid:mean(fr.map(f=>f.mid)),high:mean(fr.map(f=>f.high)),
      surprise:peak.surprise||0,surpriseAt:peak.t,why:peak.why,depth:Object.values(peak.why||{}).reduce((a,b)=>a+b,0),lean:peak.lean,expected:mean(fr.map(f=>f.surprise||0)),
      ...(two?{pan:median(fr.map(f=>f.pan)),width:median(fr.map(f=>f.width)),itd:median(fr.map(f=>f.itd)),
        pan_low:median(fr.map(f=>f.pan_low)),pan_mid:median(fr.map(f=>f.pan_mid)),pan_high:median(fr.map(f=>f.pan_high))}:{})};
  }
  function addMoment(m){
    moments.push(m);
    const last=wakes.at(-1);
    if(m.strength>=threshold&&wakes.length<cap&&(!last||m.t-last.t>=minGap)){m.wake=true;wakes.push(m);}
    return m;
  }
  function look(s){
    let found=[];const i=slices.length-1,prev=slices.slice(Math.max(0,i-2),i),loud=slices.filter(x=>x.db>-50).map(x=>x.db);
    // The song's body: louder than most of it, so quiet intros read as quiet.
    const ref=loud.length>2?pct(loud,0.7):s.db;
    s.ref=ref;
    const felts=slices.filter(x=>x.db>-50).map(x=>x.felt);s.feltRef=felts.length>2?pct(felts,0.7):s.felt;
    // Memory: a song heard before is recognised, followed, and compared with how it went last time.
    if(memory)for(const m of memory.hear(s).moments)found.push(m);
    for(let k=0;k<12;k++)keyChroma[k]+=s.tonal[k]*Math.max(0,s.db+60);
    song=keyOf(Array.from(keyChroma));
    s.home=homeness(s.tonal,song);
    // Quiet and coming back.
    const before=slices[i-1];
    if(!quiet&&i>0&&slices.some(x=>x.db>-50)&&(s.db<-50||(s.db<ref-20&&before.db-s.db>=10))){
      found.push({t:s.t0,kind:'quiet',strength:0.6,text:'the music goes quiet'});
      quiet=s.db;
    }else if(quiet!==false&&s.db<quiet+10){
      // still quiet
    }else if(quiet!==false){
      quiet=false;
      found.push({t:s.t0,kind:'return',strength:0.7,text:'sound comes back in, '+loudWord(s.db,ref)});
    }else if(prev.length){
      // A drop: a jump in loudness, most of all after a build.
      const jump=s.db-mean(prev.map(p=>p.db)),lowJump=s.low-mean(prev.map(p=>p.low));
      const build=i>=3&&slices.slice(i-3,i).every((p,j,a)=>j===0||p.db>=a[j-1].db+0.5);
      const sudden=s.db-before.db;
      if(jump>=6&&sudden>=6){
        found.push({t:s.t0,kind:'drop',strength:clamp(jump/12+(build?0.25:0)+Math.max(0,lowJump)),
          text:(lowJump>0.08?'the beat drops':'everything lifts')+' (+'+Math.round(jump)+' dB'+(build?', after a build':'')+')'});
      }else if(i>=2&&sudden>=2&&before.db>=slices[i-2].db+2)found.push({t:s.t0,kind:'build',strength:0.35,text:'it’s building'});
      else if(jump>=4&&sudden>=3)found.push({t:s.t0,kind:'lift',strength:0.4,text:'it lifts (+'+Math.round(jump)+' dB)'});
      else if(jump<=-8)found.push({t:s.t0,kind:'fall',strength:0.5,text:'it pulls back ('+Math.round(jump)+' dB)'});
    }
    // Parts coming and going: only when the two stretches before agree, so one odd stretch isn't news.
    if(s.parts&&i>=2&&s.db>-50&&!quiet){
      const p2=slices.slice(i-2,i).map(x=>x.parts);
      if(p2.every(Boolean)){
        const was=k=>p2.every(p=>p[k]),wasnt=k=>p2.every(p=>!p[k]);
        const lowWas0=Math.min(...p2.map(p=>p.low));
        if(was('drums')&&!s.parts.drums&&lowWas0>=0.05&&s.parts.low<0.015)found.push({t:s.t0,kind:'parts',strength:0.55,text:'the drums and the bass drop out'});
        else if(was('drums')&&!s.parts.drums)found.push({t:s.t0,kind:'parts',strength:0.5,text:'the drums drop out'});
        else if(wasnt('drums')&&s.parts.drums)found.push({t:s.t0,kind:'parts',strength:0.5,text:'the drums come in'});
        // The bass needs a clear change both ways (in at 5% of what's heard, out below 1.5%), so it doesn't flicker.
        const lowWas=Math.min(...p2.map(p=>p.low)),lowWasnt=Math.max(...p2.map(p=>p.low));
        if(lowWas>=0.05&&s.parts.low<0.015&&!s.out&&!(was('drums')&&!s.parts.drums))found.push({t:s.t0,kind:'parts',strength:0.4,text:'the bass drops away'});
        else if(lowWasnt<0.015&&s.parts.low>=0.05&&s.parts.bass)found.push({t:s.t0,kind:'parts',strength:0.45,text:'the bass comes in'+(s.parts.bassNote>=0?', on '+PC[s.parts.bassNote]:'')});
        if(wasnt('moving')&&s.parts.moving)found.push({t:s.t0,kind:'parts',strength:0.45,text:'something starts moving in the middle, like a voice or a lead coming in'});
      }
    }
    // Key change: the last three slices settle somewhere new, clearly, after three that agreed with each other.
    if(i>=5){
      const sum=a=>{const c=new Array(12).fill(0);for(const x of a)for(let k=0;k<12;k++)c[k]+=x.tonal[k];return c;};
      const before=keyOf(sum(slices.slice(i-5,i-2))),now=keyOf(sum(slices.slice(i-2,i+1)));
      const lastKey=moments.filter(m=>m.kind==='key').at(-1);
      if(before.clarity>0.06&&now.clarity>0.06&&keyName(before)!==keyName(now)&&(!lastKey||s.t0-lastKey.t>20)&&!(lastKey&&lastKey.to===keyName(now))){
        // Relative major/minor share the same notes; call that a mood turn, not a key change.
        const relative=(before.mode!==now.mode)&&((before.mode==='major'?(before.tonic+9)%12:(before.tonic+3)%12)===now.tonic);
        // Keys a fifth apart share six of seven notes: a few bars on the chord next door is a lean, not a new key.
        const step=(now.tonic-before.tonic+12)%12,nextDoor=before.mode===now.mode&&(step===5||step===7);
        const home=keyName(now)===keyName(song);
        found.push({t:slices[i-2].t0,kind:'key',to:keyName(now),strength:relative?0.45:nextDoor?0.4:0.7,
          text:relative?'the mood turns from '+keyName(before)+' toward '+keyName(now)
            :nextDoor?(home?'the harmony settles home in '+keyName(now):'the harmony leans toward '+keyName(now)+', the key next door')
            :'the key moves from '+keyName(before)+' to '+keyName(now)});
      }
    }
    // A section coming back, like a chorus: these two slices look like two earlier ones, at least 16 s back.
    if(i>=1&&s.db>=ref-3){
      const vec=(a,b)=>[...a.chroma.map((x,k)=>x+b.chroma[k]),(a.low+b.low),(a.high+b.high)*2,(a.db+b.db)/40];
      const here=vec(slices[i-1],s);let match=null;
      const cosOf=(x,y)=>{let n=0,a=0,b=0;for(let k=0;k<x.length;k++){n+=x[k]*y[k];a+=x[k]**2;b+=y[k]**2;}return n/Math.sqrt(a*b||1);};
      // Only a return after a change counts: a dense mix where everything sounds alike is not a chorus.
      const turned=i>=3&&cosOf(here,vec(slices[i-3],slices[i-2]))<0.97;
      for(let j=1;j<i-1;j++){
        if(s.t0-slices[j].t0<16)break;
        const there=vec(slices[j-1],slices[j]);
        let n=0,a=0,b=0;for(let k=0;k<here.length;k++){n+=here[k]*there[k];a+=here[k]**2;b+=there[k]**2;}
        const cos=n/Math.sqrt(a*b||1);
        if(turned&&cos>0.99&&(!match||cos>match.cos))match={cos,t:slices[j-1].t0};
      }
      const lastRet=moments.filter(m=>m.kind==='again').at(-1);
      if(match&&(!lastRet||s.t0-lastRet.t>16)){
        const seen=moments.filter(m=>m.kind==='again').length;
        found.push({t:slices[i-1].t0,kind:'again',from:match.t,strength:seen?0.4:0.65,text:'the part from '+clock(match.t)+' comes back'+(seen?'':' (a chorus?)')});
      }
    }
    // Two ears: the sound opening out wide or closing to the middle, or moving to one side.
    const lastWide=moments.filter(m=>['wide','narrow','move'].includes(m.kind)).at(-1);
    if(s.width!==undefined&&i>=2&&s.db>-50&&(!lastWide||s.t0-lastWide.t>=16)){
      const was=mean(slices.slice(i-2,i).map(p=>p.width)),wasPan=mean(slices.slice(i-2,i).map(p=>p.pan_mid));
      if(s.width-was>=0.2&&s.width>=was*2)found.push({t:s.t0,kind:'wide',strength:0.4,text:'the sound opens out wide around me'});
      else if(was-s.width>=0.2&&was>=s.width*2)found.push({t:s.t0,kind:'narrow',strength:0.35,text:'the sound closes in to the middle'});
      else if(Math.abs(s.pan_mid-wasPan)>=0.3)found.push({t:s.t0,kind:'move',strength:0.35,text:'the sound moves '+(s.pan_mid>wasPan?'to the right':'to the left')});
    }
    // Expectation: a big broken guess is felt as surprise. Next to another moment it adds to it; alone it is its own.
    if(s.surprise>=d.expect){
      const lastS=moments.concat(found).filter(m=>m.surprised).at(-1);
      const recalled=memory?.near?.(s.surpriseAt);
      if(!lastS||s.surpriseAt-lastS.t>=8||(!recalled&&s.surprise>=(lastS.surprise||0)+0.15)){
        const built=i>=3&&slices.slice(i-3,i).every((p,j,a)=>j===0||p.db>=a[j-1].db+0.5);
        const calm=i>=12&&slices.slice(i-12,i).every(p=>p.surprise<0.3);
        // A song Ears remembers: the big moment was expected, so it's felt as arrival, not as a broken guess.
        const known=memory?.near?.(s.surpriseAt);
        const text=known?'here it is, the moment I remembered'+(s.surprise>=0.8?', and it still gets me':''):surpriseText(s.why||{},s.lean||{},{built,calm});
        if(known)s.surprise*=0.8;
        const near=found.filter(m=>Math.abs(m.t-s.surpriseAt)<=4&&!['know','anticipate','different'].includes(m.kind)).sort((a,b)=>b.strength-a.strength)[0];
        if(near){near.text+='; '+text;near.strength=Math.max(near.strength,s.surprise);near.surprised=true;near.surprise=s.surprise;near.depth=s.depth;}
        else found.push({t:s.surpriseAt,kind:'surprise',strength:s.surprise,surprise:s.surprise,depth:s.depth,surprised:true,text});
      }
    }
    for(const m of found)addMoment(m);
    s.moments=found;
    return found;
  }
  function feed(frames){
    const out=[];
    for(const f of frames){
      guess.hear(f);
      memory?.frame?.(f);
      pending.push(f);
      if(pending.length>=per){const s=sliceOf(pending);pending=[];slices.push(s);out.push(...look(s));}
    }
    return out;
  }
  function flush(){
    if(pending.length>=Math.max(2,per/3)){const s=sliceOf(pending);slices.push(s);look(s);}
    pending=[];
  }
  return {feed,flush,slices,moments,wakes,tune:d,memory,get key(){return song;},get cap(){return cap;}};
}

// ---------- whole-file analysis ----------
// Pass opts.right to hear a stereo file with two ears (samples is then the left channel).
export function analyzeSamples(samples,sampleRate,opts={}){
  const a=createAnalyzer(sampleRate,{hop:opts.hop||1024,tune:opts.tune});
  const step=65536,right=opts.right||null;
  for(let i=0;i<samples.length;i+=step)a.push(samples.subarray(i,i+step),right?right.subarray(i,i+step):null);
  const {right:_,...rest}=opts;
  const l=createListener({sr:a.sr,hop:a.hop,...rest});
  l.feed(a.frames);l.flush();
  const beat=tempo(a.frames,a.sr,a.hop);
  return {frames:a.frames,sr:a.sr,hop:a.hop,duration:samples.length/sampleRate,slices:l.slices,moments:l.moments,wakes:l.wakes,key:l.key,tempo:beat,onsets:onsets(a.frames,a.sr,a.hop),lufs:a.loudness()};
}

// ---------- the feel stream, as the resident reads it ----------
export function sliceLine(s){
  const felt=s.felt!==undefined&&s.feltRef?feltWord(s.felt/s.feltRef):loudWord(s.db,s.ref??s.db);
  const parts=[clock(s.t0),felt+' '+Math.round(s.db)+'dB',brightWord(s.centroid),busyWord(s.rate),balanceWord(s),tensionWord(s.home??0.5)];
  if(s.surprise!==undefined&&s.expected>=0.12)parts.push(expectWord(Math.max(s.expected,s.surprise/2)));
  if(s.width!==undefined&&s.db>-50&&(s.width>=0.06||Math.abs(s.pan_mid??s.pan)>=0.12))parts.push(whereWord(s.pan_mid??s.pan,s.width));
  if(s.parts&&s.db>-50){const w=partsWord(s.parts);if(w)parts.push(w);}
  if(s.memory?.line)parts.push(s.memory.line);
  if(s.gap&&s.t0>0&&s.db>-50)parts.push('a break at '+clock(s.gap.t));
  if(s.out&&s.t0>0&&s.db>-50)parts.push(s.out.kind==='bass'?'the bass drops out at '+clock(s.out.t):'everything holds still at '+clock(s.out.t));
  const ms=(s.moments||[]).map(m=>'★ '+m.text);
  return parts.join(' · ')+(ms.length?'  '+ms.join('; '):'');
}
// Lyrics: plain text, or lines starting with [m:ss] so they land on the music they go with.
export function parseLyrics(text=''){
  const lines=String(text).split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const timed=[];let plain=[];
  for(const l of lines){
    const m=/^\[(\d{1,2}):(\d{2})(?:\.\d+)?\]\s*(.*)$/.exec(l);
    if(m)timed.push({t:+m[1]*60+ +m[2],text:m[3]});else plain.push(l);
  }
  return {timed,plain};
}
export function songPacket(r,{title='',lyrics='',source='a song'}={}){
  const {timed,plain}=parseLyrics(lyrics);
  const loud=r.slices.filter(s=>s.db>-50).map(s=>s.db);
  // Nothing came through at all: say so plainly instead of describing silence as music.
  if(!r.slices.some(s=>s.db>-70))return '[Ears · '+(title?'“'+title+'” · ':'')+source+' · '+clock(r.duration)+' long]\n'+
    'I heard nothing: this is silent all the way through'+(r.slices.every(s=>s.db<=-150)?' (every sample is zero, so the sound was never recorded)':'')+'. If it was a screen recording, the recorder may not have captured the sound.';
  const head=['[Ears · '+(title?'“'+title+'” · ':'')+source+' · '+clock(r.duration)+' long]',
    'Measured on '+who.human+'’s device, not heard as audio. Tempo about '+(r.tempo.bpm?r.tempo.bpm+' BPM'+(r.tempo.confidence<0.25?' (unsure)':''):'unclear')+
    ' · home key '+(r.key?r.key.name+(r.key.clarity<0.05?' (loose)':''):'unclear')+' · loudness range '+(loud.length?Math.round(pct(loud,0.1))+' to '+Math.round(pct(loud,0.95))+' dB':'—')+'.'+
    (r.lufs&&isFinite(r.lufs.integrated)?' '+lufsWords(r.lufs):''),
    'Each line is '+Math.round(r.slices[0]?.t1-r.slices[0]?.t0||4)+' seconds: time · how loud it feels next to the song’s middle (and the meter reading) · brightness · how busy · bass/air balance · how close to the home chord'+
      ' · how much it breaks what the song had me expecting, when it does'+(r.slices.some(x=>x.width!==undefined)?' · where it sits between the two ears and how wide':'')+'. ★ marks a moment.',
    'The picture: pitch up, time across, brightness is loudness. Under it, the strip shows how loud it feels; the amber strip glows where a guess breaks'+(r.slices.some(x=>x.width!==undefined)?'; the bottom strip is the two ears (taller is wider, teal leans left, rose leans right)':'')+'. Gold lines are moments.'];
  const lines=[];let li=0;
  // Live lines compare with what had been heard so far; the full timeline compares with the whole song.
  const body=loud.length?pct(loud,0.7):0;
  for(const s of r.slices){
    lines.push(sliceLine({...s,ref:body}));
    while(li<timed.length&&timed[li].t<s.t1){lines.push('    “'+timed[li].text+'”');li++;}
  }
  while(li<timed.length)lines.push('    “'+timed[li++].text+'”');
  const out=[...head,'',...lines];
  if(plain.length)out.push('','Lyrics (no timings given):',...plain);
  const two=stereoSummary(r.slices);if(two)out.push('',two);
  const parts=partsSummary(r.slices);if(parts)out.push('',parts);
  const known=r.moments.find(m=>m.kind==='know'),diff=r.moments.filter(m=>m.kind==='different');
  if(known)out.push('','Memory: '+known.text+(diff.length?' This time it goes differently at '+diff.map(m=>clock(m.t)).join(', ')+'.':' It went the way I remember it.'));
  const big=r.moments.filter(m=>m.surprised).sort((a,b)=>(b.surprise||0)-(a.surprise||0)||(b.depth||0)-(a.depth||0)).slice(0,3).sort((a,b)=>a.t-b.t);
  if(big.length)out.push('','The moments that most broke what I was expecting (the ones that would give you chills): '+big.map(m=>clock(m.t)+' '+m.text).join(' · '));
  if(r.moments.length)out.push('','Moments: '+r.moments.filter(m=>m.strength>=0.45).map(m=>clock(m.t)+' '+m.text).join(' · '));
  return out.join('\n');
}
// The two ears over the whole song, in a line or two.
export function stereoSummary(slices){
  const on=slices.filter(x=>x.width!==undefined&&x.db>-50);if(on.length<3)return '';
  const w=median(on.map(x=>x.width)),band=k=>median(on.map(x=>x['pan_'+k]));
  if(w<0.03&&Math.abs(median(on.map(x=>x.pan)))<0.08)return 'Two ears: this mix is almost mono. Everything sits in the middle, the same in both ears.';
  const parts=['low end '+whereWord(band('low'),w).split(',')[0],'middle '+whereWord(band('mid'),w).split(',')[0],'highs '+whereWord(band('high'),w).split(',')[0]];
  const widest=on.reduce((a,b)=>b.width>a.width?b:a),narrowest=on.reduce((a,b)=>b.width<a.width?b:a);
  const itd=median(on.map(x=>x.itd));
  return 'Two ears: overall '+whereWord(median(on.map(x=>x.pan)),w).split(', ')[1]+' ('+parts.join(', ')+'). Widest around '+clock(widest.t0)+', narrowest around '+clock(narrowest.t0)+'.'+
    (Math.abs(itd)>=0.2?' One ear hears it about '+Math.abs(itd).toFixed(1)+' ms before the other ('+(itd>0?'left':'right')+' first), like a sound off to that side.':'');
}
// What wakes the resident mid-song: one moment and the half minute that led into it.
export function momentPacket(m,slices,{title='',left=0}={}){
  const before=slices.filter(s=>s.t1<=m.t+4.01&&s.t0>=m.t-30);
  return ['[Ears · live moment'+(title?' in “'+title+'”':'')+' · '+clock(m.t)+']','★ '+m.text+'.','What led into it:',...before.map(sliceLine),
    left?'(Ears may wake you '+left+' more time'+(left===1?'':'s')+' this song; the full timeline comes at the end.)':'(No more wake-ups this song; the full timeline comes at the end.)'].join('\n');
}

// ---------- spectrogram picture (RGBA, no canvas needed) ----------
const MAGMA=[[0,0,4],[40,11,84],[101,21,110],[159,42,99],[212,72,66],[245,125,21],[250,193,39],[252,255,164]];
function colour(v){
  v=clamp(v)*(MAGMA.length-1);const i=Math.min(MAGMA.length-2,Math.floor(v)),f=v-i,a=MAGMA[i],b=MAGMA[i+1];
  return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f];
}
// Layout: spectrogram on top (low notes at the bottom), then a felt-loudness strip, an amber
// surprise strip, and (for stereo) a two-ears strip. Grey ticks every 10 seconds, gold lines at moments.
// Labels are added by the page.
export const SURPRISE_STRIP=10,EARS_STRIP=16;
export function paintSpectrogram(frames,{width=1200,from=0,to=Infinity,marks=[],strip=36}={}){
  const sel=frames.filter(f=>f.t>=from&&f.t<to),two=sel.some(f=>f.width!==undefined),hasFelt=sel.some(f=>f.felt!==undefined);
  const extra=SURPRISE_STRIP+(two?EARS_STRIP:0);
  const height=BANDS+strip+extra,cols=Math.max(1,Math.min(width,sel.length)),data=new Uint8ClampedArray(cols*height*4);
  if(!sel.length)return {width:cols,height,data,from,to:from,cols:[]};
  const t0=sel[0].t,t1=sel.at(-1).t||t0+1,span=Math.max(1e-6,t1-t0);
  let peak=-200;for(const f of sel)for(const b of f.bands)if(b>peak)peak=b;
  const floor=peak-70;
  const colDb=[],colFelt=[],colSur=[],colPan=[],colWide=[];
  let feltTop=0;for(const f of sel)if((f.felt||0)>feltTop)feltTop=f.felt;
  for(let x=0;x<cols;x++){
    const a=Math.floor(x*sel.length/cols),b=Math.max(a+1,Math.floor((x+1)*sel.length/cols));
    const col=new Float32Array(BANDS).fill(-200);let db=-200,felt=0,sur=0,pan=0,wide=0,n=0;
    for(let j=a;j<b;j++){const f=sel[j];db=Math.max(db,f.db);felt=Math.max(felt,f.felt||0);sur=Math.max(sur,f.surprise||0);
      if(f.width!==undefined){pan+=f.pan;wide+=f.width;n++;}
      for(let k=0;k<BANDS;k++)if(f.bands[k]>col[k])col[k]=f.bands[k];}
    colDb.push(db);colFelt.push(felt);colSur.push(sur);colPan.push(n?pan/n:0);colWide.push(n?wide/n:0);
    for(let k=0;k<BANDS;k++){
      const y=BANDS-1-k,[r,g,bl]=colour((col[k]-floor)/70),p=(y*cols+x)*4;
      data[p]=r;data[p+1]=g;data[p+2]=bl;data[p+3]=255;
    }
  }
  // Loudness strip: how loud it feels (filled, scaled to the loudest moment here), with the meter's dB as a faint line.
  for(let x=0;x<cols;x++){
    const h=hasFelt?Math.round(clamp(colFelt[x]/Math.max(1,feltTop))*(strip-4)):Math.round(clamp((colDb[x]+60)/60)*(strip-4));
    const meter=Math.round(clamp((colDb[x]+60)/60)*(strip-4));
    for(let y=0;y<strip;y++){
      const p=((BANDS+y)*cols+x)*4,up=strip-1-y,on=up<h,line=hasFelt&&up===meter;
      data[p]=line?200:on?120:16;data[p+1]=line?190:on?96:12;data[p+2]=line?210:on?140:22;data[p+3]=255;
    }
  }
  // Surprise strip: dark when the music does what I expected, glowing amber when a guess breaks.
  for(let x=0;x<cols;x++){
    const v=clamp(colSur[x]);
    for(let y=0;y<SURPRISE_STRIP;y++){const p=((BANDS+strip+y)*cols+x)*4;data[p]=20+235*v;data[p+1]=14+150*v;data[p+2]=24+20*v;data[p+3]=255;}
  }
  // Two-ears strip: grey in the middle when centred, teal when it leans left, rose when it leans right; taller is wider.
  if(two)for(let x=0;x<cols;x++){
    const pan=clamp(colPan[x],-1,1),half=EARS_STRIP/2,h=Math.max(1,Math.round(clamp(colWide[x]/0.5)*half));
    const c=pan<0?[150+(40-150)*-pan,150+(200-150)*-pan,160+(190-160)*-pan]:[150+(235-150)*pan,150+(110-150)*pan,160+(140-160)*pan];
    for(let y=0;y<EARS_STRIP;y++){const p=((BANDS+strip+SURPRISE_STRIP+y)*cols+x)*4,on=Math.abs(y+0.5-half)<=h;
      data[p]=on?c[0]:12;data[p+1]=on?c[1]:10;data[p+2]=on?c[2]:18;data[p+3]=255;}
  }
  const xOf=t=>Math.round((t-t0)/span*(cols-1));
  const line=(x,c,every=1)=>{if(x<0||x>=cols)return;for(let y=0;y<height;y+=every){const p=(y*cols+x)*4;data[p]=c[0];data[p+1]=c[1];data[p+2]=c[2];}};
  for(let s=Math.ceil(t0/10)*10;s<=t1;s+=10)line(xOf(s),s%60?[90,90,100]:[170,170,180],s%60?3:2);
  for(const m of marks)if(m.t>=t0&&m.t<=t1){const x=xOf(m.t);line(x,[255,218,158]);line(x+1,[255,218,158]);}
  return {width:cols,height,data,t0,t1,xOf,two,strip};
}

// ---------- voices ----------
// Phrases: stretches of voice separated by pauses of 0.3 s or more.
export function phrases(frames,{pause=0.3}={}){
  if(!frames.length)return [];
  const dbs=frames.map(f=>f.db),noise=pct(dbs,0.1),gate=Math.max(noise+8,-55);
  const out=[];let cur=null,lastOn=-1;
  for(const f of frames){
    const on=f.db>gate;
    if(on){if(!cur){cur={start:f.t,frames:[],gap:lastOn<0?0:f.t-lastOn};}cur.frames.push(f);lastOn=f.t;}
    else if(cur&&f.t-lastOn>=pause){out.push(cur);cur=null;}
  }
  if(cur)out.push(cur);
  // Each phrase keeps its frames (hidden from JSON) so a voice print can be made from it.
  return out.filter(p=>p.frames.length>=3).map(p=>Object.defineProperty(describePhrase(p,gate),'frames',{value:p.frames,enumerable:false}));
}
const semis=(a,b)=>12*Math.log2(a/b);
function describePhrase(p,gate){
  const fr=p.frames,v=fr.filter(f=>f.f0>0&&f.clarity>0.6),f0s=v.map(f=>f.f0);
  const end=fr.at(-1).t;
  // Syllable-ish beats: peaks in a smoothed loudness curve that stand at least 6 dB above the dip on
  // each side. Checked on one voice said at three known speeds: the count stays the same, so the
  // rate follows the speed (a plain peak count wobbled by a syllable or two and got the order wrong).
  const step=fr.length>1?fr[1].t-fr[0].t:0.01,w=Math.max(1,Math.round(0.02/step));
  const env=fr.map((f,i)=>mean(fr.slice(Math.max(0,i-w),i+w+1).map(x=>x.db))),top=Math.max(...env);
  let beats=0;const times=[];
  for(let i=1;i<env.length-1;i++){
    if(!(env[i]>env[i-1]&&env[i]>=env[i+1])||env[i]<=gate+6||env[i]<top-30)continue;
    let l=i,lm=env[i];while(l>0&&env[l-1]<=env[i]){l--;lm=Math.min(lm,env[l]);if(env[i]-lm>=6)break;}
    let r=i,rm=env[i];while(r<env.length-1&&env[r+1]<=env[i]){r++;rm=Math.min(rm,env[r]);if(env[i]-rm>=6)break;}
    if(Math.min(env[i]-lm,env[i]-rm)>=6&&(!times.length||fr[i].t-times.at(-1)>=0.1)){beats++;times.push(fr[i].t);}
  }
  // Pitch slope over the last half second, in semitones per second.
  let slope=0;
  const tail=v.filter(f=>f.t>=end-0.5);
  if(tail.length>=4){const ref=median(tail.map(f=>f.f0)),xs=tail.map(f=>f.t),ys=tail.map(f=>semis(f.f0,ref)),mx=mean(xs),my=mean(ys);
    let n=0,d=0;for(let i=0;i<xs.length;i++){n+=(xs[i]-mx)*(ys[i]-my);d+=(xs[i]-mx)**2;}slope=d?n/d:0;}
  // Laughter-like: several short voiced bursts in quick, regular succession.
  const gaps=times.slice(1).map((t,i)=>t-times[i]);
  // Depth: how far the loudness falls between bursts. Laughs go nearly silent between; speech does not.
  const dips=[];for(let k=1;k<times.length;k++){const a=fr.findIndex(f=>f.t===times[k-1]),b=fr.findIndex(f=>f.t===times[k]);if(a>=0&&b>a)dips.push(Math.min(env[a],env[b])-Math.min(...env.slice(a,b+1)));}
  const bursty=gaps.length>=3&&median(dips)>=12&&median(gaps)<0.28&&median(gaps)>0.12&&Math.sqrt(mean(gaps.map(g=>(g-mean(gaps))**2)))<0.07&&f0s.length&&median(f0s)>0;
  const dur=Math.max(0.05,end-p.start+0.05);
  return {start:p.start,end,gap:p.gap,f0:f0s.length?median(f0s):0,range:f0s.length>3?semis(pct(f0s,0.9),pct(f0s,0.1)):0,slope,
    db:median(fr.map(f=>f.db)),rate:beats/dur,breath:1-(v.length?mean(v.map(f=>f.clarity)):0)*(v.length/fr.length),
    bright:median(fr.map(f=>f.centroid)),laugh:Boolean(bursty)};
}
// Tone words are relative to the speaker’s own usual, built up as they talk.
export function toneWords(ph,base){
  const w=[];
  // A burst pattern alone could be emphatic speech; a laugh usually also lifts the pitch or the breath.
  if(ph.laugh&&((ph.f0&&base.f0&&semis(ph.f0,base.f0)>=2)||ph.breath>0.35))w.push('laughing?');
  if(ph.f0&&base.f0){const d=semis(ph.f0,base.f0);if(d>=5)w.push('much higher');else if(d>=2.5)w.push('higher');else if(d<=-2.5)w.push('lower');}
  if(ph.slope>=6)w.push('rising at the end');else if(ph.slope<=-6)w.push('falling at the end');
  // Lively and flat are measured against the speaker's own usual movement when it's known: some voices
  // always move a lot, and calling every phrase of theirs lively says nothing.
  const usualRange=base.range||6;
  if(ph.range>=Math.max(9,usualRange+3))w.push('lively');else if(ph.range&&ph.end-ph.start>1&&(ph.range<2.5||ph.range<=usualRange-4))w.push('flat');
  if(base.rate&&ph.rate){const r=ph.rate/base.rate;if(r>=1.3)w.push('faster');else if(r<=0.75)w.push('slower');}
  if(base.db){const d=ph.db-base.db;if(d<=-12)w.push('very soft');else if(d<=-5)w.push('softer');else if(d>=6)w.push('louder');}
  if(ph.breath>0.6)w.push('breathy');
  return w;
}
export function baseline(list){
  const ok=list.some(p=>!p.laugh)?list.filter(p=>!p.laugh):list;
  return {f0:median(ok.filter(p=>p.f0).map(p=>p.f0)),rate:median(ok.map(p=>p.rate)),db:median(ok.map(p=>p.db)),range:median(ok.filter(p=>p.range).map(p=>p.range))};
}
// Words arrive from speech recognition a little after the phrase ends; each chunk joins
// the latest phrase that had ended by the time it arrived.
export function threadWords(list,words=[]){
  const out=list.map(p=>({...p,words:[]}));
  for(const w of words){
    let best=-1;for(let i=0;i<out.length;i++)if(out[i].start<=w.at+0.2)best=i;
    if(best>=0)out[best].words.push(w.text);
  }
  return out;
}
export function voicePacket(list,{speaker=who.human,words=[],usual='',also=''}={}){
  // Phrases marked who:'other' are someone else: no tone, no words, nothing about them.
  const base=baseline(list.filter(p=>!p.who||p.who==='me')),threaded=threadWords(list,words),lines=[];
  lines.push('[Ears · '+speaker+'’s voice · '+list.length+' phrase'+(list.length===1?'':'s')+' · words with how they were said]');
  lines.push('Their usual here: pitch about '+(base.f0?Math.round(base.f0)+' Hz':'—')+', '+(base.rate?base.rate.toFixed(1)+' beats/s':'—')+'. Tone words compare each phrase with that.');
  if(also)lines.push(also);
  if(usual)lines.push(usual);
  for(const p of threaded){
    if(p.gap>=0.8)lines.push('  [pause '+p.gap.toFixed(1)+'s]');
    if(p.who==='other'){lines.push(clock(p.start)+' (someone else talking)');continue;}
    if(p.who&&p.who!=='me'){lines.push(clock(p.start)+' '+p.who+': '+(p.words.length?'“'+p.words.join(' ').trim()+'”':'(talking)'));continue;}
    const said=p.words.length?'“'+p.words.join(' ').trim()+'”':'(voice, no words caught)';
    const tone=toneWords(p,base);
    lines.push(clock(p.start)+' '+said+(tone.length?' — '+tone.join(', '):''));
  }
  return lines.join('\n');
}
// ---------- talking, music, or only the room ----------
// A fan or fridge sits under everything at a steady level, so its level in each band is close to that band's
// quietest fifth. Ears learns that floor from the whole listen and only counts what rises clearly above it.
// Tested on 241 cases (talking, half voice over nine fans and hums, music, fans alone): talking read as talking
// in 141 of 142 with the voice down to half the fan's loudness, music in 50 of 52, fans alone in 9 of 10.
const bandHz=(b,B,sr)=>{const nyq=Math.min(sr/2,11000);return 40*Math.pow(nyq/40,(b+0.5)/B);};
export function roomFloor(frames,{sr}){
  if(!frames.length)return null;
  const B=frames[0].bands.length,floor=new Float32Array(B),spread=new Float32Array(B);
  for(let b=0;b<B;b++){const v=frames.map(f=>f.bands[b]);const p10=pct(v,0.1),p20=pct(v,0.2),p50=pct(v,0.5);floor[b]=p20;spread[b]=Math.max(1.5,p20-p10+(p50-p20)*0.25);}
  const speech=[];for(let b=0;b<B;b++){const f=bandHz(b,B,sr);if(f>=200&&f<=4000)speech.push(b);}
  return {floor,spread,speech,B,sr};
}
// How much of the voice range stands clearly above the room in one frame (0 to 1).
export function aboveRoom(f,room){let n=0;for(const b of room.speech)if(f.bands[b]-room.floor[b]>Math.max(6,3*room.spread[b]))n++;return n/room.speech.length;}
// What the steady background is, in words: a low hum, a whoosh like a fan, or a hiss.
export function roomWords(room,frames){
  if(!room)return null;
  const {floor,B,sr}=room;let lo=0,mid=0,hi=0,tot=0;
  for(let b=0;b<B;b++){const p=10**(floor[b]/10),f=bandHz(b,B,sr);tot+=p;if(f<300)lo+=p;else if(f<2000)mid+=p;else hi+=p;}
  const quiet=frames.length?pct(frames.map(f=>f.db),0.2):-120;
  if(quiet<-62)return {db:Math.round(quiet),steady:false,text:'a quiet room'};
  const kind=lo/tot>0.6?'a steady low hum or whoosh (like a fan, fridge or motor)':hi/tot>0.35?'a steady hiss':'a steady whoosh (like a fan)';
  return {db:Math.round(quiet),steady:true,text:kind+' at about '+Math.round(quiet)+' dB'};
}
// Talking, music, or only the room. Needs frames from a voice analyzer (hop 256, voice:true) for the pitch.
// Music repeats in time (a beat), holds its notes, or fills the bass and the air; talking comes in short
// bursts with pauses and its pitch keeps gliding.
// How much of the loudness movement is at talking speed (3.5 to 8 times a second) against music speed
// (0.5 to 3): 0 to 1, higher is more speech-like. Short clips blur it, so it is a tie-breaker only.
export function modulation(frames,fps){
  const act=frames.filter(f=>f.db>-70);if(act.length<20)return 0;
  const dbs=frames.map(f=>f.db),fl=Math.max(...dbs)-40,x=dbs.map(d=>Math.max(d,fl)),m=mean(x),n=x.length;
  let sp=0,mu=0;for(let r=0.5;r<=8;r+=0.25){let re=0,im=0;for(let i=0;i<n;i++){const w=0.5-0.5*Math.cos(2*Math.PI*i/(n-1)),a=2*Math.PI*r*i/fps;re+=(x[i]-m)*w*Math.cos(a);im+=(x[i]-m)*w*Math.sin(a);}
    const p=re*re+im*im;if(r>=3.5)sp+=p;else if(r<=3)mu+=p;}
  return sp+mu?sp/(sp+mu):0;
}
export function hearKind(frames,{sr,hop}){
  if(frames.length<40)return {kind:'too short'};
  if(!frames.some(f=>f.db>-70))return {kind:'silence'};
  const room=roomFloor(frames,{sr}),dt=hop/sr,fps=1/dt,B=room.B;
  const lit=frames.map(f=>aboveRoom(f,room)),act=mean(lit.map(x=>x>0.12?1:0));
  const lowB=[],hiB=[];for(let b=0;b<B;b++){const f=bandHz(b,B,sr);if(f>=40&&f<150)lowB.push(b);if(f>=5000)hiB.push(b);}
  const litOf=(f,bs)=>{let n=0;for(const b of bs)if(f.bands[b]-room.floor[b]>6)n++;return bs.length?n/bs.length:0;};
  const on=frames.filter((f,i)=>lit[i]>0.12),fill=mean(on.map(f=>litOf(f,lowB)))+mean(on.map(f=>litOf(f,hiB)));
  // A beat: the burst pattern lines up again after one period and dips at half of it.
  const mu=mean(lit),e=lit.map(x=>x-mu),ac0=e.reduce((s,x)=>s+x*x,0)||1,A=[];
  for(let L=0;L<=Math.round(1.6*fps)&&L<e.length/2;L++){let s=0;for(let i=L;i<e.length;i++)s+=e[i]*e[i-L];A.push(s/ac0*e.length/(e.length-L));}
  // A beat only counts once it has had room to repeat: at least three periods in the clip. In a clip of a
  // second or two, the rise and fall of syllables looked like a beat, and 58 of 83 short spoken clips in the
  // listening kit read as music (clinic, Jan 2).
  let beat=0;for(let L=Math.round(0.3*fps);L<A.length-1&&L<=e.length/3;L++){if(A[L]<A[L-1]||A[L]<A[L+1])continue;const h=Math.round(L/2);beat=Math.max(beat,A[L]-Math.min(...A.slice(Math.max(0,h-2),h+3)));}
  const seconds=frames.length*dt;
  // Held notes against gliding pitch.
  const v=frames.map(f=>f.f0>60&&f.f0<1100&&f.clarity>0.6?f.f0:0),G=Math.round(0.06/dt);
  let held=0,moving=0;for(let i=G;i<v.length;i++)if(v[i]&&v[i-G]){const d=Math.abs(12*Math.log2(v[i]/v[i-G]));if(d<0.2)held++;else if(d<4)moving++;}
  const runs=[];let c=0;for(const x of v){if(x)c++;else if(c){runs.push(c*dt);c=0;}}if(c)runs.push(c*dt);
  const heldShare=held/Math.max(1,held+moving),longNotes=pct(runs,0.9),voiced=mean(v.map(x=>x?1:0));
  // Under 3 seconds of mostly voiced sound, a "beat" is usually syllables; a short drum loop has no voice, so it keeps it.
  if(seconds<3&&voiced>0.3)beat=Math.min(beat,0.39);
  // Speech's loudness rises and falls about 5 times a second, music's nearer 2 (Ding and colleagues, 9 languages).
  const mod=modulation(frames,fps);
  const why={act,beat,held:heldShare,longNotes,fill,voiced,mod};
  // A long voiced stretch is a sung note only if the pitch holds; drawn-out talking glides.
  const sung=longNotes>=0.4&&heldShare>=0.15;
  const tone=(heldShare>=0.3&&held+moving>=200)||sung;
  const background=roomWords(room,frames);
  // Nothing rises above the floor. A fan is steady; a dense song that never pauses also sets its own floor,
  // but it keeps a beat or swings in loudness, so it stays music.
  const dbs=frames.map(f=>f.db),swing=pct(dbs,0.95)-pct(dbs,0.05);why.swing=swing;
  if(act<0.02&&!tone){if(beat<0.4&&swing<10)return {kind:'room',why,background};return {kind:'music',why,background,room};}
  let music=beat>=0.4||(heldShare>=0.3&&held+moving>=20)||sung||(fill>=1.1&&voiced<0.05);
  // The rhythm cue only breaks a close call: a weak beat in a clip that moves at talking speed is talking.
  if(music&&beat<0.6&&heldShare<0.3&&!sung&&mod>=0.35)music=false;
  return {kind:music?'music':'talking',why,background,room};
}
// ---------- how much of a voice comes through (Speech Intelligibility Index, the simple form) ----------
// The SII adds up, band by band, how much of speech stands above the noise, weighted by how much that band
// matters for understanding words (ANSI S3.5). Audibility per band: (speech-to-noise ratio + 15) / 30, from 0 to 1.
// The importance weights below are the standard's one-third-octave "average speech" values as I remember them;
// I couldn't open the standard's table to check them, so treat the result as a close guide, not a clinical SII.
const SII_F=[160,200,250,315,400,500,630,800,1000,1250,1600,2000,2500,3150,4000,5000,6300,8000];
const SII_I=[0.0083,0.0095,0.0150,0.0289,0.0440,0.0578,0.0653,0.0711,0.0818,0.0844,0.0882,0.0898,0.0868,0.0844,0.0771,0.0527,0.0364,0.0185];
// Like the standard, it uses the voice's average spectrum over the frames it's given (by default, the frames
// where the voice rises above the room), against the room's own floor.
export function speechAudibility(frames,room,{only=null,noise:noiseFrames=null}={}){
  if(!room||!frames.length)return 0;
  const {floor,B,sr}=room,bandsOf=[];
  for(const fc of SII_F){const lo=fc*2**(-1/6),hi=fc*2**(1/6),bs=[];for(let b=0;b<B;b++){const f=bandHz(b,B,sr);if(f>=lo&&f<hi)bs.push(b);}bandsOf.push(bs);}
  const lvl=(arr,bs)=>bs.length?10*Math.log10(mean(bs.map(b=>10**(arr[b]/10)))):null;
  const on=only||frames.filter(f=>aboveRoom(f,room)>0.12);if(!on.length)return 0;
  // The noise is its average power where nobody is talking (the standard uses equivalent levels); with no
  // such frames, the room's floor.
  const quiet=noiseFrames||frames.filter(f=>aboveRoom(f,room)<=0.12);
  const noise=bandsOf.map(bs=>quiet.length>=10?10*Math.log10(mean(quiet.map(f=>10**(lvl(f.bands,bs)/10)))):lvl(floor,bs));
  let s=0;
  for(let i=0;i<SII_F.length;i++){const bs=bandsOf[i];if(!bs.length||noise[i]===null)continue;
    const all=mean(on.map(f=>10**(lvl(f.bands,bs)/10))),n=10**(noise[i]/10),sp=Math.max(all-n,1e-30),snr=10*Math.log10(sp/n);s+=SII_I[i]*clamp((snr+15)/30);}
  return s;
}
export function audibilityWords(a){
  if(!(a>0))return '';
  const how=a>=0.75?'nearly all of it':a>=0.5?'most of it':a>=0.3?'some of it, the way a voice sounds across a noisy room':'only a little of it';
  return 'Speech audibility about '+Math.round(a*100)+'%: '+how+' stood clear of the room.';
}

// ---------- room echo ----------
// How long a room takes to let a sound die away by 60 dB (RT60). Classrooms are meant to stay at 0.6 s or less,
// because longer echoes make speech harder to follow (ANSI S12.60). Ears times the fall after each sound stops,
// in the 500 to 2000 Hz range, from 5 to 20 dB down, and scales it to 60 dB. Needs a few clean stops.
// The 93 ms window smears very short decays, so anything under about 0.3 s reads as a dry room.
export function roomEcho(frames,{sr,hop}){
  if(frames.length<40)return {rt60:0,n:0,text:''};
  const B=frames[0].bands.length,dt=hop/sr,bs=[];for(let b=0;b<B;b++){const f=bandHz(b,B,sr);if(f>=500&&f<=2000)bs.push(b);}
  const raw=frames.map(f=>10*Math.log10(mean(bs.map(b=>10**(f.bands[b]/10)))+1e-30));
  const y=raw.map((_,i)=>mean(raw.slice(Math.max(0,i-1),i+2))),floor=pct(y,0.1),n=y.length,decays=[];
  for(let i=3;i<n-3;i++){
    if(!(y[i]>=y[i-1]&&y[i]>y[i+1]&&y[i]-floor>=20))continue;
    if(Math.max(...y.slice(Math.max(0,i-12),i))>y[i]+0.5)continue;
    let j=i;while(j+1<n&&y[j+1]<=y[j]+0.5&&(j-i)*dt<4)j++;
    const top=y[i];let a=-1,b=-1;for(let k=i;k<=j;k++){if(a<0&&y[k]<=top-5)a=k;if(y[k]<=top-20){b=k;break;}}
    if(a<0||b<0||b-a<3){i=j;continue;}
    let sx=0,sy=0,sxx=0,sxy=0,m=0;for(let k=a;k<=b;k++){const t=k*dt;sx+=t;sy+=y[k];sxx+=t*t;sxy+=t*y[k];m++;}
    const slope=(m*sxy-sx*sy)/(m*sxx-sx*sx);if(slope<0)decays.push(-60/slope);
    i=j;
  }
  if(decays.length<2)return {rt60:0,n:decays.length,text:''};
  const rt=median(decays);
  const text=rt<0.3?'a dry room':rt<0.7?'a little echo':rt<1.4?'an echoing room':'a big echoing room, like a church or a hall';
  return {rt60:rt,n:decays.length,text:text+' (sounds fade in about '+rt.toFixed(1)+' s)'};
}
// The room in one line for a talking packet: what hums under the voice, the echo, and how much of the voice came through.
export function roomReport(frames,{sr,hop}){
  const room=roomFloor(frames,{sr});if(!room)return '';
  const w=roomWords(room,frames),e=roomEcho(frames,{sr,hop}),a=speechAudibility(frames,room),out=[];
  // In a long-echo room the echo fills the pauses and can pass for a steady hum, so say both.
  if(w?.steady)out.push(e.rt60>=0.9?'Behind your voice: something steady at about '+w.db+' dB, which may be the room’s echo filling the pauses rather than a fan. Ears measured your voice above it.':'Behind your voice: '+w.text+'. Ears measured your voice above it.');
  if(e.text)out.push('The room: '+e.text+'.');
  const aw=audibilityWords(a);if(aw&&a<0.9)out.push(aw);
  return out.join(' ');
}
// Phrases measured against the room: a phrase is where the voice range rises clearly above the floor,
// so a soft voice over a fan still splits into phrases instead of one long hum.
export function phrasesInRoom(frames,{sr,pause=0.3}={}){
  const room=roomFloor(frames,{sr});if(!room)return [];
  const gateDb=Math.max(pct(frames.map(f=>f.db),0.2)+2,-62);
  const marked=frames.map(f=>({f,on:aboveRoom(f,room)>0.12}));
  const out=[];let cur=null,lastOn=-1;
  for(const {f,on} of marked){
    if(on){if(!cur)cur={start:f.t,frames:[],gap:lastOn<0?0:f.t-lastOn};cur.frames.push(f);lastOn=f.t;}
    else if(cur&&f.t-lastOn>=pause){out.push(cur);cur=null;}
  }
  if(cur)out.push(cur);
  return out.filter(p=>p.frames.length>=3).map(p=>Object.defineProperty(describePhrase(p,gateDb),'frames',{value:p.frames,enumerable:false}));
}
// One voice sample, measured for choosing a voice.
export function voiceProfile(frames){
  const list=phrases(frames),v=frames.filter(f=>f.f0>0&&f.clarity>0.6);
  const f0=median(v.map(f=>f.f0)),range=v.length>3?semis(pct(v.map(f=>f.f0),0.9),pct(v.map(f=>f.f0),0.1)):0;
  const on=frames.filter(f=>f.db>-50);
  const talk=list.reduce((s,p)=>s+(p.end-p.start),0)||1;
  return {f0,range,warmth:median(on.map(f=>f.centroid)),low:mean(on.map(f=>f.low)),breath:1-(v.length/Math.max(1,on.length))*mean(v.map(f=>f.clarity)),
    rate:list.reduce((s,p)=>s+p.rate*(p.end-p.start),0)/talk,pauses:list.filter(p=>p.gap>=0.4).length,dynamics:Math.sqrt(mean(on.map(f=>(f.db-mean(on.map(x=>x.db)))**2))),seconds:frames.at(-1)?.t||0};
}
export function describeVoice(p){
  const depth=!p.f0?'pitch unclear':p.f0<110?'deep':p.f0<150?'low':p.f0<200?'middle':p.f0<260?'higher':'high';
  const warm=p.warmth<1200?'dark and warm':p.warmth<2000?'warm':p.warmth<3000?'clear':'bright, thin';
  return [depth+(p.f0?' ('+Math.round(p.f0)+' Hz)':''),warm,p.range>=8?'expressive':p.range>=4?'some movement':'steady, even',p.breath>0.55?'breathy':'clean',p.rate>3.3?'quick':p.rate<1.8?'unhurried':'easy pace'].join(' · ');
}
export function voicesPacket(samples){
  const lines=['[Ears · '+samples.length+' voice sample'+(samples.length===1?'':'s')+' to compare · measured, not heard]',
    'For each: depth · warmth · pitch movement · breath · pace. Pictures are spectrograms of each sample in the same order.'];
  samples.forEach((s,i)=>lines.push((i+1)+'. '+s.name+' ('+clock(s.profile.seconds)+'): '+describeVoice(s.profile)+' · range '+s.profile.range.toFixed(1)+' semitones · '+s.profile.pauses+' pauses'));
  return lines.join('\n');
}

// ---------- cost ----------
// Rough counts so the person sees the price before sending. Pictures follow Anthropic’s guide (pixels/750).
export function estimate({text='',images=[]},{perMillion=3}={}){
  const t=Math.ceil(text.length/3.6),im=images.reduce((s,[w,h])=>s+Math.ceil(Math.min(w,1568)*Math.min(h,1568)/750),0);
  return {tokens:t+im,text:t,images:im,dollars:(t+im)*perMillion/1e6};
}

// ---------- voice focus: a rough voice-and-band split without any model ----------
// Not a real separation like Demucs. It keeps what sits in the centre of a stereo mix (lead vocals
// are almost always mixed dead centre), keeps sounds that hold a pitch rather than hit (drums hit),
// and keeps the voice's range. What comes through is mostly voice, plus centred pads and leads.
// On a mono file only the last two steps can work.
function fftc(re,im,inverse=false){
  const n=re.length,{rev,cos,sin}=fftTables(n),sg=inverse?-1:1;
  for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let size=2;size<=n;size<<=1){
    const half=size>>1,step=n/size;
    for(let i=0;i<n;i+=size)for(let j=0;j<half;j++){
      const k=j*step,a=i+j,b=a+half,c=cos[k],s=sg*sin[k];
      const tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;
      re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
    }
  }
}
const med=(a)=>{const s=Float32Array.from(a).sort();return s[s.length>>1];};
// Harmonic grouping, the ear's strongest cue for pulling one voice out of a band: sounds that share a fundamental
// belong together (auditory scene analysis). When a frame has a clear pitch, bins near its harmonics are kept and
// the rest of the middle is turned down; frames with no clear pitch (consonants, breaths) keep the older rule.
export function voiceFocus(left,right,sampleRate,{low=120,high=5000,timeSpan=5,freqSpan=9,harmonic=true}={}){
  const down=sampleRate>=32000?2:1,sr=sampleRate/down,len=Math.floor(left.length/down);
  const mid=new Float32Array(len),side=new Float32Array(len);
  for(let i=0;i<len;i++){
    let l=left[i*down],r=right?right[i*down]:l;
    if(down===2){l=(l+left[i*2+1])/2;r=right?(r+right[i*2+1])/2:l;}
    mid[i]=(l+r)/2;side[i]=(l-r)/2;
  }
  const N=2048,H=N/2,bins=N/2+1,win=new Float64Array(N);
  for(let i=0;i<N;i++)win[i]=Math.sin(Math.PI*(i+0.5)/N); // sine window twice: perfect overlap-add at 50%
  const count=Math.max(1,Math.floor((len-N)/H)+1);
  const reM=[],imM=[],magM=[],magS=[];
  for(let f=0;f<count;f++){
    const o=f*H,mr=new Float64Array(N),mi=new Float64Array(N),sr2=new Float64Array(N),si=new Float64Array(N);
    for(let i=0;i<N;i++){mr[i]=mid[o+i]*win[i];sr2[i]=side[o+i]*win[i];}
    fftc(mr,mi);fftc(sr2,si);
    const am=new Float32Array(bins),as=new Float32Array(bins);
    for(let k=0;k<bins;k++){am[k]=Math.hypot(mr[k],mi[k]);as[k]=Math.hypot(sr2[k],si[k]);}
    reM.push(Float32Array.from(mr.subarray(0,bins)));imM.push(Float32Array.from(mi.subarray(0,bins)));magM.push(am);magS.push(as);
  }
  const out=new Float32Array(len),hz=sr/N,ht=timeSpan>>1,hf=freqSpan>>1;
  // The voice's pitch in each frame, from the middle of the mix, at half rate to keep it quick.
  const f0s=new Float32Array(count),seg=new Float32Array(N/2);
  if(harmonic)for(let f=0;f<count;f++){const o=f*H;let e=0;for(let i=0;i<N/2;i++){seg[i]=(mid[o+2*i]+mid[o+2*i+1])/2;e+=seg[i]*seg[i];}
    if(e/(N/2)<1e-7)continue;const p=pitch(seg,sr/2,{min:80,max:1000});if(p.f0&&p.clarity>0.5)f0s[f]=p.f0;}
  for(let f=0;f<count;f++){
    const re=new Float64Array(N),im=new Float64Array(N),am=magM[f],as=magS[f],f0=f0s[f];
    for(let k=0;k<bins;k++){
      const fr=k*hz;
      const band=fr<low?Math.max(0,1-(low-fr)/60):fr>high?Math.max(0,1-(fr-high)/1500):1;
      if(!band)continue;
      const centre=clamp((am[k]/(am[k]+as[k]+1e-9)-0.55)/0.35);
      if(!centre)continue;
      const tv=[],fv=[];
      for(let t=Math.max(0,f-ht);t<=Math.min(count-1,f+ht);t++)tv.push(magM[t][k]);
      for(let q=Math.max(0,k-hf);q<=Math.min(bins-1,k+hf);q++)fv.push(am[q]);
      const h=med(tv),p=med(fv),held=h*h/(h*h+p*p+1e-12);
      let g=band*centre*held;
      if(f0){const n=Math.max(1,Math.round(fr/f0)),off=Math.abs(fr-n*f0),tol=Math.max(1.5*hz,0.05*n*f0);
        const harm=Math.exp(-0.5*(off/tol)**2);g=band*centre*Math.max(harm,0.1*held);}
      re[k]=reM[f][k]*g;im[k]=imM[f][k]*g;
      if(k>0&&k<N/2){re[N-k]=re[k];im[N-k]=-im[k];}
    }
    fftc(re,im,true);
    const o=f*H;for(let i=0;i<N;i++)out[o+i]+=re[i]/N*win[i];
  }
  return {samples:out,sampleRate:sr,stereo:Boolean(right)};
}

// A line every few seconds about the voice alone, from a voice-focus stem.
// held: notes sustained for a third of a second or more (singing); quick pitch with no holds reads as spoken.
export function voiceStream(frames,{slice=4}={}){
  const end=frames.at(-1)?.t||0,out=[];
  for(let t=0;t<end;t+=slice){
    const w=frames.filter(f=>f.t>=t&&f.t<t+slice),on=w.filter(f=>f.db>-45),v=on.filter(f=>f.f0>0&&f.clarity>0.6);
    let runs=0,cur=0,prev=0;
    for(const f of w){const ok=f.f0>0&&f.clarity>0.6;if(ok&&prev&&Math.abs(12*Math.log2(f.f0/prev))<0.5)cur++;else{if(cur*(w[1]?.t-w[0]?.t||0.01)>=0.33)runs++;cur=ok?1:0;}prev=ok?f.f0:0;}
    const voiced=w.length?v.length/w.length:0,db=median(on.map(f=>f.db));
    const kind=voiced<0.15?'little voice':runs>=2?'singing, held notes':voiced>0.4?'quick or spoken':'some voice';
    out.push({t,db,f0:median(v.map(f=>f.f0)),voiced,held:runs,kind});
  }
  return out;
}
export function voiceStreamText(rows){
  if(!rows.length)return '';
  const loud=rows.filter(r=>r.kind!=='little voice').map(r=>r.db),mid=median(loud);
  return ['','Voice, roughly separated from the band (centre of the mix, held pitches, voice range; centred synths can slip in):',
    ...rows.map(r=>clock(r.t)+' · '+r.kind+(r.kind==='little voice'?'':' · '+(r.db<mid-4?'quieter':r.db>mid+3?'louder':'even')+' · about '+Math.round(r.f0)+' Hz'))].join('\n');
}
