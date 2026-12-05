-- =====================================================================
-- Équipe en ligne et messagerie interne (tableau de bord)
--
--  - team_directory() : toute l'équipe (admin, gérant, finance, agent) avec
--    sa dernière présence (profiles.last_seen_at, cf. 20261205180000_driver_help.sql).
--  - team_messages : messages internes, canal « Toute l'équipe »
--    (recipient_id null) ou message privé entre deux membres.
--  - team_chat_reads : jusqu'où chacun a lu chaque conversation (non lus).
--  - Temps réel : team_messages est publiée (supabase_realtime) ; la RLS
--    limite chaque membre à ses conversations.
--  (Appel interne : prévu plus tard.)
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Qui fait partie de l'équipe ?
-- ---------------------------------------------------------------------
create or replace function public.is_team_member(p_user_id uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = p_user_id and is_active and role in ('admin', 'manager', 'accountant', 'agent'))
$$;

create or replace function public.team_directory()
returns table (id uuid, full_name text, role public.user_role, phone text, email text, avatar_url text, last_seen_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.full_name, p.role, p.phone, p.email, p.avatar_url, p.last_seen_at
  from public.profiles p
  where p.is_active and p.role in ('admin', 'manager', 'accountant', 'agent')
    and public.is_team_member()
  order by p.last_seen_at desc nulls last, p.full_name
$$;

revoke execute on function public.is_team_member(uuid) from public, anon;
revoke execute on function public.team_directory() from public, anon;
grant execute on function public.is_team_member(uuid) to authenticated;
grant execute on function public.team_directory() to authenticated;


-- ---------------------------------------------------------------------
-- 2. Messages
-- ---------------------------------------------------------------------
create table public.team_messages (
  id            bigint generated always as identity primary key,
  sender_id     uuid not null references public.profiles (id) on delete cascade,
  recipient_id  uuid references public.profiles (id) on delete cascade,   -- null = toute l'équipe
  body          text not null check (length(trim(body)) between 1 and 2000),
  created_at    timestamptz not null default now(),
  check (recipient_id is null or recipient_id <> sender_id)
);
comment on table public.team_messages is 'Messagerie interne de l''équipe : canal général (recipient_id null) ou message privé.';
create index on public.team_messages (recipient_id, created_at desc);
create index on public.team_messages (sender_id, created_at desc);

alter table public.team_messages enable row level security;
create policy "team messages: lecture" on public.team_messages
  for select to authenticated
  using (public.is_team_member()
         and (recipient_id is null or sender_id = auth.uid() or recipient_id = auth.uid()));
create policy "team messages: envoi" on public.team_messages
  for insert to authenticated
  with check (sender_id = auth.uid()
              and public.is_team_member()
              and (recipient_id is null or public.is_team_member(recipient_id)));
grant select, insert on public.team_messages to authenticated;

-- Lu jusqu'à… (channel = 'general' ou l'id de l'autre membre)
create table public.team_chat_reads (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  channel       text not null,
  last_read_at  timestamptz not null default now(),
  primary key (user_id, channel)
);
alter table public.team_chat_reads enable row level security;
create policy "team chat reads: les siens" on public.team_chat_reads
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.team_chat_reads to authenticated;


-- ---------------------------------------------------------------------
-- 3. Résumé des conversations (dernier message, non lus)
-- ---------------------------------------------------------------------
create or replace function public.team_chat_summary()
returns table (channel text, last_body text, last_at timestamptz, last_sender_id uuid, unread integer)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select m.*,
           case when m.recipient_id is null then 'general'
                when m.sender_id = auth.uid() then m.recipient_id::text
                else m.sender_id::text end as ch
    from public.team_messages m
    where public.is_team_member()
      and (m.recipient_id is null or m.sender_id = auth.uid() or m.recipient_id = auth.uid())
  ),
  last as (
    select distinct on (ch) ch, body, created_at, sender_id from mine order by ch, created_at desc
  )
  select l.ch, l.body, l.created_at, l.sender_id,
         (select count(*)::integer from mine x
          left join public.team_chat_reads r on r.user_id = auth.uid() and r.channel = x.ch
          where x.ch = l.ch and x.sender_id <> auth.uid()
            and x.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz))
  from last l
$$;

create or replace function public.team_chat_mark_read(p_channel text)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.team_chat_reads (user_id, channel, last_read_at)
  select auth.uid(), p_channel, now()
  where public.is_team_member()
  on conflict (user_id, channel) do update set last_read_at = excluded.last_read_at
$$;

revoke execute on function public.team_chat_summary() from public, anon;
revoke execute on function public.team_chat_mark_read(text) from public, anon;
grant execute on function public.team_chat_summary() to authenticated;
grant execute on function public.team_chat_mark_read(text) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Temps réel
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'team_messages') then
    alter publication supabase_realtime add table public.team_messages;
  end if;
end;
$$;
