-- BipolarChat upgrade — run in Supabase SQL Editor. Take a backup first; test on staging if you can.
-- 1) Edited-message support
alter table public.messages add column if not exists edited_at timestamptz;

-- 2) Membership helper (avoids RLS recursion)
create or replace function public.is_member(cid uuid) returns boolean
language sql security definer stable set search_path=public as $$
  select exists(select 1 from public.conversation_members m where m.conversation_id=cid and m.user_id=auth.uid())
$$;
grant execute on function public.is_member(uuid) to authenticated;

-- 3) FIX: in the old policies "m.conversation_id=conversation_id" compared the column with itself,
--    so any member of ANY chat could read ALL messages/memberships. Qualify the names properly.
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated
  using (public.is_member(messages.conversation_id));

drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages for insert to authenticated
  with check (sender_id=auth.uid() and bot_id is null and public.is_member(messages.conversation_id)
    and (select c.kind<>'channel' or c.owner_id=auth.uid() or exists(select 1 from public.conversation_admins a where a.conversation_id=c.id and a.user_id=auth.uid())
         or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin'))
         from public.conversations c where c.id=messages.conversation_id));

drop policy if exists "members read membership" on public.conversation_members;
create policy "members read membership" on public.conversation_members for select to authenticated
  using (user_id=auth.uid() or public.is_member(conversation_members.conversation_id));

-- 4) Edit / delete own messages
drop policy if exists "edit own messages" on public.messages;
create policy "edit own messages" on public.messages for update to authenticated
  using (sender_id=auth.uid()) with check (sender_id=auth.uid());
drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages for delete to authenticated
  using (sender_id=auth.uid());

-- 5) Realtime (ignore the error if already added)
do $$ begin alter publication supabase_realtime add table public.messages; exception when others then null; end $$;

-- 6) Delete / leave conversations (safe to re-run)
create or replace function public.delete_conversation(cid uuid) returns void
language plpgsql security definer set search_path=public as $$
declare ok boolean;
begin
  select (c.owner_id=auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='owner'))
    into ok from public.conversations c where c.id=cid;
  if not coalesce(ok,false) then raise exception 'not allowed'; end if;
  delete from public.conversations where id=cid;
end $$;
grant execute on function public.delete_conversation(uuid) to authenticated;

create or replace function public.leave_conversation(cid uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  delete from public.conversation_members where conversation_id=cid and user_id=auth.uid();
  if not exists(select 1 from public.conversation_members where conversation_id=cid) then
    delete from public.conversations where id=cid;
  end if;
end $$;
grant execute on function public.leave_conversation(uuid) to authenticated;

-- 7) Reactions
create table if not exists public.message_reactions(
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check(char_length(emoji)<=8),
  created_at timestamptz not null default now(),
  primary key(message_id,user_id,emoji));
alter table public.message_reactions enable row level security;
drop policy if exists "react read" on public.message_reactions;
create policy "react read" on public.message_reactions for select to authenticated
  using (exists(select 1 from public.messages m where m.id=message_reactions.message_id and public.is_member(m.conversation_id)));
drop policy if exists "react add" on public.message_reactions;
create policy "react add" on public.message_reactions for insert to authenticated
  with check (user_id=auth.uid() and exists(select 1 from public.messages m where m.id=message_reactions.message_id and public.is_member(m.conversation_id)));
drop policy if exists "react remove" on public.message_reactions;
create policy "react remove" on public.message_reactions for delete to authenticated using (user_id=auth.uid());
do $$ begin alter publication supabase_realtime add table public.message_reactions; exception when others then null; end $$;
