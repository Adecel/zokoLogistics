import type { Settings } from './settings';

// Terms of use and privacy policy, shown at /legal/terms and /legal/privacy.
// Rules that the team can change (cancellation, fuel, contacts) are read
// from app_settings so the text always matches the app.

export type LegalDocKey = 'terms' | 'privacy' | 'partner';

export type LegalSection = { title: string; paragraphs?: string[]; items?: string[] };

export type LegalDoc = { title: string; updated: string; intro: string; sections: LegalSection[] };

const UPDATED = '5 décembre 2026';

function contactLine(settings?: Settings) {
  const ways = [
    settings?.support_whatsapp && `WhatsApp : ${settings.support_whatsapp}`,
    settings?.support_phone && `Téléphone : ${settings.support_phone}`,
  ].filter(Boolean);
  const where = 'la page Profil > Aide et support de l’application';
  return ways.length ? `${ways.join(' · ')}, ou depuis ${where}.` : `Depuis ${where}.`;
}

function terms(settings?: Settings): LegalDoc {
  const city = settings?.city || 'Pointe-Noire';
  const cancel = settings
    ? [
        `Jusqu’à ${settings.free_cancel_until_days_before} jour(s) avant le départ : remboursement intégral.`,
        `Le jour même : ${settings.same_day_cancel_refund_pct} % du montant payé est remboursé.`,
      ]
    : ['Les règles d’annulation et de remboursement sont affichées dans Profil > Aide et support.'];
  const fuel =
    settings && settings.included_fuel_liters > 0
      ? [`${settings.included_fuel_liters} litres de carburant sont inclus. Au-delà, le carburant est à votre charge.`]
      : [];

  return {
    title: 'Conditions d’utilisation',
    updated: UPDATED,
    intro:
      'Ces conditions expliquent comment utiliser l’application Zoko et réserver un véhicule. En créant un compte, vous les acceptez. Lisez-les avant de réserver.',
    sections: [
      {
        title: '1. Qui sommes-nous',
        paragraphs: [
          `Zoko est un service de location de véhicules, avec ou sans chauffeur, à ${city}. L’application vous permet de voir les véhicules, leurs prix, de réserver et de suivre vos réservations.`,
        ],
      },
      {
        title: '2. Votre compte',
        items: [
          'Vous devez avoir au moins 18 ans pour créer un compte.',
          'Les informations que vous donnez (nom, téléphone, e-mail) doivent être exactes et à jour.',
          'Votre mot de passe est personnel. Ne le partagez avec personne. Vous êtes responsable de ce qui est fait avec votre compte.',
          'Si vous pensez que quelqu’un utilise votre compte, changez votre mot de passe et prévenez-nous.',
        ],
      },
      {
        title: '3. Réserver un véhicule',
        items: [
          'Vous choisissez un véhicule, une date, une heure de départ et une durée. Le prix est affiché avant de valider.',
          'Une réservation est confirmée seulement après la vérification de votre paiement par notre équipe.',
          'Le prix affiché au moment de la réservation est celui que vous payez, même si nos tarifs changent ensuite.',
          'Tout dépassement de la durée réservée entame une nouvelle tranche horaire, qui est facturée.',
          'Les conditions affichées au moment de la réservation (pièce d’identité, contrat, etc.) font partie de ces conditions.',
          'Course immédiate : le prix est fixe selon la zone de départ et la zone d’arrivée choisies, et se paie selon les moyens proposés dans l’application. Un trajet hors de ces zones peut être facturé en plus, après accord avec vous. L’annulation est gratuite tant que la course n’a pas commencé.',
          'Suivi du trajet : pendant une course ou une location, vous voyez la position du véhicule sur une carte (envoyée par le téléphone du chauffeur, ou par le vôtre si vous activez « Partager ma position »). Vous pouvez envoyer un lien de suivi à vos proches ; toute personne qui a ce lien voit le trajet, sans compte, jusqu’à 1 h après la fin. Ne le partagez qu’avec des personnes de confiance.',
        ],
      },
      {
        title: '4. Paiement',
        items: [
          'Les moyens de paiement acceptés sont affichés dans l’application (Mobile Money, virement…).',
          'Envoyez le montant exact. Si vous joignez une preuve (capture, reçu), elle doit être authentique.',
          'Une fausse preuve de paiement entraîne l’annulation de la réservation et peut entraîner la fermeture du compte.',
        ],
      },
      { title: '5. Annulation et remboursement', items: cancel },
      {
        title: '6. Le jour de la location',
        items: [
          'Présentez une pièce d’identité valide. Un contrat est signé au départ.',
          'Pour une location sans chauffeur, vous devez avoir un permis de conduire valide et nous en communiquer le numéro.',
          ...fuel,
          'Vérifiez l’état du véhicule avec notre équipe au départ et au retour.',
        ],
      },
      {
        title: '7. Vos engagements',
        items: [
          'Utiliser le véhicule normalement et en bon père de famille.',
          'Respecter le code de la route et la loi. Le véhicule ne doit pas servir à une activité illégale.',
          'Sans chauffeur : ne pas confier le véhicule à une autre personne, et rendre le véhicule à l’heure prévue.',
          'Sans chauffeur : les amendes et les dommages causés pendant la location sont à votre charge, selon le contrat signé.',
          'Respecter nos chauffeurs et notre équipe.',
        ],
      },
      {
        title: '8. Nos engagements',
        items: [
          'Fournir un véhicule entretenu et en bon état, à l’heure convenue.',
          'Avec chauffeur : vous fournir un chauffeur qualifié.',
          'Si nous devons annuler votre réservation (panne, véhicule indisponible), vous êtes remboursé intégralement.',
          'L’application peut être momentanément indisponible (maintenance, réseau). Nous faisons notre possible pour limiter ces coupures.',
        ],
      },
      {
        title: '9. Suspension du compte',
        paragraphs: [
          'Nous pouvons suspendre ou fermer un compte en cas de fraude, de fausses informations, de non-paiement ou de comportement dangereux ou irrespectueux.',
        ],
      },
      {
        title: '10. Supprimer votre compte',
        paragraphs: [
          'Vous pouvez supprimer votre compte à tout moment depuis Profil > Supprimer mon compte, sauf s’il vous reste une réservation en attente, confirmée ou en cours.',
        ],
      },
      {
        title: '11. Modifications',
        paragraphs: [
          'Nous pouvons modifier ces conditions. La date de mise à jour est indiquée en haut de cette page. Les changements importants vous seront signalés dans l’application. Les réservations déjà faites restent soumises aux conditions acceptées au moment de la réservation.',
        ],
      },
      {
        title: '12. Litiges',
        paragraphs: [
          `Ces conditions sont soumises au droit de la République du Congo. En cas de problème, contactez-nous d’abord : nous chercherons une solution à l’amiable. À défaut, les tribunaux de ${city} seront compétents.`,
        ],
      },
      { title: '13. Nous contacter', paragraphs: [contactLine(settings)] },
    ],
  };
}

