import { useEffect, useState } from 'react';
import { browserOnline } from './offline';

/** Track whether the browser is online. Updates when the device connects or disconnects. */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => browserOnline());

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    setOnline(browserOnline());
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  return online;
}
