import { useEffect, useRef, type ComponentType, type Ref } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import { Colors, Radius } from '../constants/zoko';
import { MAP_HTML, type MapData } from '../lib/map-html';

// The generic typings of react-native-webview declare no ref; we only use injectJavaScript
type WebViewHandle = { injectJavaScript: (script: string) => void };
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

// Live map (phone): Leaflet page in a WebView; position updates are injected
export function LiveMap({ data, style }: { data: MapData; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<WebViewHandle>(null);
  const loaded = useRef(false);
  const latest = useRef(data);

  useEffect(() => {
    latest.current = data;
    if (loaded.current) ref.current?.injectJavaScript(`window.zokoUpdate(${JSON.stringify(data)}); true;`);
  }, [data]);

  return (
    <View style={[styles.box, style]}>
      <WebView
        ref={ref}
        source={{ html: MAP_HTML }}
        originWhitelist={['*']}
        javaScriptEnabled
        onLoadEnd={() => {
          loaded.current = true;
          ref.current?.injectJavaScript(`window.zokoUpdate(${JSON.stringify(latest.current)}); true;`);
        }}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 260, borderRadius: Radius.lg, overflow: 'hidden', backgroundColor: '#E8EEF4', borderWidth: 1, borderColor: Colors.border },
  web: { flex: 1, backgroundColor: 'transparent' },
});
