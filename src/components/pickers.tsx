import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { dayName, formatShortDate, monthName, toISODate } from '../constants/dates';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';

// Horizontal list of days: value / onChange use "2026-11-29"
export function DayPicker({ days, value, onChange }: { days: Date[]; value: string; onChange: (iso: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {days.map((d) => {
        const iso = toISODate(d);
        const selected = iso === value;
        return (
          <Pressable
            key={iso}
            onPress={() => onChange(iso)}
            style={[styles.day, selected && styles.selected]}
            accessibilityLabel={formatShortDate(d)}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.small, selected && styles.onPrimary]}>{dayName(d)}</Text>
            <Text style={[styles.big, selected && styles.onPrimary]}>{d.getDate()}</Text>
            <Text style={[styles.small, selected && styles.onPrimary]}>{monthName(d)}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export type SlotState = 'occupied' | 'unavailable';

const SLOT_LABELS: Record<SlotState, string> = { occupied: 'Occupé', unavailable: 'Indispo.' };

// Horizontal list of start times ("08:00", "08:30"...)
export function TimePicker({
  slots,
  value,
  onChange,
  isNight,
  slotState,
}: {
  slots: string[];
  value: string;
  onChange: (t: string) => void;
  isNight?: (t: string) => boolean; // night slots get a small moon
  slotState?: (t: string) => SlotState | undefined; // taken slots are greyed out and cannot be chosen
}) {
  const ref = useRef<ScrollViewInstance>(null);
  const x = useRef<Record<string, number>>({});
  const scrolled = useRef(false);

  // Open on the chosen time (the list starts at 00:00)
  function onLayoutSlot(t: string, left: number) {
    x.current[t] = left;
    if (!scrolled.current && t === value) {
      scrolled.current = true;
      ref.current?.scrollTo({ x: Math.max(0, left - 24), animated: false });
    }
  }

  return (
    <ScrollView ref={ref} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {slots.map((t) => {
        const selected = t === value;
        const night = isNight?.(t);
        const taken = slotState?.(t);
        const label = [t, night && 'de nuit', taken && SLOT_LABELS[taken]].filter(Boolean).join(', ');
        return (
          <Pressable
            key={t}
            onPress={() => onChange(t)}
            disabled={!!taken && !selected}
            onLayout={(e) => onLayoutSlot(t, e.nativeEvent.layout.x)}
            style={[styles.time, styles.timeInner, taken && styles.taken, selected && styles.selected, selected && taken && styles.selectedTaken]}
            accessibilityState={{ selected, disabled: !!taken }}
            accessibilityLabel={label}
          >
            {night ? <Ionicons name="moon" size={11} color={selected ? Colors.white : Colors.textMuted} /> : null}
            <Text style={[styles.timeText, taken && styles.takenText, selected && styles.onPrimary]}>{t}</Text>
            {taken ? <Text style={[styles.takenLabel, selected && styles.onPrimary]}>{SLOT_LABELS[taken]}</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Segmented choice (durations)
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segment}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            style={[styles.segmentItem, selected && styles.selected]}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.segmentText, selected && styles.onPrimary]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.sm, paddingVertical: 2 },
  selected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  onPrimary: { color: Colors.white },

  day: {
    width: 58,
    paddingVertical: Spacing.sm,
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.white,
  },
  small: { fontFamily: Fonts.regular, fontSize: 11, color: Colors.textMuted },
  big: { fontFamily: Fonts.bold, fontSize: 18, color: Colors.text },

  time: {
    paddingHorizontal: Spacing.md,
    height: 40,
    justifyContent: 'center',
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.white,
  },
  timeInner: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  timeText: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.text },
  taken: { backgroundColor: Colors.background, borderColor: Colors.border, borderStyle: 'dashed' },
  takenText: { color: Colors.textMuted, textDecorationLine: 'line-through' },
  takenLabel: { fontFamily: Fonts.medium, fontSize: 11, color: Colors.danger },
  selectedTaken: { backgroundColor: Colors.danger, borderColor: Colors.danger, borderStyle: 'solid' },

  segment: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: Radius.md,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  segmentItem: { flex: 1, height: 42, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 0 },
  segmentText: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.text },
});
