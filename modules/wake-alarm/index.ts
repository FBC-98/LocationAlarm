import { NativeModule, requireOptionalNativeModule } from 'expo';

export type StartAlarmOptions = {
  alarmId: string;
  title: string;
  body: string;
  /** Opened when the user taps the alarm notification / full-screen intent (Android). */
  deepLink?: string;
};

type Events = {
  /** The alarm was stopped outside JS, e.g. from the notification's "I'm awake" button. */
  onStop(event: { alarmId: string | null }): void;
};

declare class WakeAlarmNativeModule extends NativeModule<Events> {
  isRinging(): boolean;
  currentAlarmId(): string | null;
  areHeadphonesConnected(): boolean;
  start(options: StartAlarmOptions): Promise<void>;
  stop(): Promise<void>;
  canUseFullScreenIntent(): boolean;
  openFullScreenIntentSettings(): Promise<void>;
  isIgnoringBatteryOptimizations(): boolean;
  openBatteryOptimizationSettings(): Promise<void>;
}

// Optional so the JS bundle still loads in Expo Go (where the alarm cannot ring);
// a development or production build always includes it.
const native = requireOptionalNativeModule<WakeAlarmNativeModule>('WakeAlarm');

export const isAvailable = native != null;

export function isRinging(): boolean {
  return native?.isRinging() ?? false;
}

export function areHeadphonesConnected(): boolean {
  return native?.areHeadphonesConnected() ?? false;
}

export async function start(options: StartAlarmOptions): Promise<void> {
  if (!native) throw new Error('WakeAlarm native module is not available (use a development build).');
  await native.start(options);
}

export async function stop(): Promise<void> {
  await native?.stop();
}

export function canUseFullScreenIntent(): boolean {
  return native?.canUseFullScreenIntent() ?? true;
}

export async function openFullScreenIntentSettings(): Promise<void> {
  await native?.openFullScreenIntentSettings();
}

export function isIgnoringBatteryOptimizations(): boolean {
  return native?.isIgnoringBatteryOptimizations() ?? true;
}

export async function openBatteryOptimizationSettings(): Promise<void> {
  await native?.openBatteryOptimizationSettings();
}

export function addStopListener(listener: Events['onStop']): { remove(): void } {
  if (!native) return { remove() {} };
  return native.addListener('onStop', listener);
}
