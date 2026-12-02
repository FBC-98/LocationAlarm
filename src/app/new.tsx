import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Chip, Star } from '../components/ui';
import { syncTracking } from '../lib/engine';
import { distanceMeters, formatDistance, type LatLng } from '../lib/geo';
import { searchPlaces } from '../lib/geocode';
import { useFavorites } from '../lib/hooks';
import { ensureAlarmPermissions } from '../lib/permissions';
import { addAlarm, toggleFavorite, type Place } from '../lib/store';
import { colors, radius, space } from '../theme';

const PRESETS_M = [500, 1000, 2000, 3000, 5000, 10000];
const MIN_M = 200;
const MAX_M = 50_000;

function step(current: number, dir: 1 | -1) {
  // 100 m steps up to 1 km, 500 m steps up to 10 km, then 1 km steps.
  const at = dir > 0 ? current : current - 1;
  const size = at < 1000 ? 100 : at < 10_000 ? 500 : 1000;
  return Math.min(MAX_M, Math.max(MIN_M, current + dir * size));
}

function PlaceRow({ place, favorite, onPick, onStar, here }: {
  place: Place;
  favorite: boolean;
  onPick: () => void;
  onStar: () => void;
  here: LatLng | null;
}) {
  return (
    <Pressable onPress={onPick} style={({ pressed }) => [styles.placeRow, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.placeName} numberOfLines={1}>{place.name}</Text>
        {!!place.subtitle && <Text style={styles.placeSub} numberOfLines={1}>{place.subtitle}</Text>}
      </View>
      {here && <Text style={styles.placeDist}>{formatDistance(distanceMeters(here, place))}</Text>}
      <Star filled={favorite} onPress={onStar} />
    </Pressable>
  );
}

export default function NewAlarmScreen() {
  const insets = useSafeAreaInsets();
  const favorites = useFavorites();
  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);

  const [here, setHere] = useState<LatLng | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Place | null>(null);
  const [radiusM, setRadiusM] = useState(2000);
  const [saving, setSaving] = useState(false);

  // Bias search results and show distances using the current position, if already allowed.
  useEffect(() => {
    (async () => {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
      if (last) setHere(last.coords);
      const fresh = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (fresh) setHere(fresh.coords);
    })();
  }, []);

  // Debounced search-as-you-type.
  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setError(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        setResults(await searchPlaces(query, here, controller.signal));
        setError(null);
      } catch {
        if (!controller.signal.aborted) setError("Couldn't search right now. Check your connection.");
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, here]);

  const start = async () => {
    if (!picked) return;
    setSaving(true);
    try {
      if (!(await ensureAlarmPermissions())) return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
      const distanceNow = pos ? distanceMeters(pos.coords, picked) : undefined;
      if (distanceNow != null && distanceNow <= radiusM) {
        Alert.alert(
          "You're already there",
          `You're ${formatDistance(distanceNow)} from ${picked.name}, which is inside the ${formatDistance(radiusM)} alarm distance. Pick a smaller distance or another place.`,
        );
        return;
      }
      await addAlarm(picked, radiusM, distanceNow);
      await syncTracking();
      router.back();
    } catch (e) {
      Alert.alert('Could not start the alarm', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- step 2: distance
  if (picked) {
    const distNow = here ? distanceMeters(here, picked) : null;
    return (
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(6) }]}>
        <Card>
          <View style={styles.pickedHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.pickedName}>{picked.name}</Text>
              {!!picked.subtitle && <Text style={styles.placeSub}>{picked.subtitle}</Text>}
            </View>
            <Star filled={favoriteIds.has(picked.id)} onPress={() => toggleFavorite(picked)} />
          </View>
          {distNow != null && <Text style={styles.awayText}>You're {formatDistance(distNow)} away</Text>}
          <Pressable onPress={() => setPicked(null)} hitSlop={8}>
            <Text style={styles.link}>Change destination</Text>
          </Pressable>
        </Card>

        <Text style={styles.sectionTitle}>Wake me up when I'm</Text>
        <Card style={{ alignItems: 'center' }}>
          <View style={styles.stepper}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Decrease distance"
              style={styles.stepButton}
              onPress={() => setRadiusM((r) => step(r, -1))}
            >
              <Text style={styles.stepLabel}>−</Text>
            </Pressable>
            <Text style={styles.distance} accessibilityLiveRegion="polite">{formatDistance(radiusM)}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Increase distance"
              style={styles.stepButton}
              onPress={() => setRadiusM((r) => step(r, 1))}
            >
              <Text style={styles.stepLabel}>+</Text>
            </Pressable>
          </View>
          <Text style={styles.placeSub}>away from {picked.name}</Text>
          <View style={styles.chips}>
            {PRESETS_M.map((m) => (
              <Chip key={m} label={formatDistance(m)} selected={radiusM === m} onPress={() => setRadiusM(m)} />
            ))}
          </View>
        </Card>

        <Text style={styles.note}>
          Rings in your headphones when they're connected, otherwise on the speaker — also in silent mode.
          Vibration gets stronger until you stop it.
        </Text>

        <Button label={saving ? 'Starting…' : 'Start alarm'} onPress={start} disabled={saving} />
      </ScrollView>
    );
  }

  // ---------------------------------------------------------------- step 1: destination
  const showingFavorites = query.trim().length < 2;
  const list = showingFavorites ? favorites : results;
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.searchWrap}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search address or station"
          placeholderTextColor={colors.muted}
          style={styles.search}
          autoFocus={favorites.length === 0}
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {searching && <ActivityIndicator color={colors.accent} style={styles.spinner} />}
      </View>
      <FlatList
        data={list}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + space(4) }}
        ListHeaderComponent={
          showingFavorites && favorites.length > 0 ? <Text style={styles.listTitle}>Favorites</Text> : undefined
        }
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            {error ??
              (showingFavorites
                ? 'Search for where you are going. Tap ☆ to save places you travel to often.'
                : searching
                  ? ''
                  : 'No places found.')}
          </Text>
        }
        renderItem={({ item }) => (
          <PlaceRow
            place={item}
            here={here}
            favorite={favoriteIds.has(item.id)}
            onPick={() => setPicked(item)}
            onStar={() => toggleFavorite(item)}
          />
        )}
      />
      <Text style={styles.attribution}>Search data © OpenStreetMap contributors</Text>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space(4), gap: space(4) },
  searchWrap: { padding: space(4), paddingBottom: space(2) },
  search: {
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 17,
    borderRadius: radius.md,
    paddingHorizontal: space(4),
    paddingVertical: space(3),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  spinner: { position: 'absolute', right: space(8), top: space(7) },
  listTitle: { color: colors.muted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginHorizontal: space(4), marginTop: space(2) },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    paddingHorizontal: space(4),
    paddingVertical: space(3),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  placeName: { color: colors.text, fontSize: 17, fontWeight: '600' },
  placeSub: { color: colors.muted, fontSize: 14, marginTop: 2 },
  placeDist: { color: colors.muted, fontSize: 14 },
  emptyText: { color: colors.muted, fontSize: 15, textAlign: 'center', margin: space(8), lineHeight: 21 },
  attribution: { color: colors.muted, fontSize: 11, textAlign: 'center', paddingBottom: space(2) },
  pickedHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space(3) },
  pickedName: { color: colors.text, fontSize: 22, fontWeight: '800' },
  awayText: { color: colors.text, fontSize: 15, marginTop: space(3) },
  link: { color: colors.accent, fontSize: 15, fontWeight: '600', marginTop: space(3) },
  sectionTitle: { color: colors.muted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginTop: space(2) },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space(5) },
  stepButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: { color: colors.text, fontSize: 30, fontWeight: '500', marginTop: -2 },
  distance: { color: colors.text, fontSize: 44, fontWeight: '800', minWidth: 150, textAlign: 'center', fontVariant: ['tabular-nums'] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space(2), marginTop: space(4) },
  note: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
