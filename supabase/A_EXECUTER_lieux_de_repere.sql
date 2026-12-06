-- =====================================================================
-- Lieux de repère des courses : Pointe-Noire (6 arrondissements)
-- et Brazzaville (9 arrondissements).
--
-- À exécuter dans Supabase > SQL Editor, après les migrations et seed.sql.
-- Peut être relancé sans risque : un lieu déjà présent dans sa zone
-- (même nom) n'est jamais modifié.
--
-- Deux niveaux de fiabilité :
--   actif = true   → lieu sûr (fourni par l'équipe, ou mairie / lieu très
--                    connu dont l'arrondissement ne fait pas de doute) :
--                    proposé tout de suite aux clients.
--   actif = false  → À VÉRIFIER avec des chauffeurs : le lieu existe, mais
--                    l'arrondissement ou le nom exact utilisé localement
--                    n'est pas confirmé. Invisible pour les clients.
--                    Dans Tableau de bord > Courses > Lieux de repère :
--                    corriger le nom, changer de zone si besoin, puis activer.
--
-- Brazzaville : ses zones restent désactivées tant qu'aucun véhicule n'y
-- est basé ; ses lieux sont prêts pour l'ouverture.
-- =====================================================================

insert into public.ride_places (zone_id, name, is_active, position)
select z.id, p.name, p.actif, p.position
from (values
  -- =================================================================
  -- POINTE-NOIRE
  -- =================================================================

  -- 1. Lumumba (centre-ville)
  ('Pointe-Noire', 'Lumumba', 'Mairie centrale (Hôtel de ville)',          true,  10),
  ('Pointe-Noire', 'Lumumba', 'Gare CFCO (gare centrale)',                 true,  11),
  ('Pointe-Noire', 'Lumumba', 'Grand Marché',                              true,  12),
  ('Pointe-Noire', 'Lumumba', 'Cathédrale Notre-Dame-de-l''Assomption',    true,  13),
  ('Pointe-Noire', 'Lumumba', 'Port autonome',                             true,  14),
  ('Pointe-Noire', 'Lumumba', 'Côte Sauvage',                              true,  15),
  ('Pointe-Noire', 'Lumumba', 'Avenue Charles-de-Gaulle',                  true,  16),
  ('Pointe-Noire', 'Lumumba', 'Lycée Victor-Augagneur',                    true,  17),
  ('Pointe-Noire', 'Lumumba', 'Hôpital Adolphe-Sicé',                      false, 18),
  ('Pointe-Noire', 'Lumumba', 'Rond-point Lumumba',                        false, 19),
  ('Pointe-Noire', 'Lumumba', 'Rond-point Kassaï',                         false, 20),
  ('Pointe-Noire', 'Lumumba', 'Aéroport Agostinho-Neto',                   false, 21),
  ('Pointe-Noire', 'Lumumba', 'Supermarché Casino',                        false, 22),
  ('Pointe-Noire', 'Lumumba', 'Hôtel DoubleTree by Hilton',                false, 23),
  ('Pointe-Noire', 'Lumumba', 'Hôtel Palm Beach',                          false, 24),
  ('Pointe-Noire', 'Lumumba', 'Hôtel Elaïs',                               false, 25),
  ('Pointe-Noire', 'Lumumba', 'Le Bordeaux (bar-restaurant)',              false, 26),
  ('Pointe-Noire', 'Lumumba', 'Buzz Bar',                                  false, 27),
  ('Pointe-Noire', 'Lumumba', 'La Cambuse (restaurant)',                   false, 28),

  -- 2. Mvou-Mvou
  ('Pointe-Noire', 'Mvou-Mvou', 'Mairie de Mvou-Mvou',                     true,  10),
  ('Pointe-Noire', 'Mvou-Mvou', 'Stade municipal',                         false, 11),
  ('Pointe-Noire', 'Mvou-Mvou', 'Marché de Mvou-Mvou',                     false, 12),

  -- 3. Tié-Tié  (Marché Tié-Tié et Hôpital Congo Malembé déjà présents)
  ('Pointe-Noire', 'Tié-Tié', 'Mairie de Tié-Tié',                         true,  10),
  ('Pointe-Noire', 'Tié-Tié', 'Marché Fond Tié-Tié',                       false, 11),
  ('Pointe-Noire', 'Tié-Tié', 'Marché Voungou',                            false, 12),
  ('Pointe-Noire', 'Tié-Tié', 'Marché Loussala',                           false, 13),
  ('Pointe-Noire', 'Tié-Tié', 'Terminus Tié-Tié',                          false, 14),
  ('Pointe-Noire', 'Tié-Tié', 'Quartier La Dianga',                        false, 15),

  -- 4. Loandjili  (Mairie, Quartier Culotte et Top 2000 déjà présents)
  ('Pointe-Noire', 'Loandjili', 'Hôpital général de Loandjili',            true,  10),
  ('Pointe-Noire', 'Loandjili', 'Marché de Loandjili',                     false, 11),

  -- 5. Mongo-Mpoukou
  ('Pointe-Noire', 'Mongo-Mpoukou', 'Mairie de Mongo-Mpoukou',             true,  10),

  -- 6. Ngoyo  (liste fournie par l'équipe)
  ('Pointe-Noire', 'Ngoyo', 'Mairie de Ngoyo',                             true,  10),
  ('Pointe-Noire', 'Ngoyo', 'Marché Npaka',                                true,  11),
  ('Pointe-Noire', 'Ngoyo', 'Npaka 120',                                   true,  12),
  ('Pointe-Noire', 'Ngoyo', 'Hôpital de Patra',                            true,  13),
  ('Pointe-Noire', 'Ngoyo', 'Ngoyo Centrale',                              true,  14),
  ('Pointe-Noire', 'Ngoyo', 'Ngoyo la commune abandonnée',                 true,  15),
  ('Pointe-Noire', 'Ngoyo', 'Ngoyo le Triangle',                           true,  16),
  ('Pointe-Noire', 'Ngoyo', 'Mayinga',                                     true,  17),
  ('Pointe-Noire', 'Ngoyo', 'Ex-Péage',                                    true,  18),
  ('Pointe-Noire', 'Ngoyo', 'Quartier Tchimbamba',                         false, 19),
  ('Pointe-Noire', 'Ngoyo', 'Quartier Côte Matève',                        false, 20),
  ('Pointe-Noire', 'Ngoyo', 'Djeno',                                       false, 21),
  ('Pointe-Noire', 'Ngoyo', 'Marché de Vindoulou',                         false, 22),
  ('Pointe-Noire', 'Ngoyo', 'Marché de Siafoumou',                         false, 23),

  -- =================================================================
  -- BRAZZAVILLE
  -- =================================================================

  -- 1. Makélékélé
  ('Brazzaville', 'Makélékélé', 'Mairie de Makélékélé',                    true,  10),
  ('Brazzaville', 'Makélékélé', 'Hôpital de référence de Makélékélé',      true,  11),
  ('Brazzaville', 'Makélékélé', 'Pont du Djoué',                           false, 12),
  ('Brazzaville', 'Makélékélé', 'Rapides du Djoué',                        false, 13),

  -- 2. Bacongo
  ('Brazzaville', 'Bacongo', 'Mairie de Bacongo',                          true,  10),
  ('Brazzaville', 'Bacongo', 'Marché Total',                               true,  11),
  ('Brazzaville', 'Bacongo', 'Avenue Matsoua',                             true,  12),
  ('Brazzaville', 'Bacongo', 'Église Notre-Dame-du-Rosaire',               false, 13),
  ('Brazzaville', 'Bacongo', 'Case De Gaulle',                             false, 14),

  -- 3. Poto-Poto  (+ lieux du centre-ville : à déplacer si l'arrondissement diffère)
  ('Brazzaville', 'Poto-Poto', 'Mairie de Poto-Poto',                      true,  10),
  ('Brazzaville', 'Poto-Poto', 'Marché Poto-Poto',                         true,  11),
  ('Brazzaville', 'Poto-Poto', 'Basilique Sainte-Anne',                    true,  12),
  ('Brazzaville', 'Poto-Poto', 'École de peinture de Poto-Poto',           true,  13),
  ('Brazzaville', 'Poto-Poto', 'Stade Félix-Éboué',                        false, 14),
  ('Brazzaville', 'Poto-Poto', 'Grande Mosquée',                           false, 15),
  ('Brazzaville', 'Poto-Poto', 'Hôpital Blanche-Gomez',                    false, 16),
  ('Brazzaville', 'Poto-Poto', 'Gare CFCO de Brazzaville',                 false, 17),
  ('Brazzaville', 'Poto-Poto', 'Hôtel de ville de Brazzaville',            false, 18),
  ('Brazzaville', 'Poto-Poto', 'Palais du Peuple',                         false, 19),
  ('Brazzaville', 'Poto-Poto', 'Palais des Congrès',                       false, 20),
  ('Brazzaville', 'Poto-Poto', 'Cathédrale du Sacré-Cœur',                 false, 21),
  ('Brazzaville', 'Poto-Poto', 'Corniche',                                 false, 22),
  ('Brazzaville', 'Poto-Poto', 'Mémorial Pierre-Savorgnan-de-Brazza',      false, 23),
  ('Brazzaville', 'Poto-Poto', 'Marché du Plateau',                        false, 24),
  ('Brazzaville', 'Poto-Poto', 'Tour Nabemba',                             false, 25),
  ('Brazzaville', 'Poto-Poto', 'CHU de Brazzaville',                       false, 26),
  ('Brazzaville', 'Poto-Poto', 'Hôtel Radisson Blu M''Bamou Palace',       false, 27),

  -- 4. Moungali
  ('Brazzaville', 'Moungali', 'Mairie de Moungali',                        true,  10),
  ('Brazzaville', 'Moungali', 'Marché de Moungali',                        false, 11),
  ('Brazzaville', 'Moungali', 'Stade Alphonse-Massamba-Débat',             false, 12),

  -- 5. Ouenzé
  ('Brazzaville', 'Ouenzé', 'Mairie de Ouenzé',                            true,  10),
  ('Brazzaville', 'Ouenzé', 'Marché de Ouenzé',                            false, 11),
  ('Brazzaville', 'Ouenzé', 'Aéroport Maya-Maya',                          false, 12),

  -- 6. Talangaï
  ('Brazzaville', 'Talangaï', 'Mairie de Talangaï',                        true,  10),
  ('Brazzaville', 'Talangaï', 'Hôpital de référence de Talangaï',          true,  11),
  ('Brazzaville', 'Talangaï', 'Marché de Talangaï',                        false, 12),

  -- 7. Mfilou
  ('Brazzaville', 'Mfilou', 'Mairie de Mfilou',                            true,  10),
  ('Brazzaville', 'Mfilou', 'Marché de Mfilou',                            false, 11),
  ('Brazzaville', 'Mfilou', 'Hôpital de référence de Mfilou',              false, 12),

  -- 8. Madibou
  ('Brazzaville', 'Madibou', 'Mairie de Madibou',                          true,  10),

  -- 9. Djiri  (+ Kintélé, commune voisine au nord)
  ('Brazzaville', 'Djiri', 'Mairie de Djiri',                              true,  10),
  ('Brazzaville', 'Djiri', 'Stade de Kintélé',                             false, 11),
  ('Brazzaville', 'Djiri', 'Grand Hôtel de Kintélé',                       false, 12)
) as p (city, zone, name, actif, position)
join public.ride_zones z on z.city = p.city and z.name = p.zone
on conflict (zone_id, name) do nothing;


-- Contrôle : nombre de lieux par zone (actifs / à vérifier)
select z.city, z.name as zone,
       count(*) filter (where pl.is_active)     as actifs,
       count(*) filter (where not pl.is_active) as a_verifier
from public.ride_zones z
left join public.ride_places pl on pl.zone_id = z.id
group by z.city, z.name, z.position
order by z.city desc, z.position;
