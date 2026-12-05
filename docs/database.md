# Base de données Zoko

PostgreSQL hébergé sur **Supabase** (comptes, base, stockage des photos, sécurité par rôle).

- Schéma : [`supabase/migrations/20261122120000_initial_schema.sql`](../supabase/migrations/20261122120000_initial_schema.sql)
- Données de départ (modèles, tarifs, paramètres) : [`supabase/seed.sql`](../supabase/seed.sql)

## Schéma des tables

```mermaid
erDiagram
    profiles ||--o{ reservations : "réserve (client)"
    profiles ||--o| drivers : "est chauffeur"
    profiles ||--o{ notifications : reçoit
    vehicle_models ||--o{ vehicles : "a des véhicules"
    vehicle_models ||--o{ vehicle_photos : "a des photos"
    vehicle_models ||--o{ rates : "a des tarifs"
    vehicle_models ||--o{ reservations : "modèle choisi"
    vehicles ||--o{ reservations : "véhicule attribué"
    drivers ||--o{ reservations : "conduit"
    rates ||--o{ reservations : "tarif appliqué"
    promotions ||--o{ reservations : "code promo"
    reservations ||--o{ payments : "paiements / remboursements"
    reservations ||--o{ reservation_charges : "frais en plus"
    reservations ||--o{ reservation_status_history : "historique"
    reservations ||--o{ notifications : concerne
```

## Les tables

