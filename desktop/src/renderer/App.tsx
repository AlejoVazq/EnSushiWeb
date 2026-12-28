import { useEffect, useState } from 'react';

import type { StaffSession } from '../../../src/types/pedidos';
import type { Settings } from '../shared/bridge';

import { DeliveryApp } from './DeliveryApp';

import { Login } from './Login';
import { Orders } from './Orders';
import { SettingsPanel } from './SettingsPanel';

type Screen = 'loading' | 'login' | 'orders' | 'settings';

export function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [settings, setSettings] = useState<Settings | null>(null);
  // A new version already downloaded, waiting to be installed
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);

  // Who logged in: a driver gets only their deliveries
  const [session, setSession] = useState<StaffSession | null>(null);

  useEffect(() => window.ensushi.onUpdateReady(setUpdateVersion), []);

  useEffect(() => {
    if (screen !== 'orders') {
      setSession(null);
      return;
    }
    void window.ensushi.api('GET', '/api/local/sesion').then((response) => {
      if (response.status === 401) setScreen('login');
      else if (response.status === 200) setSession(response.data as StaffSession);
      // Another error (no connection): the normal screen, which keeps retrying and says what's wrong
      else setSession({ username: '', role: 'cocina' });
    });
  }, [screen]);

  useEffect(() => {
    void (async () => {
      const loaded = await window.ensushi.getSettings();
      setSettings(loaded);
      if (!loaded.serverUrl) setScreen('settings');
      else setScreen((await window.ensushi.hasToken()) ? 'orders' : 'login');
    })();
  }, []);

  const toLoginOrOrders = async () => setScreen((await window.ensushi.hasToken()) ? 'orders' : 'login');

  if (screen === 'loading' || !settings) {
    return (
      <div className="center-screen">
        <p className="muted">Cargando…</p>
      </div>
    );
  }

  // Before logging in (first run, or from the login screen); once inside, Ajustes lives in the rail
  if (screen === 'settings') {
    return (
      <div className="center-screen">
        <div style={{ maxWidth: 640 }}>
          <SettingsPanel
            settings={settings}
            onSaved={(saved) => {
              setSettings(saved);
              void toLoginOrOrders();
            }}
            onCancel={settings.serverUrl ? () => void toLoginOrOrders() : undefined}
          />
        </div>
      </div>
    );
  }

  if (screen === 'login') return <Login onLoggedIn={() => setScreen('orders')} onSettings={() => setScreen('settings')} />;

  if (!session) {
    return (
      <div className="center-screen">
        <p className="muted">Cargando…</p>
      </div>
    );
  }

  if (session.role === 'delivery') return <DeliveryApp username={session.username} server={settings.serverUrl} onLoggedOut={() => setScreen('login')} />;

  return <Orders settings={settings} updateVersion={updateVersion} onLoggedOut={() => setScreen('login')} onSettingsSaved={setSettings} />;
}
