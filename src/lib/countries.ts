// Country codes for phone numbers. Congo-Brazzaville (+242) by default.

export type Country = { iso: string; name: string; dial: string; flag: string; example: string };

export const COUNTRIES: Country[] = [
  { iso: 'CG', name: 'Congo-Brazzaville', dial: '242', flag: '🇨🇬', example: '06 123 45 67' },
  { iso: 'CD', name: 'RD Congo', dial: '243', flag: '🇨🇩', example: '81 234 5678' },
  { iso: 'GA', name: 'Gabon', dial: '241', flag: '🇬🇦', example: '06 12 34 56' },
  { iso: 'CM', name: 'Cameroun', dial: '237', flag: '🇨🇲', example: '6 71 23 45 67' },
  { iso: 'AO', name: 'Angola', dial: '244', flag: '🇦🇴', example: '923 123 456' },
  { iso: 'CF', name: 'Centrafrique', dial: '236', flag: '🇨🇫', example: '70 01 23 45' },
  { iso: 'TD', name: 'Tchad', dial: '235', flag: '🇹🇩', example: '63 01 23 45' },
  { iso: 'GQ', name: 'Guinée équatoriale', dial: '240', flag: '🇬🇶', example: '222 123 456' },
  { iso: 'CI', name: 'Côte d’Ivoire', dial: '225', flag: '🇨🇮', example: '01 23 45 67 89' },
  { iso: 'SN', name: 'Sénégal', dial: '221', flag: '🇸🇳', example: '70 123 45 67' },
  { iso: 'ML', name: 'Mali', dial: '223', flag: '🇲🇱', example: '65 01 23 45' },
  { iso: 'BF', name: 'Burkina Faso', dial: '226', flag: '🇧🇫', example: '70 12 34 56' },
  { iso: 'BJ', name: 'Bénin', dial: '229', flag: '🇧🇯', example: '01 90 01 12 34' },
  { iso: 'TG', name: 'Togo', dial: '228', flag: '🇹🇬', example: '90 11 23 45' },
  { iso: 'NG', name: 'Nigeria', dial: '234', flag: '🇳🇬', example: '802 123 4567' },
  { iso: 'GH', name: 'Ghana', dial: '233', flag: '🇬🇭', example: '23 123 4567' },
  { iso: 'RW', name: 'Rwanda', dial: '250', flag: '🇷🇼', example: '720 123 456' },
  { iso: 'ZA', name: 'Afrique du Sud', dial: '27', flag: '🇿🇦', example: '71 123 4567' },
  { iso: 'MA', name: 'Maroc', dial: '212', flag: '🇲🇦', example: '6 50 12 34 56' },
  { iso: 'DZ', name: 'Algérie', dial: '213', flag: '🇩🇿', example: '5 51 23 45 67' },
  { iso: 'TN', name: 'Tunisie', dial: '216', flag: '🇹🇳', example: '20 123 456' },
  { iso: 'FR', name: 'France', dial: '33', flag: '🇫🇷', example: '6 12 34 56 78' },
  { iso: 'BE', name: 'Belgique', dial: '32', flag: '🇧🇪', example: '470 12 34 56' },
  { iso: 'CH', name: 'Suisse', dial: '41', flag: '🇨🇭', example: '78 123 45 67' },
  { iso: 'PT', name: 'Portugal', dial: '351', flag: '🇵🇹', example: '912 345 678' },
  { iso: 'ES', name: 'Espagne', dial: '34', flag: '🇪🇸', example: '612 34 56 78' },
  { iso: 'IT', name: 'Italie', dial: '39', flag: '🇮🇹', example: '312 345 6789' },
  { iso: 'DE', name: 'Allemagne', dial: '49', flag: '🇩🇪', example: '1512 3456789' },
  { iso: 'GB', name: 'Royaume-Uni', dial: '44', flag: '🇬🇧', example: '7400 123456' },
  { iso: 'US', name: 'États-Unis / Canada', dial: '1', flag: '🇺🇸', example: '201 555 0123' },
  { iso: 'CN', name: 'Chine', dial: '86', flag: '🇨🇳', example: '131 2345 6789' },
  { iso: 'IN', name: 'Inde', dial: '91', flag: '🇮🇳', example: '81234 56789' },
  { iso: 'LB', name: 'Liban', dial: '961', flag: '🇱🇧', example: '71 123 456' },
  { iso: 'AE', name: 'Émirats arabes unis', dial: '971', flag: '🇦🇪', example: '50 123 4567' },
  { iso: 'TR', name: 'Turquie', dial: '90', flag: '🇹🇷', example: '501 234 56 78' },
];

export const DEFAULT_COUNTRY = COUNTRIES[0];