| Table | Rôle |
|---|---|
| `profiles` | Chaque utilisateur : client ou équipe. Le **rôle** décide des droits : `client`, `manager` (gérante), `agent`, `driver`, `accountant`, `admin`. |
| `vehicle_models` | Ce que le client choisit : S-Presso, Jimny, Fronx (places, boîte, équipements). |
| `vehicles` | Les véhicules réels (une plaque = une ligne). Une réservation est attribuée à un véhicule précis. |
| `vehicle_photos` | Photos de chaque modèle. |
| `rates` | Tarifs 6 h / 12 h par modèle, **avec historique** : un changement de prix ajoute une ligne, les anciennes réservations gardent leur prix. |
| `drivers` | Infos chauffeur (permis, disponibilité). Le client peut choisir un chauffeur libre, sinon l'agent l'attribue. |
| `promotions` | Codes promo (% ou montant fixe, dates, nombre d'utilisations max). |
| `reservations` | Le cœur : client, modèle, véhicule, **avec ou sans chauffeur** (`with_driver`), chauffeur choisi, n° de permis du client s'il conduit, date, durée, lieu de prise en charge, prix, statut. |
| `reservation_charges` | Frais ajoutés après coup : dépassement horaire, carburant au-delà des 5 L. |
| `payments` | Paiements et remboursements : Airtel Money, MTN Mobile Money, virement. |
| `reservation_status_history` | Qui a changé le statut, quand : **traçabilité complète**. |
| `notifications` | Notifications dans l'app pour les clients et l'équipe. |
| `app_settings` | Règles modifiables sans toucher au code (délai minimum, remboursement le jour J...). |
| `ride_zones` | Zones des **courses immédiates** : arrondissements ou quartiers reconnus, par ville. |
| `ride_routes` | Trajet zone A ↔ zone B (même prix dans les deux sens) et sa durée estimée. |
| `ride_fares` | Prix d'un trajet **pour chaque modèle**, avec historique. Modifiable par les agents. |

| `partners` | **Zoko Partenaire** : demande d'un propriétaire (ville, conduit-il lui-même, permis), validée par le gérant. |
| `partner_vehicles` | Véhicules proposés par les partenaires. Validés par le gérant, ils entrent dans `vehicles` avec `owner_id`. |
| `vehicle_availability` | Plages de disponibilité futures d'un véhicule partenaire (réservations). |
| `ride_places` | Lieux de repère d'une zone (marché, hôpital, mairie…), proposés au client comme point de prise en charge ou destination. Gérés dans Tableau de bord > Courses > Lieux de repère. |
| `trip_locations` | Positions GPS envoyées pendant un trajet (suivi en direct), par le chauffeur ou par le client (`source`). |
| `ride_estimates` | Distance et durée estimées par IA entre deux zones (cache des estimations). |

### Prix estimés par IA (trajets sans prix)

- Si un trajet n'a **aucun** prix fixé, l'app appelle la fonction Edge `estimate-ride` ([`supabase/functions/estimate-ride`](../supabase/functions/estimate-ride/index.ts)). Claude estime la distance routière et la durée entre les deux zones ; le résultat est gardé dans `ride_estimates` (un seul appel par trajet).
- Le **prix** est calculé par la base (`ride_estimate_price`) : droite prix / km apprise sur les prix déjà fixés pour ce modèle (dès 3 trajets tarifés dont la distance est connue), sinon barème `ride_estimate_pricing` × la gamme du véhicule (rapport de ses tarifs de location).
- La course garde `price_is_estimate = true` ; l'agent valide ou ajuste le prix dans la fiche. Désactivable avec `ride_ai_estimates_enabled`.
- Déploiement : secret `ANTHROPIC_API_KEY` dans Supabase (Edge Functions > Secrets), puis `npx supabase functions deploy estimate-ride --project-ref <ref>`.

### Suivi de course en temps réel

- Le chauffeur (compte chauffeur, ou partenaire qui conduit) ouvre la course dans l'app (« Mes courses à conduire ») : sa position est envoyée toutes les ~5 s tant que l'écran est ouvert (`driver_post_location`, stockée dans `trip_locations`). Il démarre et termine la course lui-même (`driver_set_trip_status`).
- Le client voit le véhicule sur une carte (OpenStreetMap) dans « Ma course » et peut partager un lien `…/suivi/<tracking_token>` : `trip_tracking(token)` est lisible sans compte, mais ne montre la position que pendant la course et jusqu'à 1 h après.
- **Espace chauffeur** (vue vert foncé, réservée aux comptes `driver`) : le chauffeur voit ses courses et les réservations avec chauffeur sans chauffeur choisi (`driver_trips`). Il accepte (`driver_accept_trip`), puis « je me rends chez le client » → « je suis devant le client » → démarrer → terminer (`driver_trip_step`). Il ne peut partir chez le client qu'une fois la réservation confirmée par Zoko (sinon il demande la confirmation ou appelle son gérant, `drivers.access_granted_by` / `driver_manager_contact`), et seulement s'il n'a pas déjà une course en cours (`driver_busy_elsewhere`, migration `20261205160000_driver_rules.sql`). Il peut rendre une course avant de partir (`driver_release_trip`). Colonnes `reservations.driver_accepted_at / driver_en_route_at / driver_arrived_at`.
- **Chauffeur en attente de confirmation** : « Demander la confirmation à Zoko » prévient le gérant du chauffeur (`drivers.access_granted_by`, sinon tous les gérants) et tous les utilisateurs Finance, avec `notifications.data.kind = 'driver_help'`. Dans le tableau de bord (cloche), la notification ouvre une fenêtre d'aide : relancer Finance et admins (`staff_relaunch_confirmation`), appeler le chauffeur, et la liste Finance / admins avec leur statut (vert : disponible, jaune : vu il y a moins d'1 h, rouge : plus d'1 h ; `profiles.last_seen_at` mis à jour chaque minute par le tableau de bord ouvert, `touch_presence` / `team_presence`). Migration `20261205180000_driver_help.sql`.
- **Équipe & messages** (tableau de bord, admin / gérant / finance / agent) : toute l'équipe avec son statut de présence (`team_directory`) et messagerie interne en temps réel : canal « Toute l'équipe » (`team_messages.recipient_id` null) ou messages privés, non lus via `team_chat_reads` / `team_chat_summary`. Migration `20261205190000_team_chat.sql`. Appel interne : prévu plus tard.
- **Chauffeur partenaire** : un partenaire validé qui conduit reçoit un accès chauffeur distinct de son compte client (Tableau de bord > Partenaires > Accès chauffeur, `admin_create_partner_driver`). `drivers.partner_id` le relie au partenaire ; il ne conduit que ses véhicules et n'est jamais proposé aux clients. Migration `20261205150000_driver_space.sql`. Quand l'accès est créé ou changé, le compte client du partenaire reçoit une notification (e-mail de connexion, jamais le mot de passe) ; depuis l'onglet Partenaire, il peut demander ou redemander son accès (`partner_request_driver_access`, `partners.driver_access_requested_at`, migration `20261205170000_partner_driver_access.sql`).
- Le client peut aussi partager la position de **son** téléphone (course ou location, avec ou sans chauffeur) : bouton « Partager ma position en direct » dans sa réservation, de 1 h avant le départ jusqu'à la fin (`client_post_location`, `source = 'client'`). Le partage tourne tant que l'app est ouverte et s'arrête tout seul quand le serveur refuse (trajet terminé). Migration `20261205120000_client_location_sharing.sql`.
- Le gérant ouvre l'accès d'un chauffeur à l'app (e-mail + mot de passe) depuis sa fiche (`admin_set_driver_login`).
- Adresse du site pour les liens : paramètre `public_web_url`.

## Zoko Partenaire

Des particuliers mettent leur véhicule à disposition.

- Le client demande à devenir partenaire (onglet Partenaire), le **gérant** valide. Le partenaire propose ensuite ses véhicules ; le gérant valide chacun en le rattachant à un modèle du catalogue (ses prix) ou en créant un nouveau modèle (créé masqué, à compléter avec ses tarifs).
- Un véhicule partenaire n'est proposé aux clients et attribuable que si : partenaire validé et actif, **et** « disponible maintenant » (départ dans l'heure) **ou** une plage `vehicle_availability` couvre tout le créneau. Les règles anti-chevauchement restent les mêmes.
- `vehicles.drive_mode` : `owner` (le propriétaire conduit toujours ; jamais en location sans chauffeur), `zoko`, `either` (l'agent choisit). `reservations.driven_by_owner` indique qui conduit ; le client voit alors le nom et le téléphone du propriétaire.
- Le partenaire voit ses missions (`partner_missions()`), peut refuser une mission confirmée (`partner_decline_mission`) : elle repasse en attente et les agents sont prévenus.
- Gains : `reservations.partner_share_pct` est figé à l'attribution depuis les paramètres `partner_share_pct_owner_drives` / `partner_share_pct_zoko_drives`.

## Courses immédiates

Faute de GPS fiable, une course n'est pas facturée à la distance : le prix est **forfaitaire** pour le trajet « zone de départ → zone d'arrivée » et dépend du modèle (`ride_fares`).

- Une course est une réservation avec `kind = 'ride'`. Elle part **maintenant** et bloque un véhicule réel pendant « approche du chauffeur (`ride_pickup_minutes`) + durée du trajet ». La règle « pas de double réservation » s'applique donc aussi entre courses et locations.
- Le véhicule attribué doit être basé dans la **ville** de la course (`vehicles.city`).
- Le client paie **au chauffeur** à l'arrivée ; l'agent encaisse depuis la fiche. Le client peut annuler tant que la course n'a pas commencé, mais pas la modifier.
- Réglages : `rides_enabled`, `ride_pickup_minutes`. Courses et locations 24 h/24 ; de `night_hours` (22:00 → 06:00) le client voit `night_notice` (la confirmation peut prendre plus de temps) et l'équipe un badge « Nuit » (migration `20261205130000_service_24h.sql`). Zones et prix : Tableau de bord > Courses (gérant, agents, admin).

## Vie d'une réservation

```mermaid
stateDiagram-v2
    [*] --> pending : le client réserve
    pending --> confirmed : un agent attribue le véhicule (+ le chauffeur si besoin)
    pending --> rejected : refusée
    confirmed --> pending : le client change la date
    confirmed --> in_progress : début de la location
    in_progress --> completed : fin
    pending --> cancelled
    confirmed --> cancelled
    confirmed --> no_show : client absent
```

## Règles appliquées par la base (pas seulement par l'app)

Même si l'application a un bug, la base refuse les erreurs :

- **Prix calculé par le serveur** à partir du tarif en vigueur et du code promo. Un prix envoyé par l'app est ignoré.
- **Réservation au moins 1 jour à l'avance** (réglable dans `app_settings`).
- **Durées 6 h ou 12 h** uniquement.
- **Pas de double réservation** : un véhicule, ou un chauffeur, ne peut pas avoir deux locations confirmées qui se chevauchent.
- Le véhicule attribué doit être du **modèle réservé**.
- Un client ne peut ni confirmer sa réservation, ni valider son paiement, ni changer son rôle.
- Un client peut **modifier ou annuler** tant que la location n'a pas commencé. Si une réservation confirmée change de date, elle repasse en attente.
- Les **notifications** et l'**historique** sont créés automatiquement : nouvelle réservation, confirmation, paiement, début et fin de location.

## Qui voit quoi

| | Client | Chauffeur | Agent | Finance | Gérant | Admin |
|---|---|---|---|---|---|---|
| Catalogue et tarifs | ✔ | ✔ | ✔ | ✔ | ✔ + modifier | ✔ + modifier |
| Réservations et courses | les siennes | celles qu'il conduit | toutes + confirmer, attribuer | toutes (lecture) | — | toutes |
| Paiements, frais, remboursements | les siens | — | voir l'état | tous + valider | — | tous |
| Promotions | actives | — | — | ✔ + modifier | — | ✔ |
| Rapports | — | — | — | ✔ | — | ✔ |
| Véhicules, chauffeurs, partenaires | — | — | véhicules | véhicules | ✔ + modifier | ✔ |
| Zones et prix des courses | — | — | ✔ + modifier | — | ✔ + modifier | ✔ |
| Rôles des comptes | — | — | — | — | — | ✔ |

Le gérant ne reçoit plus les notifications de réservations et de paiements : elles vont aux agents (réservations), à Finance (paiements) et à l'admin.

## Rapports prêts à l'emploi (vues SQL)

| Vue | Contenu |
|---|---|
| `reservation_details` | Une ligne par réservation avec tout le contexte : client, véhicule, chauffeur, montants, solde. Idéal pour les exports. |
| `reservation_balances` | Pour chaque réservation : montant dû, payé, remboursé, reste à payer. |
| `report_daily_activity` | Par jour : réservations, confirmées, annulées, heures louées, chiffre réservé. |
| `report_monthly_revenue` | Par mois et par moyen de paiement : encaissé, remboursé, net. |
| `report_vehicle_performance` | Par mois et par véhicule : nombre de locations, heures, revenu. |
| `report_model_demand` | Modèles et durées les plus demandés, demandes perdues. |
| `report_client_stats` | Par client : réservations, annulations, total dépensé, dernière location. Base du programme de fidélité. |
| `report_driver_activity` | Par mois et par chauffeur : courses et heures. |

## Fonctions utilisées par l'app

| Fonction | Rôle |
|---|---|
| `vehicle_catalog(id?)` | Le catalogue : modèles actifs, tarifs en vigueur, photos, nombre de véhicules. Lisible **avant connexion**. Utilisée par l'accueil, le catalogue et la fiche véhicule. |
| `available_models(date, durée)` | Nombre de véhicules libres par modèle pour un créneau, en **temps réel**. |

## Photos des véhicules

La migration `20261122130000_vehicle_photos_storage.sql` crée l'espace de stockage public `vehicle-photos`. Pour ajouter une photo : l'envoyer dans **Storage > vehicle-photos**, copier son URL publique, puis l'ajouter dans la table `vehicle_photos` (`position` 0 = photo principale).

## Paramètres modifiables (`app_settings`)

Tout ce que l'app affiche et qui peut changer vient de la table `app_settings` (colonne `is_public = true` : lisible par l'app). Pour modifier : **Table Editor > app_settings > value**. L'app prend la nouvelle valeur au prochain lancement.

