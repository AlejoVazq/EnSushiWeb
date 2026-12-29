import { useEffect, useState } from 'react';

import { createStreets, type StreetNetwork, type Streets } from '../../../src/lib/streets';

const RETRY_MS = 60_000;

// One network for the whole app: asked the first time a screen needs it, and kept while the app is open
let loaded: Streets | null = null;
let loading: Promise<Streets | null> | null = null;

const load = (): Promise<Streets | null> => {
  loading ??= window.ensushi
    .api('GET', '/api/local/calles')
    .then((response) => {
      if (response.status === 200) loaded = createStreets(response.data as StreetNetwork);
      return loaded;
    })
    .catch(() => null)
    .finally(() => {
      loading = null;
    });
  return loading;
};

/** Arrecifes' streets, to trace the trips. null until they arrive: meanwhile distances are estimated */
export function useStreets(): Streets | null {
  const [streets, setStreets] = useState<Streets | null>(loaded);
  useEffect(() => {
    if (streets) return;
    let active = true;
    const ask = () =>
      void (loaded ? Promise.resolve(loaded) : load()).then((result) => {
        if (active && result) setStreets(result);
      });
    ask();
    const timer = window.setInterval(ask, RETRY_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [streets]);
  return streets;
}
