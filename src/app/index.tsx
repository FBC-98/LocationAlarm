import { router, Stack } from 'expo-router';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WakeAlarm from '../../modules/wake-alarm';
import { Button, Card } from '../components/ui';
import { syncTracking, testAlarm } from '../lib/engine';
import { formatDistance } from '../lib/geo';
import { useAlarms } from '../lib/hooks';
import { ensureAlarmPermissions } from '../lib/permissions';
import { removeAlarm, updateAlarm, type Alarm } from '../lib/store';
import { colors, space } from '../theme';

function statusLine(alarm: Alarm): { text: string; color: string } {
  switch (alarm.status) {
    case 'active':
      return {
        text:
          alarm.lastDistanceMeters != null
            ? `Watching · ${formatDistance(alarm.lastDistanceMeters)} to go`
            : 'Watching · waiting for location',
        color: colors.success,
      };
    case 'ringing':
      return { text: 'Ringing now', color: colors.danger };
    case 'done': {
      const at = alarm.triggeredAt
        ? new Date(alarm.triggeredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';
      return { text: `Rang ${at}`.trim(), color: colors.muted };
    }
    default:
      return { text: 'Off', color: colors.muted };
  }
}

function AlarmRow({ alarm }: { alarm: Alarm }) {
  const status = statusLine(alarm);
  const on = alarm.status === 'active' || alarm.status === 'ringing';

  const toggle = async (value: boolean) => {
    if (value && !(await ensureAlarmPermissions())) return;
    await updateAlarm(alarm.id, { status: value ? 'active' : 'off', triggeredAt: undefined });
    await syncTracking();
  };

  const remove = () =>
    Alert.alert('Delete alarm?', alarm.place.name, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await removeAlarm(alarm.id);
          await syncTracking();
        },
      },
    ]);

  return (
    <Pressable onLongPress={remove} accessibilityHint="Long press to delete">
      <Card style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {alarm.place.name}
          </Text>
          <Text style={styles.rowSub}>Rings {formatDistance(alarm.radiusMeters)} before</Text>
          <Text style={[styles.rowStatus, { color: status.color }]}>{status.text}</Text>
        </View>
        <Switch
          value={on}
          onValueChange={toggle}
          disabled={alarm.status === 'ringing'}
          trackColor={{ true: colors.accent, false: colors.cardRaised }}
          thumbColor={Platform.OS === 'android' ? colors.text : undefined}
          accessibilityLabel={`Alarm for ${alarm.place.name}`}
        />
      </Card>
    </Pressable>
  );
}

export default function AlarmsScreen() {
  const alarms = useAlarms();
  const insets = useSafeAreaInsets();
  const anyActive = alarms.some((a) => a.status === 'active');

  const runTest = async () => {
    if (!WakeAlarm.isAvailable) {
      Alert.alert('Needs a development build', 'The alarm sound uses native code that Expo Go does not include.');
      return;
    }
    await testAlarm();
    router.push('/ringing');
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={runTest} hitSlop={10} accessibilityRole="button">
              <Text style={styles.headerLink}>Test sound</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={alarms}
        keyExtractor={(a) => a.id}
        renderItem={({ item }) => <AlarmRow alarm={item} />}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={() => <View style={{ height: space(3) }} />}
        ListHeaderComponent={
          anyActive ? (
            <Text style={styles.hint}>
              {Platform.OS === 'ios'
                ? "Keep WakePoint in the background — don't swipe it away in the app switcher."
                : 'WakePoint keeps a notification while it watches your trip. Leave it running.'}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Wake up at the right place</Text>
            <Text style={styles.emptyBody}>
              Pick where you're going and how far before it you want to wake up. WakePoint rings in your
              headphones if they're connected, and on the speaker if not — even in silent mode.
            </Text>
          </View>
        }
      />
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, space(4)) }]}>
        <Button label="New alarm" onPress={() => router.push('/new')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  list: { padding: space(4), flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  rowTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  rowSub: { color: colors.muted, fontSize: 14, marginTop: 2 },
  rowStatus: { fontSize: 14, fontWeight: '600', marginTop: space(2) },
  hint: { color: colors.muted, fontSize: 13, marginBottom: space(3) },
  headerLink: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  empty: { flex: 1, justifyContent: 'center', paddingHorizontal: space(4), paddingVertical: space(16) },
  emptyTitle: { color: colors.text, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: space(3) },
  footer: { paddingHorizontal: space(4), paddingTop: space(3), backgroundColor: colors.bg },
});
