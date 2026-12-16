-- =====================================================================
-- Service client (chat clients / chauffeurs ↔ Zoko) et notifications
-- des messages
--
--  1. Service client : chaque client ou chauffeur a UNE conversation avec
--     Zoko (support_conversations). Elle est traitée par les agents ; les
--     admins voient et peuvent répondre à tout ce que voient les agents.
--     Ni le gérant ni Finance n'y ont accès. À ne pas confondre avec la
--     messagerie interne de l'équipe (team_messages, Espace Zoko).
--  2. Non lus : chacun garde jusqu'où il a lu (support_reads). Pour un
--     agent : messages du client / chauffeur arrivés depuis sa dernière
--     lecture (son absence). Pour le client : réponses de Zoko non lues.
--  3. Notifications : chaque nouveau message (service client ou équipe)
--     apparaît dans les notifications de ceux qui doivent le voir, et
--     seulement eux :
--       - message d'un client / chauffeur → agents et admins ;
--       - réponse de Zoko → le client / chauffeur ;
--       - équipe, canal commun → toute l'équipe sauf l'auteur ;
--       - équipe, message privé → le destinataire.
--     Une seule notification non lue par conversation : les messages
--     suivants la mettent à jour (« 3 nouveaux messages · … »).
--     notifications.data = { kind: 'support_chat' | 'team_chat', key, count,
--     conversation_id | channel } : l'app ouvre la bonne conversation.
--     Ouvrir la conversation marque sa notification comme lue.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Qui traite le service client ?
-- ---------------------------------------------------------------------
create or replace function public.can_handle_support(p_user_id uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = p_user_id and is_active and role in ('agent', 'admin'))
$$;

revoke execute on function public.can_handle_support(uuid) from public, anon;
grant execute on function public.can_handle_support(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table public.support_conversations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null unique references public.profiles (id) on delete cascade,
  last_message_at  timestamptz,
  created_at       timestamptz not null default now()
);
comment on table public.support_conversations is 'Service client : une conversation par client ou chauffeur, traitée par les agents (et les admins).';
create index on public.support_conversations (last_message_at desc nulls last);

create table public.support_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.support_conversations (id) on delete cascade,
  sender_id        uuid references public.profiles (id) on delete set null,
  body             text not null check (length(trim(body)) between 1 and 2000),
  created_at       timestamptz not null default now()
);
comment on table public.support_messages is 'Messages du service client (client / chauffeur ↔ agents Zoko).';
create index on public.support_messages (conversation_id, created_at desc);

create table public.support_reads (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  conversation_id  uuid not null references public.support_conversations (id) on delete cascade,
  last_read_at     timestamptz not null default now(),
  primary key (user_id, conversation_id)
);

-- Lecture seulement : l'écriture passe par les fonctions ci-dessous
alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_reads enable row level security;

create policy "support conversations: lecture" on public.support_conversations
  for select to authenticated
  using (user_id = auth.uid() or public.can_handle_support());
create policy "support messages: lecture" on public.support_messages
  for select to authenticated
  using (exists (
    select 1 from public.support_conversations c
    where c.id = conversation_id and (c.user_id = auth.uid() or public.can_handle_support())));
create policy "support reads: les siens" on public.support_reads
  for select to authenticated using (user_id = auth.uid());

grant select on public.support_conversations, public.support_messages, public.support_reads to authenticated;


-- ---------------------------------------------------------------------
-- 3. Notification groupée par conversation
-- ---------------------------------------------------------------------
create index if not exists notifications_unread_chat_idx
  on public.notifications (user_id, (data ->> 'kind'), (data ->> 'key'))
  where read_at is null;

