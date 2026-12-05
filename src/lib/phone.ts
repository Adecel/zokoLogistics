// Congo-Brazzaville numbers: 9 digits starting with 0 (06 123 45 67), country code 242.

// Any format -> "242061234567", or null if it doesn't look like a phone number
export function phoneDigits(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 9 && digits.startsWith('0')) digits = '242' + digits;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

// "242061234567" -> "+242 06 123 45 67"
export function formatPhone(digits: string) {
  const m = digits.match(/^242(\d{2})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+242 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${digits}`;
}

// Number typed with a country picker -> international digits ("242061234567"), or null.
// Congo keeps its leading 0 (06 123 45 67 -> +242 06 123 45 67); elsewhere the
// national 0 is dropped (France 06 12… -> +33 6 12…).
export function internationalDigits(dial: string, national: string): string | null {
  let n = national.replace(/\D/g, '');
  if (dial === '242') {
    if (n.length === 8 && !n.startsWith('0')) n = '0' + n; // "6 123 45 67" typed without the 0
    return n.length === 9 && n.startsWith('0') ? '242' + n : null;
  }
  n = n.replace(/^0+/, '');
  const all = dial + n;
  return n.length >= 6 && all.length <= 15 ? all : null;
}
