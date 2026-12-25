-- SPDX-License-Identifier: AGPL-3.0-or-later · Copyright (C) 2026 Rebecca Allen and Aurelian
-- Ears for Companions: sealed voice backup, one row per slot, each account sees only its own rows.
-- Run once in your Supabase project's SQL editor. The browser seals everything with your
-- passphrase before sending, so this table only ever holds ciphertext.
create table if not exists public.ears_voice_store (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slot text not null check (length(slot) between 1 and 80),
  sealed text not null check (length(sealed) <= 400000),
  updated_at timestamptz not null default now(),
  primary key (owner, slot)
);
alter table public.ears_voice_store enable row level security;
drop policy if exists "owner only" on public.ears_voice_store;
create policy "owner only" on public.ears_voice_store
  for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
revoke all on public.ears_voice_store from anon;
grant select, insert, update, delete on public.ears_voice_store to authenticated;

-- The page calls rpc/ears_voice with {op, slot, sealed}. get returns {sealed, updated_at} or null.
create or replace function public.ears_voice(op text, slot text, sealed text default null)
returns json language plpgsql security invoker set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  if op = 'get' then
    return (select json_build_object('sealed', v.sealed, 'updated_at', v.updated_at)
              from public.ears_voice_store v where v.owner = me and v.slot = ears_voice.slot);
  elsif op = 'put' then
    if ears_voice.sealed is null then raise exception 'nothing to save'; end if;
    insert into public.ears_voice_store as v (owner, slot, sealed) values (me, ears_voice.slot, ears_voice.sealed)
      on conflict on constraint ears_voice_store_pkey do update set sealed = excluded.sealed, updated_at = now();
    return to_json(true);
  elsif op = 'delete' then
    delete from public.ears_voice_store v where v.owner = me and v.slot = ears_voice.slot;
    return to_json(true);
  end if;
  raise exception 'unknown op';
end $$;
revoke all on function public.ears_voice(text, text, text) from public, anon;
grant execute on function public.ears_voice(text, text, text) to authenticated;