-- Ajoute un message à la notification non lue de cette conversation,
-- ou en crée une. p_who : de qui / où (« Awa Mboko · Client »).
create or replace function public.notify_chat_message(
  p_user_id uuid,
  p_kind text,
  p_key text,
  p_who text,
  p_body text,
  p_data jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer;
  v_body  text := left(regexp_replace(trim(p_body), '\s+', ' ', 'g'), 140);
begin
  select n.id, coalesce((n.data ->> 'count')::integer, 1) into v_id, v_count
  from public.notifications n
  where n.user_id = p_user_id and n.read_at is null
    and n.data ->> 'kind' = p_kind and n.data ->> 'key' = p_key
  order by n.created_at desc
  limit 1;

  if v_id is null then
    insert into public.notifications (user_id, type, title, body, data)
    values (p_user_id, 'other', 'Nouveau message · ' || p_who, v_body,
            p_data || jsonb_build_object('kind', p_kind, 'key', p_key, 'count', 1));
  else
    update public.notifications
    set title = (v_count + 1) || ' nouveaux messages · ' || p_who,
        body = v_body,
        created_at = now(),
        data = p_data || jsonb_build_object('kind', p_kind, 'key', p_key, 'count', v_count + 1)
    where id = v_id;
  end if;
end;
$$;

-- Appelée seulement par les déclencheurs
revoke execute on function public.notify_chat_message(uuid, text, text, text, text, jsonb) from public, anon, authenticated;

-- Marque comme lues les notifications d'une conversation
create or replace function public.mark_chat_notifications_read(p_kind text, p_key text)
returns void
language sql security definer set search_path = ''
as $$
  update public.notifications
  set read_at = now()
  where user_id = auth.uid() and read_at is null
    and data ->> 'kind' = p_kind and data ->> 'key' = p_key
$$;

revoke execute on function public.mark_chat_notifications_read(text, text) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. Service client : fonctions
-- ---------------------------------------------------------------------

-- Ma conversation avec Zoko (créée au premier accès) et mes non lus
create or replace function public.support_my_conversation()
returns table (id uuid, unread integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.role in ('client', 'driver')) then
    raise exception 'Le service client est réservé aux clients et aux chauffeurs';
  end if;

  insert into public.support_conversations (user_id) values (auth.uid())
  on conflict (user_id) do nothing;
  select c.id into v_id from public.support_conversations c where c.user_id = auth.uid();

  return query
  select v_id,
         (select count(*)::integer from public.support_messages m
          left join public.support_reads r on r.user_id = auth.uid() and r.conversation_id = v_id
          where m.conversation_id = v_id
            and m.sender_id is distinct from auth.uid()
            and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz));
end;
$$;

