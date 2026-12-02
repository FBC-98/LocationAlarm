import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/ui';
import { stopRinging } from '../lib/engine';
import { formatDistance } from '../lib/geo';
import { useAlarms } from '../lib/hooks';
import { colors, space } from '../theme';

export default function RingingScreen() {
  const insets = useSafeAreaInsets();
  const ringing = useAlarms().filter((a) => a.status === 'ringing');
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const awake = async () => {
    await stopRinging();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const primary = ringing[0];
  return (
    <View style={[styles.screen, { paddingTop: insets.top + space(10), paddingBottom: insets.bottom + space(6) }]}>
      <View style={styles.center}>
        <View style={styles.pulseWrap}>
          <Animated.View
            style={[
              styles.pulse,
              {
                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
                transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2.2] }) }],
              },
            ]}
          />
          <View style={styles.dot} />
        </View>
        <Text style={styles.title}>Wake up!</Text>
        {primary ? (
          <>
            <Text style={styles.place}>{primary.place.name}</Text>
            <Text style={styles.sub}>
              {primary.lastDistanceMeters != null
                ? `is ${formatDistance(primary.lastDistanceMeters)} away`
                : `is less than ${formatDistance(primary.radiusMeters)} away`}
            </Text>
            {ringing.slice(1).map((a) => (
              <Text key={a.id} style={styles.also}>Also: {a.place.name}</Text>
            ))}
          </>
        ) : (
          <Text style={styles.sub}>This is how your alarm sounds.</Text>
        )}
      </View>
      <Button label="I'm awake" onPress={awake} big style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: space(6) },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pulseWrap: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginBottom: space(10) },
  pulse: { position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: colors.accent },
  dot: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accent },
  title: { color: colors.text, fontSize: 52, fontWeight: '900' },
  place: { color: colors.text, fontSize: 28, fontWeight: '700', marginTop: space(4), textAlign: 'center' },
  sub: { color: colors.muted, fontSize: 20, marginTop: space(2), textAlign: 'center' },
  also: { color: colors.muted, fontSize: 16, marginTop: space(3) },
  button: { alignSelf: 'stretch' },
});
