import { createElement, useEffect, useRef } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Colors, Radius } from '../constants/zoko';
import { MAP_HTML, type MapData } from '../lib/map-html';

// Live map (web): the same Leaflet page in an iframe; updates are sent as messages
export function LiveMap({ data, style }: { data: MapData; style?: StyleProp<ViewStyle> }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const loaded = useRef(false);
  const latest = useRef(data);

  useEffect(() => {
    latest.current = data;
    if (loaded.current) frame.current?.contentWindow?.postMessage({ zoko: data }, '*');
  }, [data]);

  return (
    <View style={[styles.box, style]}>
      {createElement('iframe', {
        ref: frame,
        srcDoc: MAP_HTML,
        title: 'Carte du trajet',
        style: { border: 0, width: '100%', height: '100%' },
        onLoad: () => {
          loaded.current = true;
          frame.current?.contentWindow?.postMessage({ zoko: latest.current }, '*');
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 260, borderRadius: Radius.lg, overflow: 'hidden', backgroundColor: '#E8EEF4', borderWidth: 1, borderColor: Colors.border },
});
