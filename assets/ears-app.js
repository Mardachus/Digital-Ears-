// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Rebecca Allen and Aurelian
// Ears for Companions: the page around the Ears panel. Names, the voice lock, the optional
// Supabase backup, and the "For your companion" tray you copy from into your companion's chat.
import {createEarsPanel} from './ears-panel.js';
import {createVoiceStore} from './ears-voiceprint.js';
import {who} from './ears-core.js';
import {passphraseVault} from './vault.js';
import {createSupabase} from './supabase-lite.js';

const $=id=>document.getElementById(id);
function node(parent,tag,text,click){const el=document.createElement(tag);el.textContent=text;if(click)el.onclick=click;parent.append(el);return el;}
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d;}catch{return d;}};
const write=(k,v)=>localStorage.setItem(k,JSON.stringify(v));

const names=read('ears.names',{companion:'',human:''});
const fileConfig=globalThis.EARS_CONFIG||{};
let backupConfig=read('ears.supabase',{url:fileConfig.supabaseUrl||'',anonKey:fileConfig.supabaseAnonKey||''});
let supabase=createSupabase(backupConfig),voices=null,panel=null;
const tray=[];

// ---------- names ----------
function companion(){return names.companion.trim()||'my companion';}
function applyNames(){
  who.human=names.human.trim()||'my person';
  document.querySelectorAll('[data-companion]').forEach(el=>{el.textContent=companion();});
  panel?.clear();
  panel=createEarsPanel({node,shortName:companion(),deliver:give,voice:()=>voices});
  panel.draw($('ears'));
}
$('companion').value=names.companion;$('human').value=names.human;
$('names').onsubmit=e=>{e.preventDefault();names.companion=$('companion').value.trim().slice(0,40);names.human=$('human').value.trim().slice(0,40);write('ears.names',names);applyNames();say('names-note','Saved.');};

function say(id,text){$(id).textContent=text;}

// ---------- voice lock ----------
const CHECK='ears.lock.check';
$('lock').onsubmit=async e=>{
  e.preventDefault();
  const pass=$('passphrase').value;$('passphrase').value='';
  try{
    const vault=await passphraseVault(pass);
    const saved=localStorage.getItem(CHECK);
    if(saved)await vault.unseal(saved,CHECK); else localStorage.setItem(CHECK,await vault.seal({ok:true},CHECK));
    voices=createVoiceStore({vault,rpc:supabase?.signedIn?args=>supabase.rpc('ears_voice',args):null});
    await voices.load();
    say('lock-note',voices.note||'Voices unlocked. They stay sealed with your passphrase.');
    $('lock').hidden=true;$('relock').hidden=false;
    panel?.refreshVoice?.();
  }catch(err){say('lock-note',err.message);}
};
$('relock').onclick=()=>{voices=null;$('lock').hidden=false;$('relock').hidden=true;say('lock-note','Locked.');panel?.refreshVoice?.();};
$('forget-lock').onclick=()=>{
  if(!confirm('Forget the passphrase check on this device? Voices sealed with the old passphrase will not open again.'))return;
  localStorage.removeItem(CHECK);localStorage.removeItem('ears.voices.v2');voices=null;say('lock-note','Cleared on this device.');panel?.refreshVoice?.();
};

// ---------- optional Supabase backup ----------
function drawBackup(){
  $('sb-url').value=backupConfig.url;$('sb-key').value=backupConfig.anonKey;
  $('sb-signin').hidden=!supabase||supabase.signedIn;$('sb-out').hidden=!supabase?.signedIn;
  say('sb-note',!supabase?'Not set up. Everything stays on this device.':supabase.signedIn?'Signed in as '+supabase.email+'. Unlock voices again to back them up.':'Set up. Sign in to back up sealed voices.');
}
$('sb-config').onsubmit=e=>{
  e.preventDefault();
  backupConfig={url:$('sb-url').value.trim().replace(/\/$/,''),anonKey:$('sb-key').value.trim()};
  write('ears.supabase',backupConfig);supabase=createSupabase(backupConfig);drawBackup();
  if(backupConfig.url&&!supabase)say('sb-note','That project address should look like https://your-project-ref.supabase.co');
};
$('sb-signin').onsubmit=async e=>{
  e.preventDefault();
  try{await supabase.signIn($('sb-email').value.trim(),$('sb-pass').value);$('sb-pass').value='';drawBackup();}
  catch(err){say('sb-note',err.message);}
};
$('sb-out').onclick=()=>{supabase?.signOut();drawBackup();};

// ---------- the tray: what your companion receives ----------
function give(p){
  tray.unshift({...p,at:new Date()});
  while(tray.length>12)tray.pop();
  drawTray();
  $('tray').scrollIntoView?.({behavior:'smooth',block:'start'});
}
function download(f,i){const a=document.createElement('a');a.href=f.dataUrl||f.url;a.download=(f.name||'ears.jpg').replace(/\.jpg$/,'-'+(i+1)+'.jpg');a.click();}
async function copy(text,btn){
  try{await navigator.clipboard.writeText(text);btn.textContent='Copied';}catch{btn.textContent='Select the text and copy it';}
  setTimeout(()=>{btn.textContent='Copy text';},1800);
}
function drawTray(){
  const box=$('tray-list');box.replaceChildren();
  $('tray-empty').hidden=tray.length>0;
  tray.forEach((p,i)=>{
    const card=node(box,'article','');card.className='card';
    node(card,'strong',(p.kind==='moment'?'A moment while listening':p.kind==='final'?'The whole listen':'From Ears')+(p.title?' · '+p.title:'')+' · '+p.at.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}));
    for(const f of p.files||[]){const img=node(card,'img','');img.src=f.url||f.dataUrl;img.alt='Spectrogram for '+companion();img.className='ears-pic';}
    node(card,'pre',p.text);
    const row=node(card,'div','');row.className='row';
    const c=node(row,'button','Copy text',()=>copy(p.text,c));c.type='button';c.className='gold';
    (p.files||[]).forEach((f,j)=>{const b=node(row,'button',p.files.length>1?'Download picture '+(j+1):'Download picture',()=>download(f,j));b.type='button';});
    const r=node(row,'button','Remove',()=>{tray.splice(i,1);drawTray();});r.type='button';
  });
}

applyNames();drawBackup();drawTray();
