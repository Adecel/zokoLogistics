import { Platform } from 'react-native';

// Rules for every new password (sign-up, change, driver access).
// Also set them in Supabase: Authentication > Providers > Email > password requirements.

export const PASSWORD_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: '8 caractères minimum', test: (p) => p.length >= 8 },
  { label: 'Une lettre', test: (p) => /\p{L}/u.test(p) },
  { label: 'Un chiffre', test: (p) => /\d/.test(p) },
  { label: 'Un caractère spécial (# @ $ ! % & * ? …)', test: (p) => /[^\p{L}\d\s]/u.test(p) },
];

export const PASSWORD_HINT = '8 caractères min., lettre, chiffre et caractère spécial';

export function isStrongPassword(p: string) {
  return PASSWORD_RULES.every((r) => r.test(p));
}

// French message for the first rule not met, or null when the password is strong
export function passwordError(p: string): string | null {
  const missing = PASSWORD_RULES.filter((r) => !r.test(p)).map((r) => r.label.toLowerCase());
  return missing.length ? `Mot de passe trop faible : il manque ${missing.join(', ')}.` : null;
}

// Where the "reset your password" e-mail link sends the person (page reset-password.tsx).
// Native apps open the website: the link must be listed in Supabase >
// Authentication > URL Configuration > Redirect URLs.
export function resetPasswordUrl() {
  const origin =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location.origin
      : (process.env.EXPO_PUBLIC_SITE_URL ?? 'https://zokologistics.vercel.app');
  return `${origin}/reset-password`;
}
