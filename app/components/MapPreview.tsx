import { StyleSheet } from 'react-native';
import MapView, { Polyline, type LatLng } from 'react-native-maps';
import { colors } from '../theme/tokens';
import { APPLE_MAP_PROPS, DARK_MAP_STYLE_PREVIEW } from '../lib/mapStyle';
import { PickupMarker, DestinationMarker } from './MapMarkers';

type Props = {
  region: { latitude: number; longitude: number; latitudeDelta?: number; longitudeDelta?: number };
  path?: LatLng[];
  markers?: LatLng[];
  height?: number;
};

export function MapPreview({ region, path, markers, height = 160 }: Props) {
  return (
    <MapView
      {...APPLE_MAP_PROPS}
      customMapStyle={DARK_MAP_STYLE_PREVIEW}
      style={[styles.map, { height }]}
      initialRegion={{
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
        ...region,
      }}
      pointerEvents="none"
    >
      {path ? <Polyline coordinates={path} strokeColor={colors.accent} strokeWidth={3} /> : null}
      {/* Custom pink/green markers (the last one is the destination pin) — never
          Google's default red teardrop, so previews match the full-screen maps. */}
      {markers?.map((m, i) =>
        i === markers.length - 1 ? (
          <DestinationMarker key={i} coordinate={m} />
        ) : (
          <PickupMarker key={i} coordinate={m} />
        )
      )}
    </MapView>
  );
}

const styles = StyleSheet.create({
  map: {
    width: '100%',
    borderRadius: 16,
  },
});
