import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState, type ComponentProps } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import type { RideZone } from '../lib/rides';

type IconName = ComponentProps<typeof Ionicons>['name'];
export type SelectItem = { id: string; name: string; sub?: string | null };

// Field that opens a searchable list of zones (arrondissements and quartiers)
export function ZonePicker({
  label,
  icon,
  zones,
  value,
  onChange,
  error,
}: {
  label: string;
  icon: 'radio-button-on' | 'flag';
  zones: RideZone[];
  value: string | null;
  onChange: (id: string) => void;
  error?: string;
}) {
  return (
    <SearchSelect
      label={label}
      icon={icon}
      items={zones.map((z) => ({ id: z.id, name: z.name, sub: z.district }))}
      value={value}
      onChange={onChange}
      error={error}
      placeholder="Choisir un quartier ou un arrondissement"
      searchPlaceholder="Rechercher un quartier…"
      emptyText="Aucune zone ne correspond. Choisissez la plus proche."
    />
  );
}

// Dropdown field: opens a full-screen searchable list. `extra` adds a last row
// (e.g. « Autre lieu ») that is always shown, even while searching.
export function SearchSelect({
  label,
  icon,
  items,
  value,
  onChange,
  error,
  placeholder,
  searchPlaceholder = 'Rechercher…',
  emptyText = 'Aucun résultat.',
  extra,
  disabled,
  disabledText,
}: {
  label: string;
  icon: IconName;
  items: SelectItem[];
  value: string | null;
  onChange: (id: string) => void;
  error?: string;
  placeholder: string;
  searchPlaceholder?: string;
  emptyText?: string;
  extra?: SelectItem & { icon?: IconName };
  disabled?: boolean;
  disabledText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = items.find((i) => i.id === value) ?? (extra && extra.id === value ? extra : undefined);

  const list = useMemo(() => {
    const s = normalize(search.trim());
    return s ? items.filter((i) => normalize(`${i.name} ${i.sub ?? ''}`).includes(s)) : items;
  }, [items, search]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setSearch('');
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        onPress={() => !disabled && setOpen(true)}
        disabled={disabled}
        style={[styles.input, { borderColor: error ? Colors.danger : Colors.border }, disabled && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel={`${label} : ${selected?.name ?? 'choisir'}`}
        accessibilityState={{ disabled }}
      >
        <Ionicons name={icon} size={18} color={disabled ? Colors.textMuted : Colors.primary} />
        <View style={styles.flex1}>
          <Text style={[styles.value, !selected && styles.placeholder]} numberOfLines={1}>
            {disabled ? (disabledText ?? placeholder) : (selected?.name ?? placeholder)}
          </Text>
          {selected?.sub && !disabled ? <Text style={styles.district}>{selected.sub}</Text> : null}
        </View>
        <Ionicons name="chevron-down" size={18} color={Colors.textMuted} />
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={styles.modal} edges={['top', 'bottom']}>
          <View style={styles.modalInner}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{label}</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityLabel="Fermer">
                <Ionicons name="close" size={26} color={Colors.text} />
              </Pressable>
            </View>
            {items.length > 6 && (
              <View style={styles.search}>
                <Ionicons name="search" size={18} color={Colors.textMuted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder={searchPlaceholder}
                  placeholderTextColor={Colors.textMuted}
                  style={styles.searchInput}
                  autoCorrect={false}
                />
              </View>
            )}
          </View>
          <FlatList
            data={list}
            keyExtractor={(i) => i.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.modalInner}
            ListEmptyComponent={extra ? undefined : <Text style={styles.empty}>{emptyText}</Text>}
            ListFooterComponent={
              extra ? (
                <Pressable onPress={() => pick(extra.id)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
                  <Ionicons name={extra.icon ?? 'create-outline'} size={18} color={Colors.primary} />
                  <View style={styles.flex1}>
                    <Text style={[styles.rowName, { color: Colors.primary }]}>{extra.name}</Text>
                    {extra.sub ? <Text style={styles.district}>{extra.sub}</Text> : null}
                  </View>
                  {extra.id === value && <Ionicons name="checkmark" size={20} color={Colors.primary} />}
                </Pressable>
              ) : undefined
            }
            renderItem={({ item }) => {
              const active = item.id === value;
              return (
                <Pressable onPress={() => pick(item.id)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
                  <View style={styles.flex1}>
                    <Text style={[styles.rowName, active && { color: Colors.primary }]}>{item.name}</Text>
                    {item.sub ? <Text style={styles.district}>{item.sub}</Text> : null}
                  </View>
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

// Search without accents: "tie tie" finds "Tié-Tié"
function normalize(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[-']/g, ' ')
    .toLowerCase();
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  field: { gap: Spacing.xs },
  label: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  input: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: 52,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    backgroundColor: Colors.white,
  },
  value: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  placeholder: { fontFamily: Fonts.regular, color: Colors.textMuted },
  disabled: { backgroundColor: '#F3F5F8' },
  district: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textMuted },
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  rowName: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  empty: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.textMuted, textAlign: 'center', paddingVertical: Spacing.xl },
});
