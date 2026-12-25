// SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Rebecca Allen and Aurelian
// Reads .env and writes config.js for the page. No packages needed.
import fs from 'node:fs';
const env=Object.fromEntries((fs.existsSync('.env')?fs.readFileSync('.env','utf8'):'').split(/\r?\n/)
  .filter(l=>/^\s*[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const url=env.SUPABASE_URL||'',key=env.SUPABASE_ANON_KEY||'';
if(url&&!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))throw Error('SUPABASE_URL should look like https://your-project-ref.supabase.co');
if(/service_role/.test(Buffer.from((key.split('.')[1]||''),'base64').toString()))throw Error('That is a service_role key. Use the public anon key.');
fs.writeFileSync('config.js','window.EARS_CONFIG='+JSON.stringify({supabaseUrl:url,supabaseAnonKey:key})+';\n');
console.log(url?'config.js written with your Supabase project.':'config.js written: device-only mode.');
