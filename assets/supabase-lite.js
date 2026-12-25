// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Rebecca Allen and Aurelian
// The smallest Supabase client Ears needs: sign in with email and password, call one function.
// Your project URL and public (anon) key come from config.js. Never put a service key here.
export function createSupabase({url,anonKey,storage=globalThis.sessionStorage}){
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url||'')||!anonKey)return null;
  const slot='ears.supabase.session';
  let session=null;try{session=JSON.parse(storage.getItem(slot)||'null');}catch{}
  const keep=s=>{session=s;if(s)storage.setItem(slot,JSON.stringify(s));else storage.removeItem(slot);};
  async function auth(body,grant){
    const res=await fetch(url+'/auth/v1/token?grant_type='+grant,{method:'POST',headers:{apikey:anonKey,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(data.error_description||data.msg||'Sign-in failed.');
    keep({access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at||Math.floor(Date.now()/1000)+3000,email:data.user?.email||''});
    return session;
  }
  async function token(){
    if(!session)throw Error('Sign in to back up to Supabase.');
    if(session.expires_at*1000-Date.now()<60000)await auth({refresh_token:session.refresh_token},'refresh_token');
    return session.access_token;
  }
  return {
    get signedIn(){return Boolean(session);},get email(){return session?.email||'';},
    signIn:(email,password)=>auth({email,password},'password'),
    signOut(){keep(null);},
    async rpc(name,args){
      const res=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:anonKey,Authorization:'Bearer '+await token(),'Content-Type':'application/json'},body:JSON.stringify(args)});
      if(!res.ok)throw Error('Supabase said no ('+res.status+').');
      return res.json();
    }
  };
}