function privacy(settings?: Settings): LegalDoc {
  return {
    title: 'Politique de confidentialité',
    updated: UPDATED,
    intro:
      'Cette page explique quelles informations Zoko collecte, pourquoi, qui peut les voir et comment vous gardez le contrôle. Nous collectons seulement ce qui est utile pour vos réservations.',
    sections: [
      {
        title: '1. Les informations que nous collectons',
        items: [
          'Votre compte : nom, numéro de téléphone, adresse e-mail et mot de passe (enregistré de façon chiffrée, personne ne peut le lire, même pas notre équipe).',
          'Vos réservations : dates, heures, durée, véhicule, adresses de prise en charge et de retour, téléphone de contact et vos remarques.',
          'Location sans chauffeur : le numéro de votre permis de conduire.',
          'Vos paiements : moyen choisi, montant, et la preuve que vous envoyez (capture de SMS, photo de reçu).',
          'Suivi du trajet : pendant une course ou une location avec chauffeur, le téléphone du chauffeur envoie la position du véhicule (GPS).',
          'Votre position GPS : seulement si vous activez « Partager ma position » pendant un trajet, et seulement tant que l’application est ouverte. Vous pouvez arrêter à tout moment ; le partage s’arrête aussi tout seul à la fin du trajet.',
          'Nous ne collectons pas vos contacts ni vos numéros de carte bancaire.',
        ],
      },
      {
        title: '2. Pourquoi nous les utilisons',
        items: [
          'Créer et gérer votre compte.',
          'Traiter vos réservations et vous attribuer un véhicule et, si besoin, un chauffeur.',
          'Vérifier vos paiements et effectuer les remboursements.',
          'Vous envoyer des notifications utiles (confirmation, rappel, changement de statut).',
          'Vous contacter au sujet d’une réservation.',
          'Prévenir la fraude et respecter nos obligations comptables.',
        ],
        paragraphs: ['Nous n’utilisons pas vos informations pour de la publicité et nous ne les vendons jamais.'],
      },
      {
        title: '3. Qui peut les voir',
        items: [
          'L’équipe Zoko, uniquement ce qui est nécessaire à chaque rôle (gérance, agents, comptabilité).',
          'Le chauffeur de votre réservation : votre nom, votre téléphone et les adresses du trajet.',
          'Les personnes à qui vous envoyez le lien de suivi : la position du véhicule et le trajet, jusqu’à 1 h après la fin.',
          'Nos prestataires techniques qui hébergent l’application et les données. Ils peuvent être situés hors du Congo et sont tenus de protéger vos données.',
          'Les autorités, seulement si la loi nous y oblige.',
        ],
      },
      {
        title: '4. Combien de temps nous les gardons',
        items: [
          'Tant que votre compte est actif.',
          'Si vous supprimez votre compte : votre nom, votre téléphone et votre e-mail sont effacés et la connexion est désactivée.',
          'L’historique de vos réservations passées est conservé de façon anonyme, pour notre comptabilité.',
          'Les positions GPS d’un trajet sont conservées avec l’historique de la réservation (en cas de réclamation ou de litige). Elles ne sont plus visibles par le lien de suivi 1 h après la fin.',
        ],
      },
      {
        title: '5. Sécurité',
        paragraphs: [
          'Les échanges entre l’application et nos serveurs sont chiffrés. L’accès aux données est limité selon le rôle de chaque membre de l’équipe. Aucun système n’est sûr à 100 % : protégez aussi votre compte avec un mot de passe solide que vous n’utilisez nulle part ailleurs.',
        ],
      },
      {
        title: '6. Vos droits',
        items: [
          'Voir et corriger vos informations : Profil > Mes informations.',
          'Supprimer votre compte : Profil > Supprimer mon compte.',
          'Obtenir une copie de vos données, poser une question ou vous opposer à un usage : contactez-nous (voir ci-dessous).',
        ],
        paragraphs: ['Nous répondons à votre demande dans les meilleurs délais, et au plus tard sous 30 jours.'],
      },
      {
        title: '7. Mineurs',
        paragraphs: ['L’application est réservée aux personnes de 18 ans et plus. Nous ne collectons pas sciemment de données sur des mineurs.'],
      },
      {
        title: '8. Modifications',
        paragraphs: [
          'Nous pouvons mettre à jour cette politique. La date de mise à jour est indiquée en haut de cette page, et les changements importants vous seront signalés dans l’application.',
        ],
      },
      { title: '9. Nous contacter', paragraphs: [contactLine(settings)] },
    ],
  };
}