| Clé | Exemple | Utilisée pour |
|---|---|---|
| `city` | `"Pointe-Noire"` | Catalogue |
| `min_days_ahead` / `max_days_ahead` | `1` / `30` | Dates proposées (aussi vérifié par la base) |
| `booking_hours` | `{"start": "00:00", "end": "23:30", "step_minutes": 30}` | Heures de début proposées (aussi vérifié par la base) |
| `night_hours` | `{"start": "22:00", "end": "06:00"}` | Nuit : le client est prévenu que la confirmation peut prendre plus de temps |
| `night_notice` | texte | Message de nuit affiché au client (course ou location avec chauffeur) |
| `included_fuel_liters` | `5` | « Bon à savoir » de la réservation |
| `free_cancel_until_days_before` / `same_day_cancel_refund_pct` | `1` / `50` | Politique d'annulation affichée |
| `booking_conditions` | `["Pièce d'identité obligatoire", ...]` | Conditions affichées à la réservation |
| `welcome_tagline`, `home_subtitle`, `home_banner`, `pricing_note` | textes | Textes de l'app |
| `support_phone`, `support_whatsapp` | `""` | Contact (à remplir) |
| `currency_label`, `utc_offset`, `timezone` | `"FCFA"`, `"+01:00"` | Affichage des prix et des heures |

