import type { Profile } from '../auth';

export type Role = Profile['role'];

// Roles that can open the dashboard
export const STAFF_ROLES: Role[] = ['admin', 'manager', 'accountant', 'agent'];

// Roles a person can request when signing up on the dashboard
export const REQUESTABLE_ROLES: Role[] = ['manager', 'accountant', 'admin'];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  manager: 'Gérant',
  accountant: 'Finance',
  agent: 'Agent',
  driver: 'Chauffeur',
  client: 'Client',
};

export const ROLE_DESCRIPTIONS: Partial<Record<Role, string>> = {
  admin: 'Tous les droits, y compris la suppression',
  manager: 'Flotte, chauffeurs, partenaires, clients, paramètres',
  accountant: 'Réservations, paiements, remboursements, frais, promotions et rapports',
  agent: 'Service client (messages et réclamations des clients et chauffeurs). Voit la flotte, les chauffeurs, partenaires, courses, clients, réservations et paramètres, sans rien modifier : il demande au gérant',
};

// Roles that see pages but cannot change anything (the database refuses their writes).
// They ask the manager through the internal chat instead.
export const READ_ONLY_ROLES: Role[] = ['agent'];

export function isReadOnly(role: Role | undefined) {
  return !!role && READ_ONLY_ROLES.includes(role);
}

export function isStaff(profile: Pick<Profile, 'role' | 'is_active'> | null | undefined) {
  return !!profile && profile.is_active !== false && STAFF_ROLES.includes(profile.role);
}

// What each part of the dashboard needs to be SEEN. Mirrors the database rules
// (RLS policies): hiding a button here is only for comfort, the server decides.
// A read-only role (agent) sees these pages without their edit buttons.
export type Permission =
  | 'dashboard'
  | 'reservations' // see reservations
  | 'reservations.operate' // confirm, assign vehicle/driver, start, finish, cancel
  | 'payments' // verify payments, refunds, charges
  | 'fleet' // vehicles, rates, photos
  | 'rides' // ride zones and prices
  | 'partners' // Zoko Partenaire: approve owners and their vehicles
  | 'drivers'
  | 'clients'
  | 'clients.manage' // deactivate a client
  | 'promotions'
  | 'reports'
  | 'settings'
  | 'team' // access requests and roles
  | 'team_chat' // see the whole team (presence) and internal chat
  | 'support' // customer service chat with clients and drivers
  | 'delete'; // delete anything

const PERMISSIONS: Record<Permission, Role[]> = {
  dashboard: ['admin', 'manager', 'accountant', 'agent'],
  // Réservations : Finance et agents (lecture), Admin (opérations) ; pas le gérant
  reservations: ['admin', 'accountant', 'agent'],
  'reservations.operate': ['admin'],
  payments: ['admin', 'accountant'],
  fleet: ['admin', 'manager', 'agent'],
  rides: ['admin', 'manager', 'agent'],
  partners: ['admin', 'manager', 'agent'],
  drivers: ['admin', 'manager', 'agent'],
  clients: ['admin', 'manager', 'accountant', 'agent'],
  'clients.manage': ['admin', 'manager'],
  promotions: ['admin', 'accountant'],
  reports: ['admin', 'accountant'],
  settings: ['admin', 'manager', 'agent'],
  team: ['admin'],
  team_chat: ['admin', 'manager', 'accountant', 'agent'],
  // Service client : les agents ; l'admin voit tout ce que voit l'agent
  support: ['admin', 'agent'],
  delete: ['admin'],
};

export function can(role: Role | undefined, permission: Permission) {
  return !!role && PERMISSIONS[permission].includes(role);
}
