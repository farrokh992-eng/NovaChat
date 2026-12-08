-- BipolarChat upgrade v7.2 — run in Supabase SQL Editor. Idempotent (safe to re-run).
-- Free plan has no backups: first export your tables (Table Editor -> Export CSV) or run `supabase db dump`.
-- This script only ADDS functions/columns/tables and re-creates 4 policies (messages/membership).

-- ===== helpers =====
alter table public.messages add column if not exists edited_at timestamptz;

create or replace function public.is_member(cid uuid) returns boolean
language sql security definer stable set search_path=public as $$
  select exists(select 1 from public.conversation_members m where m.conversation_id=cid and m.user_id=auth.uid()) $$;
grant execute on function public.is_member(uuid) to authenticated;

create or replace function public.my_admin_level() returns text
language sql security definer stable set search_path=public as $$
  select case
    when exists(select 1 from public.app_settings s where s.owner_user_id=auth.uid())
      or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='owner') then 'owner'
    when exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin') then 'admin'
    else 'user' end $$;
grant execute on function public.my_admin_level() to authenticated;

create or replace function public.is_admin() returns boolean
language sql security definer stable set search_path=public as $$ select public.my_admin_level() in ('owner','admin') $$;
grant execute on function public.is_admin() to authenticated;

-- ===== message / membership policies (fixes self-comparison bug) =====
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated
  using (public.is_member(messages.conversation_id));

drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages for insert to authenticated
  with check (sender_id=auth.uid() and bot_id is null and public.is_member(messages.conversation_id)
    and (select c.kind<>'channel' or c.owner_id=auth.uid() or public.is_admin()
         or exists(select 1 from public.conversation_admins a where a.conversation_id=c.id and a.user_id=auth.uid())
         from public.conversations c where c.id=messages.conversation_id));

drop policy if exists "members read membership" on public.conversation_members;
create policy "members read membership" on public.conversation_members for select to authenticated
  using (user_id=auth.uid() or public.is_member(conversation_members.conversation_id));

drop policy if exists "edit own messages" on public.messages;
create policy "edit own messages" on public.messages for update to authenticated using (sender_id=auth.uid()) with check (sender_id=auth.uid());
drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages for delete to authenticated using (sender_id=auth.uid());

-- ===== bots: readable by clients + avatars =====
alter table public.bot_accounts add column if not exists avatar_url text;
grant select on public.bot_accounts to authenticated;
drop policy if exists "bots authenticated read" on public.bot_accounts;
create policy "bots authenticated read" on public.bot_accounts for select to authenticated using (enabled);

insert into public.bot_accounts(username,display_name,description,bot_type,is_verified,enabled)
values('reports','BipolarChat Reports','ربات گزارش‌ها؛ گزارش‌های کاربران برای مدیران اینجا می‌آید.','system',true,true)
on conflict do nothing;
update public.bot_accounts set avatar_url='data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNTYgMjU2Ij48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImEiIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiM1YjNkZjUiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxNGI4ZmYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48cmVjdCB3aWR0aD0iMjU2IiBoZWlnaHQ9IjI1NiIgZmlsbD0idXJsKCNhKSIvPjxwYXRoIGQ9Ik0xMjggNTRjLTMwIDAtNTAgMjItNTAgNTJ2MzBjMCAxMi02IDIwLTE0IDMwaDEyOGMtOC0xMC0xNC0xOC0xNC0zMHYtMzBjMC0zMC0yMC01Mi01MC01MnoiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJNMTEwIDE4MmExOCAxOCAwIDAgMCAzNiAweiIgZmlsbD0iI2ZmZiIvPjxjaXJjbGUgY3g9IjE3MCIgY3k9IjgyIiByPSIxNSIgZmlsbD0iI2ZmNWM5MyIgc3Ryb2tlPSIjNWIzZGY1IiBzdHJva2Utd2lkdGg9IjYiLz48L3N2Zz4K' where username='notification';
update public.bot_accounts set avatar_url='data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNTYgMjU2Ij48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImEiIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNmZjZhODgiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiM3YTJjZjAiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48cmVjdCB3aWR0aD0iMjU2IiBoZWlnaHQ9IjI1NiIgZmlsbD0idXJsKCNhKSIvPjxwYXRoIGQ9Ik0xMjggNDhsNjIgMjJ2NTJjMCA0MC0yNiA2OC02MiA4Ni0zNi0xOC02Mi00Ni02Mi04NlY3MHoiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJNMTI4IDkydjUyIiBzdHJva2U9IiM3YTJjZjAiIHN0cm9rZS13aWR0aD0iMTYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxjaXJjbGUgY3g9IjEyOCIgY3k9IjE3MCIgcj0iMTAiIGZpbGw9IiM3YTJjZjAiLz48L3N2Zz4K' where username='reports';