Les **durées** (6 h, 12 h...) viennent des **tarifs** : ajouter un tarif 24 h pour un modèle suffit pour que l'app propose 24 h.

## Comptes

- Inscription : nom, **e-mail** (obligatoire), **téléphone** (obligatoire, unique), mot de passe.
- Connexion : **e-mail + mot de passe**.
- `email_registered(e-mail)` et `phone_registered(numéro)` indiquent seulement si un compte existe (oui / non), pour afficher « Aucun compte avec cet e-mail », « Un compte existe déjà » ou « Ce numéro est déjà utilisé ».
- Un même numéro ne peut avoir qu'un compte, quel que soit le format saisi (`06 123 45 67`, `+242 06...`).
- « Mot de passe oublié » par e-mail : nécessite un expéditeur e-mail (SMTP) personnalisé dans Supabase, car l'expéditeur par défaut n'écrit qu'aux membres de l'équipe du projet.

## Mise en place

1. Créer un projet sur [supabase.com](https://supabase.com) (région la plus proche : Europe ou Afrique du Sud).
2. **Authentication > Sign In / Providers > Email** : désactiver **Confirm email** (sinon chaque client doit cliquer un lien reçu par e-mail avant de se connecter, et l'expéditeur par défaut de Supabase n'écrit qu'aux membres de l'équipe).
3. **SQL Editor** : exécuter les 10 fichiers de `supabase/migrations/` **dans l'ordre**, puis `supabase/seed.sql`.
4. **Project Settings > API** : copier l'URL et la clé publique (publishable / anon) dans `.env.local` à la racine du projet, puis relancer `npx expo start --clear`.
5. Créer le compte de la gérante depuis l'app (« Créer un compte »), puis dans le SQL Editor :
   `update profiles set role = 'manager' where email = 'gerante@exemple.com';`
6. Remplacer les plaques `A-RENSEIGNER-...` par les vraies et ajouter le 4ᵉ véhicule (Table Editor > vehicles).

## Avec ou sans chauffeur

Migration : [`20261124120000_driver_choice.sql`](../supabase/migrations/20261124120000_driver_choice.sql)

- **Avec chauffeur** (par défaut) : le client choisit un chauffeur dans la liste des chauffeurs libres sur son créneau (fonction `available_drivers`), ou laisse Zoko choisir (`driver_id` vide). L'agent peut changer le chauffeur à la confirmation.
- **Sans chauffeur** : le client conduit lui-même ; son numéro de permis (`client_license_number`) est obligatoire et vérifié à la remise du véhicule.
- Le prix est le même dans les deux cas.
- Un chauffeur déjà demandé ou attribué sur un créneau qui se chevauche ne peut pas être choisi par un autre client.
- Si le client change de chauffeur sur une réservation confirmée, elle repasse en attente.