function partner(settings?: Settings): LegalDoc {
  const owner = settings?.partner_share_pct_owner_drives;
  const zoko = settings?.partner_share_pct_zoko_drives;
  return {
    title: 'Conditions Zoko Partenaire',
    updated: UPDATED,
    intro:
      'Ces conditions s’ajoutent aux conditions d’utilisation. Elles s’appliquent si vous mettez votre véhicule à disposition de Zoko.',
    sections: [
      {
        title: '1. Inscription',
        items: [
          settings?.partner_fee_note || 'L’inscription est gratuite pendant le lancement.',
          'Zoko pourra rendre l’inscription payante plus tard. Vous serez prévenu à l’avance et pourrez arrêter sans frais.',
          'Le gérant de Zoko valide votre compte, puis chaque véhicule. Il peut refuser ou suspendre un compte.',
        ],
      },
      {
        title: '2. Votre véhicule',
        items: [
          'Vous êtes propriétaire du véhicule, ou autorisé par écrit à le mettre à disposition.',
          'Il est assuré, en règle (carte grise, visite technique) et en bon état. Vous fournissez les documents si Zoko les demande.',
          'Les informations et photos que vous envoyez sont exactes.',
          'Zoko fixe le prix proposé aux clients selon le modèle et l’état du véhicule.',
        ],
      },
      {
        title: '3. Disponibilités et missions',
        items: [
          'Vous indiquez quand votre véhicule est disponible : maintenant (courses immédiates) ou à des dates précises (réservations).',
          'Zoko attribue les missions. Vous pouvez refuser une mission avant son début ; prévenez le plus tôt possible.',
          'Des refus répétés ou des absences peuvent entraîner la suspension du compte.',
          'Si vous conduisez : permis valide, respect du code de la route, ponctualité et courtoisie envers les clients.',
          'Si vous conduisez une course : la position GPS de votre téléphone est partagée avec Zoko et le client pendant la course, depuis l’écran chauffeur, pour le suivi en direct.',
        ],
      },
      {
        title: '4. Rémunération',
        items: [
          owner !== undefined && zoko !== undefined
            ? `Vous recevez ${owner} % du prix de la mission quand vous conduisez, ${zoko} % quand Zoko conduit (taux en vigueur au moment de l’attribution).`
            : 'Vous recevez un pourcentage du prix de la mission, affiché dans votre espace partenaire.',
          'Les gains affichés dans l’application sont des estimations. Zoko vous règle selon les missions réellement effectuées et payées.',
          'Zoko peut modifier ces pourcentages pour les missions futures, en vous prévenant.',
        ],
      },
      {
        title: '5. Responsabilités',
        items: [
          'Pendant une mission conduite par un chauffeur Zoko ou par un client, l’usage du véhicule est encadré par le contrat de location de Zoko.',
          'En cas de dommage, d’accident ou d’amende, prévenez Zoko immédiatement. Les responsabilités sont établies selon le contrat et l’assurance.',
          'L’entretien courant du véhicule reste à votre charge.',
        ],
      },
      {
        title: '6. Arrêter',
        paragraphs: [
          'Vous pouvez désactiver votre véhicule à tout moment (plus de disponibilité) ou demander à quitter le programme. Les missions déjà acceptées doivent être assurées ou refusées à temps.',
        ],
      },
      { title: '7. Nous contacter', paragraphs: [contactLine(settings)] },
    ],
  };
}

export function legalDoc(key: LegalDocKey, settings?: Settings): LegalDoc {
  return key === 'terms' ? terms(settings) : key === 'partner' ? partner(settings) : privacy(settings);
}
