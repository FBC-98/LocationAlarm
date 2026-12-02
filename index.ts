// Background tasks must be defined before the app renders, and also when the OS starts
// the app headlessly to deliver a location/geofence event.
import './src/lib/tasks';
import 'expo-router/entry';
