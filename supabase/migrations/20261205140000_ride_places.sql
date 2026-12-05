-- =====================================================================
-- Lieux de repère des courses
--
--  - Chaque zone (arrondissement ou quartier) a sa liste de lieux connus :
--    marchés, hôpitaux, mairies, carrefours… (ride_places).
--  - Le client choisit son point de prise en charge dans la zone de départ
--    et sa destination dans la zone d'arrivée (ou saisit une autre adresse).
--    Le nom du lieu est enregistré dans pickup_address / dropoff_address.
--  - L'équipe gère les lieux dans Tableau de bord > Courses > Lieux de repère.
-- =====================================================================

create table public.ride_places (
  id          uuid primary key default gen_random_uuid(),
  zone_id     uuid not null references public.ride_zones (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  is_active   boolean not null default true,          -- proposé aux clients
  position    smallint not null default 0,            -- ordre d'affichage
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (zone_id, name)
);
comment on table public.ride_places is 'Lieux de repère d''une zone (marché, hôpital, mairie…), proposés comme point de départ ou destination.';
create index on public.ride_places (zone_id, position, name);

create trigger set_updated_at before update on public.ride_places
  for each row execute function public.set_updated_at();

alter table public.ride_places enable row level security;
create policy "ride places: lecture" on public.ride_places
  for select to anon, authenticated using (is_active or public.is_staff());
create policy "ride places: ajout" on public.ride_places
  for insert to authenticated with check (public.is_staff());
create policy "ride places: modification" on public.ride_places
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "ride places: suppression" on public.ride_places
  for delete to authenticated using (public.is_staff());

grant select on public.ride_places to anon;
grant select, insert, update, delete on public.ride_places to authenticated;


-- Premiers lieux (l'équipe complète ensuite depuis le tableau de bord)
insert into public.ride_places (zone_id, name, position)
select z.id, p.name, p.position
from (values
  ('Pointe-Noire', 'Tié-Tié',   'Marché Tié-Tié',          1),
  ('Pointe-Noire', 'Tié-Tié',   'Hôpital Congo Malembé',   2),
  ('Pointe-Noire', 'Loandjili', 'Mairie de Loandjili',     1),
  ('Pointe-Noire', 'Loandjili', 'Quartier Culotte',        2),
  ('Pointe-Noire', 'Loandjili', 'Top 2000',                3)
) as p (city, zone, name, position)
join public.ride_zones z on z.city = p.city and z.name = p.zone
on conflict (zone_id, name) do nothing;
