# WakePoint

A location alarm for iOS and Android: choose a destination and a distance, and the alarm
rings when you get that close. For example, "wake me 2 km before Stockholm City".

- **Search** for an address or station, and star places to save them as **favorites**
- **Several alarms** can be active at the same time
- **Audio:** plays only in your headphones when they're connected, and on the speaker otherwise. Rings even in silent mode.
- **Vibration and volume** increase until you tap **I'm awake**
- **Locked screen:** the alarm still rings. On Android a full-screen alarm screen appears over the lock screen.
- **Battery:** GPS precision is low far from the destination and increases as you get closer
- **GPS gaps:** if a tunnel or a dead zone hides the moment you enter the radius, the alarm still rings

## Running it

Some of the app is native code (`modules/wake-alarm`), so **Expo Go won't work**. You need a development build.

```bash
npm install
npx eas-cli@latest build --profile development --platform android   # or ios
npm start
```

With Android Studio or Xcode installed you can build locally instead: `npm run android` / `npm run ios`.
Use **Test sound** on the main screen to check volume and headphone routing.

Checks that run without a phone:

```bash
npm test          # trigger logic: distance, "passed during a GPS gap", battery profiles
npm run typecheck
```

## How it works

| Piece | File |
|---|---|
| Background location task and geofence backup | `src/lib/tasks.ts` and `src/lib/engine.ts` |
| Decides when to ring (pure, unit-tested) | `src/lib/evaluate.ts` and `src/lib/geo.ts` |
| Alarm audio, vibration and lock-screen alarm on Android | `modules/wake-alarm/android/.../AlarmController.kt` |
| Alarm audio and vibration on iOS | `modules/wake-alarm/ios/AlarmController.swift` |
| Address search (OpenStreetMap / Photon) | `src/lib/geocode.ts` |
| Screens | `src/app/` |

**Audio routing**
- **Android:** with headphones connected, the alarm plays as *media*, so Android sends it only to the headphones. Without headphones it plays as an *alarm* on the speaker, which silent mode and Do Not Disturb don't mute. If headphones are connected or removed while it rings, the sound switches output.
- **iOS:** the app uses the `playback` audio category. It ignores the Silent switch and plays in headphones when they're connected, otherwise on the speaker.

## Before publishing

1. **IDs:** replace `com.example.wakepoint` in `app.json` with your own bundle ID and package name.
2. **Address search:** the public Photon server is fine for testing. Before a large launch, self-host Photon or switch to a paid geocoder. Only `src/lib/geocode.ts` needs to change.
3. **Google Play:**
   - Fill in the background location declaration and upload a short video of the feature. The in-app disclosure screen is already built.
   - Declare the full-screen intent permission under the "alarm" use case.
4. **App Store:** explain in the review notes that background location is used to wake the user at their stop, and that background audio plays the alarm.
   - The `time-sensitive` notification entitlement is enabled automatically by EAS.
5. **Icon and splash:** add your own; the defaults are still there.

## Known limits

- **iOS volume:** iOS doesn't let apps change the system volume. The alarm fades up to the phone's current media volume, so if the volume is all the way down, only vibration and the notification remain. Use **Test sound** before you sleep.
- **iOS force-quit:** if you swipe the app away in the app switcher, iOS stops location updates. The geofence backup may still wake the app, but it's less precise.
- **Android power saving:** some phones, mostly Xiaomi, Huawei and Samsung with aggressive settings, can kill background apps. The location notification normally prevents this.
- **Bluetooth cars and speakers:** these count as "headphones", so the alarm plays through them.
