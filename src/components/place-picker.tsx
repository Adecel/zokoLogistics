import { View } from 'react-native';
import { Spacing } from '../constants/zoko';
import type { PlaceChoice, RidePlace } from '../lib/rides';
import { ZokoInput } from './zoko-input';
import { SearchSelect } from './zone-picker';

const OTHER = '__other__';

// Pickup / destination of a ride: a landmark of the chosen zone (dropdown,
// managed by the team), or « Autre lieu » with a free address. After picking a
// landmark, the client can add a detail (« devant l'entrée »).
export function PlacePicker({
  label,
  icon,
  zoneName,
  places,
  value,
  onChange,
  required,
  error,
}: {
  label: string;
  icon: 'location-outline' | 'navigate-outline';
  zoneName: string | null; // null = zone not chosen yet
  places: RidePlace[]; // landmarks of that zone
  value: PlaceChoice;
  onChange: (v: PlaceChoice) => void;
  required?: boolean;
  error?: string;
}) {
  const freeText = value.other || places.length === 0;

  // Zone without landmarks yet: plain address field, as before
  if (zoneName && places.length === 0) {
    return (
      <ZokoInput
        label={label}
        icon={icon}
        placeholder="Rue, point de repère (ex. devant la pharmacie…)"
        value={value.detail}
        onChangeText={(detail) => onChange({ placeId: null, other: true, detail })}
        error={error}
      />
    );
  }

  return (
    <View style={{ gap: Spacing.sm }}>
      <SearchSelect
        label={label}
        icon={icon}
        items={places.map((p) => ({ id: p.id, name: p.name }))}
        value={value.other ? OTHER : value.placeId}
        onChange={(id) => onChange(id === OTHER ? { placeId: null, other: true, detail: '' } : { placeId: id, other: false, detail: '' })}
        placeholder={`Choisir un lieu à ${zoneName ?? ''}`}
        searchPlaceholder="Rechercher un lieu…"
        extra={{ id: OTHER, name: 'Autre lieu', sub: 'Saisir l’adresse ou un autre point de repère', icon: 'create-outline' }}
        disabled={!zoneName}
        disabledText={required ? 'Choisissez d’abord la zone de départ' : 'Choisissez d’abord la zone d’arrivée'}
        error={!freeText ? error : undefined}
      />
      {zoneName && freeText && (
        <ZokoInput
          label="Adresse"
          icon="create-outline"
          placeholder="Rue, point de repère (ex. devant la pharmacie…)"
          value={value.detail}
          onChangeText={(detail) => onChange({ ...value, detail })}
          error={error}
        />
      )}
      {zoneName && value.placeId && !value.other && (
        <ZokoInput
          label="Précision (facultatif)"
          icon="create-outline"
          placeholder="Ex. devant l’entrée principale"
          value={value.detail}
          onChangeText={(detail) => onChange({ ...value, detail })}
        />
      )}
    </View>
  );
}
