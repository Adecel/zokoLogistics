-- =====================================================================
-- Prix des courses : tous les trajets entre arrondissements
-- (Pointe-Noire : 6 arrondissements, Brazzaville : 9), dans les deux sens
-- et à l'intérieur d'un même arrondissement.
--
-- À exécuter dans Supabase > SQL Editor, après les migrations et seed.sql.
-- Peut être relancé sans risque : un trajet ou un prix déjà présent n'est
-- jamais modifié (ex. Ngoyo ↔ Tié-Tié, ou tout prix changé dans
-- Tableau de bord > Courses). Ensuite, ajustez les prix depuis le tableau de bord.
--
-- Barème de départ, calé sur Ngoyo ↔ Tié-Tié (30 min : S-Presso 1 500,
-- Jimny 2 000, Fronx 2 500 FCFA) :
--
--   Durée du trajet   S-Presso   Jimny    Fronx    Autres modèles (ex. BMW i3)
--   jusqu'à 15 min      1 000    1 500    2 000      2 500
--   jusqu'à 30 min      1 500    2 000    2 500      3 000
--   jusqu'à 40 min      2 000    2 500    3 000      3 500
--   jusqu'à 50 min      2 500    3 000    3 500      4 000
--   jusqu'à 60 min      3 000    3 500    4 000      4 500
--   plus de 60 min      3 500    4 000    4 500      5 000
--
-- Les durées sont des estimations (trafic moyen, en journée) : corrigez-les
-- trajet par trajet si besoin. Brazzaville reste désactivée tant qu'aucun
-- véhicule n'y est basé ; ses prix sont prêts pour l'ouverture.
-- =====================================================================

