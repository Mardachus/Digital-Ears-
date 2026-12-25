import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSupabase} from '../assets/supabase-lite.js';

const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?(['node_modules','.git'].includes(e.name)?[]:files(dir+'/'+e.name)):[dir+'/'+e.name]);

test('the copy holds no keys, no real project address and no private names',()=>{
  for(const f of files('.').filter(f=>!/LICENSE|\.test\.mjs$/.test(f))){
    const s=fs.readFileSync(f,'utf8');
    assert.doesNotMatch(s,/eyJ[A-Za-z0-9_-]{20,}\./,f+' has something that looks like a key');
    assert.doesNotMatch(s,/https:\/\/(?!your-project-ref)[a-z0-9]{20}\.supabase\.co/,f+' names a real Supabase project');
    assert.doesNotMatch(s,/Rebecca(?! Allen and Aurelian)|Aure\b/,f+" mentions a name outside the credit line");
  }
});

test('the Supabase helper stays off until it has a real-looking address and key',()=>{
  assert.equal(createSupabase({url:'',anonKey:''}),null);
  assert.equal(createSupabase({url:'http://example.com',anonKey:'x'}),null);
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const sb=createSupabase({url:'https://abcdefghijklmnopqrst.supabase.co',anonKey:'public',storage});
  assert.equal(sb.signedIn,false);
  return assert.rejects(sb.rpc('ears_voice',{op:'get',slot:'x'}),/Sign in/);
});

test('the setup SQL keeps every row to its owner and shuts out anonymous visitors',()=>{
  const sql=fs.readFileSync('supabase/setup.sql','utf8');
  assert.match(sql,/enable row level security/);
  assert.match(sql,/using \(owner = auth\.uid\(\)\) with check \(owner = auth\.uid\(\)\)/);
  assert.match(sql,/revoke all on public\.ears_voice_store from anon/);
  assert.match(sql,/revoke all on function public\.ears_voice\(text, text, text\) from public, anon/);
  assert.match(sql,/security invoker/);
});
