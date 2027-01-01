import { lazy, Suspense } from 'react';
import type { Robot } from '../types';

interface Props {
  robot: Robot;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMove: (instanceId: string, x: number, y: number) => void;
}

// three.js is large. Load it only when the user opens the 3D view.
const Scene3D = lazy(() => import('./Scene3D').then((m) => ({ default: m.Scene3D })));

/** The 3D builder view, loaded on demand so startup stays light. */
export function LazyScene3D(props: Props) {
  return (
    <Suspense
      fallback={
        <div
          className="scene-loading"
          role="status"
          aria-live="polite"
          style={{
            display: 'grid',
            placeItems: 'center',
            minHeight: '360px',
            padding: '24px',
            color: '#5b6470',
            fontWeight: 600,
            textAlign: 'center',
          }}
        >
          <span>
            <span className="spinner" aria-hidden="true" /> Loading 3D view…
          </span>
        </div>
      }
    >
      <Scene3D {...props} />
    </Suspense>
  );
}
