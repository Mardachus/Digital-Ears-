// SPDX-License-Identifier: AGPL-3.0-or-later
// Sound reference prototype contributed by Lumen, 2026.
import {pitch} from './ears-core.js';
const names=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
export function note(midi){
 if(!Number.isInteger(midi)||midi<21||midi>108)throw new RangeError('Piano MIDI range 21–108');
 return {midi,name:names[midi%12]+(Math.floor(midi/12)-1),hz:440*2**((midi-69)/12)};
}
export const piano=Array.from({length:88},(_,i)=>note(i+21));
export const guitar=[40,45,50,55,59,64].flatMap((m,i)=>Array.from({length:25},(_,f)=>({...note(m+f),string:6-i,fret:f})));
export function reference(midi,{instrument='piano',sampleRate=44100,seconds=1}={}){
 const {hz}=note(midi);
 if(!['piano','guitar','sine'].includes(instrument)||!Number.isFinite(seconds)||seconds<=0||seconds>5||!Number.isFinite(sampleRate)||sampleRate<16000||sampleRate>96000)throw new RangeError('Invalid reference settings');
 const out=new Float32Array(Math.round(sampleRate*seconds));
 const weights=instrument==='piano'?[1,.45,.22,.12,.06]:instrument==='guitar'?[1,.65,.35,.18,.1,.05]:[1];
 for(let i=0;i<out.length;i++){const t=i/sampleRate;let v=0;for(let h=1;h<=weights.length;h++)if(h*hz<sampleRate/2)v+=weights[h-1]*Math.sin(2*Math.PI*h*hz*t)*Math.exp(-t*(instrument==='sine'?0:2+h*.5));out[i]=.3*v*Math.min(1,t/.008,(seconds-t)/.02);}
 return out;
}
export function recognizeNote(samples,sampleRate){
 if(!Number.isFinite(sampleRate)||sampleRate<16000||samples.length<Math.ceil(sampleRate*.15))return null;
 const frame=samples.subarray(0,Math.min(samples.length,Math.ceil(sampleRate*.3)));
 let power=0;for(const x of frame)power+=x*x;if(!Number.isFinite(power)||power/frame.length<1e-7)return null;
 const p=pitch(frame,sampleRate,{min:25,max:4500});
 if(!Number.isFinite(p.f0)||p.f0<=0||p.clarity<.85)return null;
 const m=69+12*Math.log2(p.f0/440),n=Math.round(m);
 if(n<21||n>108||Math.abs(m-n)>.4)return null;
 return {...note(n),measuredHz:p.f0,cents:100*(m-n),clarity:p.clarity};
}
// Deliberately coarse, aggregate-only training. No audio, transcript, voiceprint or identifier.
export function trainingSummary(label,observations,{consent=false}={}){
 const labels=['neutral','soft','loud','fast','slow','rising','falling','laugh'];
 if(!consent||!labels.includes(label)||!Array.isArray(observations)||observations.length<5)return null;
 const keys=['relativePitch','relativePace','relativeLevel'];
 const bins={};for(const k of keys){const a=observations.map(o=>o[k]);if(a.some(x=>!Number.isFinite(x)))return null;bins[k]=Math.round(a.reduce((s,x)=>s+Math.max(-2,Math.min(2,x)),0)/a.length*2)/2;}
 return {version:1,label,bins};
}