with trajets (city, zone1, zone2, minutes) as (
  values
    -- Pointe-Noire
    ('Pointe-Noire', 'Lumumba', 'Lumumba', 15),
    ('Pointe-Noire', 'Lumumba', 'Mvou-Mvou', 15),
    ('Pointe-Noire', 'Lumumba', 'Tié-Tié', 20),
    ('Pointe-Noire', 'Lumumba', 'Loandjili', 35),
    ('Pointe-Noire', 'Lumumba', 'Mongo-Mpoukou', 30),
    ('Pointe-Noire', 'Lumumba', 'Ngoyo', 30),
    ('Pointe-Noire', 'Mvou-Mvou', 'Mvou-Mvou', 15),
    ('Pointe-Noire', 'Mvou-Mvou', 'Tié-Tié', 15),
    ('Pointe-Noire', 'Mvou-Mvou', 'Loandjili', 25),
    ('Pointe-Noire', 'Mvou-Mvou', 'Mongo-Mpoukou', 20),
    ('Pointe-Noire', 'Mvou-Mvou', 'Ngoyo', 25),
    ('Pointe-Noire', 'Tié-Tié', 'Tié-Tié', 15),
    ('Pointe-Noire', 'Tié-Tié', 'Loandjili', 20),
    ('Pointe-Noire', 'Tié-Tié', 'Mongo-Mpoukou', 15),
    ('Pointe-Noire', 'Tié-Tié', 'Ngoyo', 30),
    ('Pointe-Noire', 'Loandjili', 'Loandjili', 20),
    ('Pointe-Noire', 'Loandjili', 'Mongo-Mpoukou', 20),
    ('Pointe-Noire', 'Loandjili', 'Ngoyo', 35),
    ('Pointe-Noire', 'Mongo-Mpoukou', 'Mongo-Mpoukou', 15),
    ('Pointe-Noire', 'Mongo-Mpoukou', 'Ngoyo', 20),
    ('Pointe-Noire', 'Ngoyo', 'Ngoyo', 20),
    -- Brazzaville
    ('Brazzaville', 'Makélékélé', 'Makélékélé', 15),
    ('Brazzaville', 'Makélékélé', 'Bacongo', 20),
    ('Brazzaville', 'Makélékélé', 'Poto-Poto', 30),
    ('Brazzaville', 'Makélékélé', 'Moungali', 30),
    ('Brazzaville', 'Makélékélé', 'Ouenzé', 40),
    ('Brazzaville', 'Makélékélé', 'Talangaï', 50),
    ('Brazzaville', 'Makélékélé', 'Mfilou', 30),
    ('Brazzaville', 'Makélékélé', 'Madibou', 25),
    ('Brazzaville', 'Makélékélé', 'Djiri', 65),
    ('Brazzaville', 'Bacongo', 'Bacongo', 15),
    ('Brazzaville', 'Bacongo', 'Poto-Poto', 25),
    ('Brazzaville', 'Bacongo', 'Moungali', 25),
    ('Brazzaville', 'Bacongo', 'Ouenzé', 35),
    ('Brazzaville', 'Bacongo', 'Talangaï', 45),
    ('Brazzaville', 'Bacongo', 'Mfilou', 30),
    ('Brazzaville', 'Bacongo', 'Madibou', 30),
    ('Brazzaville', 'Bacongo', 'Djiri', 55),
    ('Brazzaville', 'Poto-Poto', 'Poto-Poto', 15),
    ('Brazzaville', 'Poto-Poto', 'Moungali', 20),
    ('Brazzaville', 'Poto-Poto', 'Ouenzé', 20),
    ('Brazzaville', 'Poto-Poto', 'Talangaï', 35),
    ('Brazzaville', 'Poto-Poto', 'Mfilou', 30),
    ('Brazzaville', 'Poto-Poto', 'Madibou', 40),
    ('Brazzaville', 'Poto-Poto', 'Djiri', 45),
    ('Brazzaville', 'Moungali', 'Moungali', 15),
    ('Brazzaville', 'Moungali', 'Ouenzé', 20),
    ('Brazzaville', 'Moungali', 'Talangaï', 30),
    ('Brazzaville', 'Moungali', 'Mfilou', 30),
    ('Brazzaville', 'Moungali', 'Madibou', 40),
    ('Brazzaville', 'Moungali', 'Djiri', 45),
    ('Brazzaville', 'Ouenzé', 'Ouenzé', 15),
    ('Brazzaville', 'Ouenzé', 'Talangaï', 25),
    ('Brazzaville', 'Ouenzé', 'Mfilou', 35),
    ('Brazzaville', 'Ouenzé', 'Madibou', 50),
    ('Brazzaville', 'Ouenzé', 'Djiri', 35),
    ('Brazzaville', 'Talangaï', 'Talangaï', 20),
    ('Brazzaville', 'Talangaï', 'Mfilou', 45),
    ('Brazzaville', 'Talangaï', 'Madibou', 60),
    ('Brazzaville', 'Talangaï', 'Djiri', 25),
    ('Brazzaville', 'Mfilou', 'Mfilou', 20),
    ('Brazzaville', 'Mfilou', 'Madibou', 35),
    ('Brazzaville', 'Mfilou', 'Djiri', 55),
    ('Brazzaville', 'Madibou', 'Madibou', 20),
    ('Brazzaville', 'Madibou', 'Djiri', 75),
    ('Brazzaville', 'Djiri', 'Djiri', 20)
),
-- 1. Trajets (zone_a <= zone_b, comme l'exige la table)
routes_creees as (
  insert into public.ride_routes (zone_a, zone_b, duration_minutes)
  select least(z1.id, z2.id), greatest(z1.id, z2.id), t.minutes
  from trajets t
  join public.ride_zones z1 on z1.city = t.city and z1.name = t.zone1
  join public.ride_zones z2 on z2.city = t.city and z2.name = t.zone2
  on conflict (zone_a, zone_b) do nothing
  returning id
)
select count(*) as trajets_ajoutes from routes_creees;

-- 2. Prix par modèle, pour chaque trajet qui n'a pas encore de prix pour ce modèle
with base as (
  select r.id as route_id, r.duration_minutes,
         case
           when r.duration_minutes <= 15 then 1000
           when r.duration_minutes <= 30 then 1500
           when r.duration_minutes <= 40 then 2000
           when r.duration_minutes <= 50 then 2500
           when r.duration_minutes <= 60 then 3000
           else 3500
         end as prix_s_presso
  from public.ride_routes r
),
prix as (
  select b.route_id, m.id as model_id,
         b.prix_s_presso + case
           when m.name = 'S-Presso' then 0
           when m.name = 'Jimny'    then 500
           when m.name = 'Fronx'    then 1000
           else 1500                          -- autres modèles (partenaires, gamme supérieure)
         end as price
  from base b
  cross join public.vehicle_models m
  where m.is_active
),
prix_ajoutes as (
  insert into public.ride_fares (route_id, model_id, price)
  select p.route_id, p.model_id, p.price
  from prix p
  where not exists (
    select 1 from public.ride_fares f
    where f.route_id = p.route_id and f.model_id = p.model_id
      and f.valid_from <= now() and (f.valid_to is null or f.valid_to > now())
  )
  returning id
)
select count(*) as prix_ajoutes from prix_ajoutes;