-- Messages d'une conversation, avec le nom de l'auteur
create or replace function public.support_thread(p_conversation_id uuid)
returns table (id bigint, sender_id uuid, sender_name text, from_staff boolean, body text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select * from (
    select m.id, m.sender_id, p.full_name, m.sender_id is distinct from c.user_id, m.body, m.created_at
    from public.support_messages m
    join public.support_conversations c on c.id = m.conversation_id
    left join public.profiles p on p.id = m.sender_id
    where m.conversation_id = p_conversation_id
      and (c.user_id = auth.uid() or public.can_handle_support())
    order by m.created_at desc, m.id desc
    limit 500
  ) t
  order by t.created_at, t.id
$$;

create or replace function public.support_mark_read(p_conversation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.support_conversations c
    where c.id = p_conversation_id and (c.user_id = auth.uid() or public.can_handle_support())) then
    raise exception 'Conversation introuvable';
  end if;

  insert into public.support_reads (user_id, conversation_id, last_read_at)
  values (auth.uid(), p_conversation_id, now())
  on conflict (user_id, conversation_id) do update set last_read_at = excluded.last_read_at;

  perform public.mark_chat_notifications_read('support_chat', p_conversation_id::text);
end;
$$;

-- Envoyer : le client / chauffeur dans sa conversation, un agent ou admin dans toutes
create or replace function public.support_send(p_conversation_id uuid, p_body text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not exists (
    select 1 from public.support_conversations c
    where c.id = p_conversation_id and (c.user_id = auth.uid() or public.can_handle_support())) then
    raise exception 'Conversation introuvable';
  end if;
  if length(trim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'Message vide ou trop long (2000 caractères maximum)';
  end if;

  insert into public.support_messages (conversation_id, sender_id, body)
  values (p_conversation_id, auth.uid(), trim(p_body))
  returning id into v_id;

  update public.support_conversations set last_message_at = now() where id = p_conversation_id;

  -- Mon propre message : la conversation est lue jusqu'ici
  insert into public.support_reads (user_id, conversation_id, last_read_at)
  values (auth.uid(), p_conversation_id, now())
  on conflict (user_id, conversation_id) do update set last_read_at = excluded.last_read_at;

  return v_id;
end;
$$;

-- Boîte de réception des agents et admins : non lus = messages du client
-- ou du chauffeur arrivés depuis MA dernière lecture
create or replace function public.support_inbox()
returns table (
  id uuid,
  user_id uuid,
  full_name text,
  role public.user_role,
  phone text,
  last_body text,
  last_at timestamptz,
  last_from_staff boolean,
  unread integer
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.user_id, p.full_name, p.role, p.phone,
         l.body, l.created_at, l.sender_id is distinct from c.user_id,
         (select count(*)::integer from public.support_messages m
          where m.conversation_id = c.id and m.sender_id = c.user_id
            and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz))
  from public.support_conversations c
  join public.profiles p on p.id = c.user_id
  join lateral (
    select m.body, m.created_at, m.sender_id from public.support_messages m
    where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1
  ) l on true
  left join public.support_reads r on r.user_id = auth.uid() and r.conversation_id = c.id
  where public.can_handle_support()
  order by l.created_at desc
  limit 300
$$;

-- Tableau de bord : messages non lus et nombre de conversations concernées
create or replace function public.support_unread_total()
returns table (messages integer, conversations integer)
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(n), 0)::integer, count(*) filter (where n > 0)::integer
  from (
    select (select count(*) from public.support_messages m
            where m.conversation_id = c.id and m.sender_id = c.user_id
              and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)) as n
    from public.support_conversations c
    left join public.support_reads r on r.user_id = auth.uid() and r.conversation_id = c.id
    where public.can_handle_support()
  ) t
$$;

revoke execute on function public.support_my_conversation() from public, anon;
revoke execute on function public.support_thread(uuid) from public, anon;
revoke execute on function public.support_mark_read(uuid) from public, anon;
revoke execute on function public.support_send(uuid, text) from public, anon;
revoke execute on function public.support_inbox() from public, anon;
revoke execute on function public.support_unread_total() from public, anon;
grant execute on function public.support_my_conversation() to authenticated;
grant execute on function public.support_thread(uuid) to authenticated;
grant execute on function public.support_mark_read(uuid) to authenticated;
grant execute on function public.support_send(uuid, text) to authenticated;
grant execute on function public.support_inbox() to authenticated;
grant execute on function public.support_unread_total() to authenticated;


-- ---------------------------------------------------------------------
-- 5. Notifications du service client
-- ---------------------------------------------------------------------
create or replace function public.support_messages_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_name  text;
  v_role  public.user_role;
begin
  select c.user_id, p.full_name, p.role into v_owner, v_name, v_role
  from public.support_conversations c
  join public.profiles p on p.id = c.user_id
  where c.id = new.conversation_id;

  if new.sender_id = v_owner then
    -- Client / chauffeur → agents et admins
    perform public.notify_chat_message(
      h.id, 'support_chat', new.conversation_id::text,
      v_name || case when v_role = 'driver' then ' · Chauffeur' else ' · Client' end,
      new.body,
      jsonb_build_object('conversation_id', new.conversation_id))
    from public.profiles h
    where h.is_active and h.role in ('agent', 'admin');
  else
    -- Réponse de Zoko → le client / chauffeur
    perform public.notify_chat_message(
      v_owner, 'support_chat', new.conversation_id::text, 'Service client Zoko', new.body,
      jsonb_build_object('conversation_id', new.conversation_id));
  end if;
  return null;
end;
$$;

create trigger support_messages_notify after insert on public.support_messages
  for each row execute function public.support_messages_notify();


-- ---------------------------------------------------------------------
-- 6. Notifications de la messagerie interne (Espace Zoko)
-- ---------------------------------------------------------------------
create or replace function public.team_messages_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
begin
  select full_name into v_name from public.profiles where id = new.sender_id;

  if new.recipient_id is null then
    -- Canal commun : toute l'équipe sauf l'auteur ; channel = 'general'
    perform public.notify_chat_message(
      p.id, 'team_chat', 'general', 'Toute l''équipe', v_name || ' : ' || new.body,
      jsonb_build_object('channel', 'general'))
    from public.profiles p
    where p.is_active and p.role in ('admin', 'manager', 'accountant', 'agent') and p.id <> new.sender_id;
  else
    -- Message privé : pour le destinataire, la conversation = l'auteur
    perform public.notify_chat_message(
      new.recipient_id, 'team_chat', new.sender_id::text, v_name, new.body,
      jsonb_build_object('channel', new.sender_id));
  end if;
  return null;
end;
$$;

create trigger team_messages_notify after insert on public.team_messages
  for each row execute function public.team_messages_notify();

-- Lire une conversation de l'équipe marque aussi sa notification comme lue
create or replace function public.team_chat_mark_read(p_channel text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_team_member() then
    return;
  end if;
  insert into public.team_chat_reads (user_id, channel, last_read_at)
  values (auth.uid(), p_channel, now())
  on conflict (user_id, channel) do update set last_read_at = excluded.last_read_at;

  perform public.mark_chat_notifications_read('team_chat', p_channel);
end;
$$;

revoke execute on function public.team_chat_mark_read(text) from public, anon;
grant execute on function public.team_chat_mark_read(text) to authenticated;


-- ---------------------------------------------------------------------
-- 7. Temps réel
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'support_messages') then
    alter publication supabase_realtime add table public.support_messages;
  end if;
end;
$$;