-- ===== avatar (profiles has no UPDATE policy on purpose; go through a function) =====
create or replace function public.set_my_avatar(p_url text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  if p_url is not null and (p_url !~ '^data:image/(jpeg|png|webp);base64,' or length(p_url)>120000) then raise exception 'invalid image'; end if;
  update public.profiles set avatar_url=p_url where id=auth.uid();
end $$;
grant execute on function public.set_my_avatar(text) to authenticated;

-- ===== bot chats =====
create or replace function public._bot_chat(uid uuid, bid uuid, welcome text) returns uuid
language plpgsql security definer set search_path=public as $$
declare c uuid; ttl text;
begin
  select m.conversation_id into c from public.messages m
    join public.conversation_members cm on cm.conversation_id=m.conversation_id and cm.user_id=uid
    where m.bot_id=bid limit 1;
  if c is null then
    select display_name into ttl from public.bot_accounts where id=bid;
    insert into public.conversations(title,kind,is_group,owner_id) values(ttl,'private',false,null) returning id into c;
    insert into public.conversation_members(conversation_id,user_id) values(c,uid);
    if welcome is not null then insert into public.messages(conversation_id,bot_id,body) values(c,bid,welcome); end if;
  end if;
  return c;
end $$;
revoke all on function public._bot_chat(uuid,uuid,text) from public, anon, authenticated;

create or replace function public.ensure_reports_chat() returns uuid
language plpgsql security definer set search_path=public as $$
declare bid uuid;
begin
  if not public.is_admin() then return null; end if;
  select id into bid from public.bot_accounts where username='reports';
  if bid is null then return null; end if;
  return public._bot_chat(auth.uid(),bid,'گزارش‌های کاربران از این‌جا برای شما ارسال می‌شود.');
end $$;
grant execute on function public.ensure_reports_chat() to authenticated;

create or replace function public.admin_broadcast(p_text text, p_user uuid default null) returns integer
language plpgsql security definer set search_path=public as $$
declare bid uuid; u record; c uuid; n int:=0; t text:=left(trim(coalesce(p_text,'')),2000);
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if t='' then raise exception 'empty'; end if;
  select coalesce((select notification_bot_id from public.app_settings limit 1),(select id from public.bot_accounts where username='notification')) into bid;
  if bid is null then raise exception 'bot missing'; end if;
  for u in select id from public.profiles where p_user is null or id=p_user loop
    c:=public._bot_chat(u.id,bid,null);
    insert into public.messages(conversation_id,bot_id,body) values(c,bid,t); n:=n+1;
  end loop;
  return n;
end $$;
grant execute on function public.admin_broadcast(text,uuid) to authenticated;

-- ===== reports =====
create table if not exists public.reports(
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles(id) on delete set null,
  target_type text not null check(target_type in ('message','user','conversation')),
  target_id uuid, conversation_id uuid, message_id uuid,
  reason text not null default '',
  status text not null default 'open' check(status in ('open','resolved','dismissed')),
  created_at timestamptz not null default now(),
  handled_by uuid references public.profiles(id) on delete set null, handled_at timestamptz);
create index if not exists reports_status_idx on public.reports(status,created_at desc);
alter table public.reports enable row level security;
grant select on public.reports to authenticated;
drop policy if exists "admins read reports" on public.reports;
create policy "admins read reports" on public.reports for select to authenticated using (public.is_admin());

create or replace function public.submit_report(p_type text,p_target uuid,p_conversation uuid,p_message uuid,p_reason text) returns void
language plpgsql security definer set search_path=public as $$
declare bid uuid; a record; c uuid; who text; txt text;
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  if p_type not in ('message','user','conversation') then raise exception 'type'; end if;
  if p_message is not null and not exists(select 1 from public.messages m where m.id=p_message and public.is_member(m.conversation_id)) then raise exception 'not allowed'; end if;
  if exists(select 1 from public.reports r where r.reporter_id=auth.uid() and r.target_id is not distinct from p_target and r.status='open') then return; end if;
  insert into public.reports(reporter_id,target_type,target_id,conversation_id,message_id,reason)
    values(auth.uid(),p_type,p_target,p_conversation,p_message,left(coalesce(p_reason,''),500));
  select id into bid from public.bot_accounts where username='reports';
  if bid is not null then
    select display_name into who from public.profiles where id=auth.uid();
    txt:='🚩 گزارش جدید ('||case p_type when 'message' then 'پیام' when 'user' then 'کاربر' else 'گفتگو' end||E')\nاز: '||coalesce(who,'؟')||E'\nدلیل: '||left(coalesce(p_reason,''),300);
    for a in select id from public.profiles p where p.role in ('owner','admin') or exists(select 1 from public.app_settings s where s.owner_user_id=p.id) loop
      c:=public._bot_chat(a.id,bid,'گزارش‌های کاربران از این‌جا برای شما ارسال می‌شود.');
      insert into public.messages(conversation_id,bot_id,body) values(c,bid,txt);
    end loop;
  end if;
end $$;
grant execute on function public.submit_report(text,uuid,uuid,uuid,text) to authenticated;

create or replace function public.admin_resolve_report(p_id uuid, p_status text, p_delete boolean default false) returns void
language plpgsql security definer set search_path=public as $$
declare r public.reports;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if p_status not in ('resolved','dismissed') then raise exception 'status'; end if;
  select * into r from public.reports where id=p_id; if not found then return; end if;
  if p_delete then
    if r.message_id is not null then delete from public.messages where id=r.message_id;
    elsif r.target_type='conversation' and r.target_id is not null then
      delete from public.conversations where id=r.target_id and kind<>'private'; end if;
  end if;
  update public.reports set status=p_status,handled_by=auth.uid(),handled_at=now() where id=p_id;
end $$;
grant execute on function public.admin_resolve_report(uuid,text,boolean) to authenticated;

-- ===== admin: delete any message / delete or leave conversations =====
create or replace function public.admin_delete_message(mid uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  delete from public.messages where id=mid;
end $$;
grant execute on function public.admin_delete_message(uuid) to authenticated;

create or replace function public.delete_conversation(cid uuid) returns void
language plpgsql security definer set search_path=public as $$
declare ok boolean;
begin
  select (c.owner_id=auth.uid() or public.my_admin_level()='owner' or (public.my_admin_level()='admin' and c.kind<>'private'))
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

-- ===== reactions =====
create table if not exists public.message_reactions(
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check(char_length(emoji)<=8),
  created_at timestamptz not null default now(),
  primary key(message_id,user_id,emoji));
alter table public.message_reactions enable row level security;
grant select,insert,delete on public.message_reactions to authenticated;
drop policy if exists "react read" on public.message_reactions;
create policy "react read" on public.message_reactions for select to authenticated
  using (exists(select 1 from public.messages m where m.id=message_reactions.message_id and public.is_member(m.conversation_id)));
drop policy if exists "react add" on public.message_reactions;
create policy "react add" on public.message_reactions for insert to authenticated
  with check (user_id=auth.uid() and exists(select 1 from public.messages m where m.id=message_reactions.message_id and public.is_member(m.conversation_id)));
drop policy if exists "react remove" on public.message_reactions;
create policy "react remove" on public.message_reactions for delete to authenticated using (user_id=auth.uid());

do $$ begin alter publication supabase_realtime add table public.messages; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.message_reactions; exception when others then null; end $$;

-- ===== admins can see all groups/channels (to clean them up) =====
drop policy if exists "admins read conversations" on public.conversations;
create policy "admins read conversations" on public.conversations for select to authenticated using (public.is_admin());
