import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { COUNTRIES, type Country } from '../lib/countries';

// Phone number with a country picker (flag + code), Congo +242 by default.
// `variant`: 'app' (client screens) or 'admin' (dashboard forms).
export function PhoneField({
  label,
  country,
  onCountryChange,
  value,
  onChangeText,
  error,
  variant = 'app',
  onSubmitEditing,
}: {
  label: string;
  country: Country;
  onCountryChange: (c: Country) => void;
  value: string; // national number, as typed
  onChangeText: (t: string) => void;
  error?: string;
  variant?: 'app' | 'admin';
  onSubmitEditing?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const admin = variant === 'admin';
  const borderColor = error ? Colors.danger : focused ? Colors.primary : Colors.border;

  const list = useMemo(() => {
    const s = normalize(search.trim());
    if (!s) return COUNTRIES;
    return COUNTRIES.filter((c) => normalize(c.name).includes(s) || c.dial.startsWith(s.replace(/^\+/, '')));
  }, [search]);

  return (
    <View style={styles.wrap}>
      <Text style={admin ? styles.labelAdmin : styles.label}>{label}</Text>
      <View style={[styles.field, admin ? styles.fieldAdmin : styles.fieldApp, { borderColor }]}>
        <Pressable
          onPress={() => setOpen(true)}
          style={styles.country}
          accessibilityRole="button"
          accessibilityLabel={`Pays : ${country.name}, +${country.dial}. Changer`}
        >
          <Text style={styles.flag}>{country.flag}</Text>
          <Text style={styles.dial}>+{country.dial}</Text>
          <Ionicons name="chevron-down" size={14} color={Colors.textMuted} />
        </Pressable>
        <View style={styles.separator} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={country.example}
          placeholderTextColor={Colors.textMuted}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel-national"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSubmitEditing={onSubmitEditing}
          style={[styles.input, admin && { fontSize: 16 }]}
        />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={styles.modal} edges={['top', 'bottom']}>
          <View style={styles.modalInner}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Indicatif du pays</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityLabel="Fermer">
                <Ionicons name="close" size={26} color={Colors.text} />
              </Pressable>
            </View>
            <View style={styles.search}>
              <Ionicons name="search" size={18} color={Colors.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Rechercher un pays ou un indicatif…"
                placeholderTextColor={Colors.textMuted}
                style={styles.searchInput}
                autoCorrect={false}
              />
            </View>
          </View>
          <FlatList
            data={list}
            keyExtractor={(c) => c.iso}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.modalInner}
            ListEmptyComponent={<Text style={styles.empty}>Aucun pays ne correspond.</Text>}
            renderItem={({ item }) => {
              const active = item.iso === country.iso;
              return (
                <Pressable
                  onPress={() => {
                    onCountryChange(item);
                    setOpen(false);
                    setSearch('');
                  }}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.flag}>{item.flag}</Text>
                  <Text style={[styles.rowName, active && { color: Colors.primary }]}>{item.name}</Text>
                  <Text style={styles.rowDial}>+{item.dial}</Text>
                  {active && <Ionicons name="checkmark" size={20} color={Colors.primary} />}
                </Pressable>
              );
            }}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}

// Search without accents: "cote" finds "Côte d’Ivoire"
function normalize(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.xs, alignSelf: 'stretch' },
  label: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  labelAdmin: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.text },
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: Radius.md, backgroundColor: Colors.white },
  fieldApp: { height: 52, paddingRight: Spacing.md },
  fieldAdmin: { minHeight: 44, paddingRight: Spacing.sm + 4 },
  country: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: Spacing.sm + 4, paddingRight: Spacing.sm, alignSelf: 'stretch' },
  flag: { fontSize: 20 },
  dial: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  separator: { width: 1, height: '55%', backgroundColor: Colors.border, marginRight: Spacing.sm },
  input: { flex: 1, alignSelf: 'stretch', fontFamily: Fonts.regular, fontSize: 15, color: Colors.text, minWidth: 0 },
  error: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.danger },

  modal: { flex: 1, backgroundColor: Colors.background },
  modalInner: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Spacing.md },
  modalTitle: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.navy },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    height: 48,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.white,
    marginBottom: Spacing.sm,
  },
  searchInput: { flex: 1, fontFamily: Fonts.regular, fontSize: 15, color: Colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.border },
  rowName: { flex: 1, fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  rowDial: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.textMuted },
  empty: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.textMuted, textAlign: 'center', paddingVertical: Spacing.xl },
});
