import { useEffect, useState } from 'react';
import { getAlarms, getFavorites, subscribe, type Alarm, type Place } from './store';

function useStored<T>(load: () => Promise<T>, initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    let alive = true;
    const refresh = () => load().then((v) => alive && setValue(v));
    refresh();
    const unsubscribe = subscribe(refresh);
    // Background updates may happen while JS is suspended; poll gently as a safety net.
    const timer = setInterval(refresh, 10_000);
    return () => {
      alive = false;
      unsubscribe();
      clearInterval(timer);
    };
  }, [load]);
  return value;
}

const EMPTY_ALARMS: Alarm[] = [];
const EMPTY_PLACES: Place[] = [];

export const useAlarms = () => useStored(getAlarms, EMPTY_ALARMS);
export const useFavorites = () => useStored(getFavorites, EMPTY_PLACES);
