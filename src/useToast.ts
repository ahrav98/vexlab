import { useEffect, useRef, useState } from 'react';

/** Show a short status message at the bottom of the app for about three seconds. */
export function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  function showToast(text: string) {
    setToast(text);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 3200);
  }

  return { toast, showToast };
}
