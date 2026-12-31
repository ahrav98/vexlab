import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AiStatus, ScanItem } from '../api';
import { aiScan } from '../api';
import { OFFLINE_NOTE } from '../offline';
import { CATEGORY_META, PARTS, getPart } from '../parts';
import {
  READ_PHOTO_TEXT,
  SCAN_PHOTO_KEPT_NOTE,
  SCAN_PROGRESS_TICK_MS,
  SCAN_RETRY_TEXT,
  SCAN_TRIES,
  runScanWithRetry,
  scanErrorMessage,
  scanProgressText,
  shouldRetryScan,
} from '../photoScan';
import { clearScanPhoto, loadScanPhoto, saveScanPhoto } from '../photoStore';
import { PartArt } from './PartArt';

interface Props {
  /** The robot that owns the kept photo. */
  robotId: string;
  robotName: string;
  status: AiStatus | null;
  statusChecked: boolean;
  /** True when the device has no internet connection. */
  offline: boolean;
  onRefreshStatus: () => void;
  onBuild: (items: { partId: string; count: number; region?: [number, number, number, number] }[], replace: boolean) => void;
}

/** Read a photo file, shrink it to a sensible size, and return a JPEG data URL. */
function readPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1280;
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch {
          reject(new Error('read'));
        }
      };
      img.onerror = () => reject(new Error('decode'));
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

type Region = [number, number, number, number];

function validRegion(region: ScanItem['region']): region is Region {
  if (!Array.isArray(region) || region.length < 4) return false;
  const [x, y, w, h] = region;
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  return w > 0 && h > 0 && x < 1000 && y < 1000 && x + w > 0 && y + h > 0;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode'));
    img.src = src;
  });
}

/** Cut a small thumbnail from the photo for a rough box on a 0 to 1000 scale. */
function cropRegion(img: HTMLImageElement, region: Region): string | null {
  try {
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) return null;
    let x = (region[0] / 1000) * nw;
    let y = (region[1] / 1000) * nh;
    let w = (region[2] / 1000) * nw;
    let h = (region[3] / 1000) * nh;
    // Add a little padding around the box, then keep it inside the photo.
    const padX = w * 0.08;
    const padY = h * 0.08;
    x -= padX;
    y -= padY;
    w += padX * 2;
    h += padY * 2;
    x = Math.max(0, Math.min(nw - 1, x));
    y = Math.max(0, Math.min(nh - 1, y));
    w = Math.max(1, Math.min(nw - x, w));
    h = Math.max(1, Math.min(nh - y, h));
    const scale = Math.min(120 / w, 90 / h, 1);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, w, h, 0, 0, cw, ch);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}

const CATALOG = PARTS.map((p) => ({ id: p.id, name: p.name, kit: p.kit, note: p.note }));

type BusyPhase = 'idle' | 'reading' | 'scanning';

export function PhotoScan({ robotId, robotName, status, statusChecked, offline, onRefreshStatus, onBuild }: Props) {
  // Keep the last photo for this robot in this tab so a retry, a view change, or a reload needs no new upload.
  const [image, setImage] = useState<string | null>(() => loadScanPhoto(robotId));
  const [phase, setPhase] = useState<BusyPhase>('idle');
  const [progress, setProgress] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [results, setResults] = useState<ScanItem[] | null>(null);
  const [crops, setCrops] = useState<Record<string, string>>({});
  const [addId, setAddId] = useState('');
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const attemptStartRef = useRef(0);
  const retryingRef = useRef(false);
  const offlineRef = useRef(offline);

  const busy = phase !== 'idle';
  const canScan = Boolean(status && status.modes.scan) && !offline;
  const total = (results ?? []).reduce((sum, r) => sum + r.count, 0);

  useEffect(() => {
    offlineRef.current = offline;
  }, [offline]);

  // Leaving the Photo scan view stops the open request. The photo stays saved for the next visit.
  useEffect(
    () => () => {
      scanAbortRef.current?.abort();
    },
    [],
  );

  // Move the progress line along while a try runs. The retry pause keeps its own text.
  useEffect(() => {
    if (phase !== 'scanning') return;
    const tick = () => {
      if (retryingRef.current) return;
      const text = scanProgressText(Date.now() - attemptStartRef.current);
      setProgress((prev) => (prev === text ? prev : text));
    };
    tick();
    const id = window.setInterval(tick, SCAN_PROGRESS_TICK_MS);
    return () => window.clearInterval(id);
  }, [phase]);

  // Only recompute crops when the parts or their photo boxes change, not when a count changes.
  const regionKey = (results ?? [])
    .map((r) => `${r.partId}:${validRegion(r.region) ? r.region.join(',') : ''}`)
    .join('|');

  useEffect(() => {
    if (!image || !results || results.length === 0) {
      setCrops({});
      return;
    }
    const wanted = results.filter((r): r is ScanItem & { region: Region } => validRegion(r.region));
    if (wanted.length === 0) {
      setCrops({});
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const img = await loadImage(image);
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const r of wanted) {
          const crop = cropRegion(img, r.region);
          if (crop) next[r.partId] = crop;
        }
        if (!cancelled) setCrops(next);
      } catch {
        if (!cancelled) setCrops({});
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionKey, image]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;
    if (!file.type.startsWith('image/')) {
      setError('That file is not an image. Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    setError(null);
    setPhase('reading');
    setProgress(READ_PHOTO_TEXT);
    try {
      const dataUrl = await readPhoto(file);
      setImage(dataUrl);
      saveScanPhoto(robotId, dataUrl);
      setResults(null);
      setNote(null);
      setProvider(null);
      setFailed(false);
    } catch {
      // Keep the photo that was already here, so a bad new pick does not lose it.
      setError('This browser could not read that photo. Use a JPEG or PNG photo, or take a new photo with your device camera.');
    } finally {
      setPhase('idle');
      setProgress('');
    }
  }

  function removePhoto() {
    if (busy) return;
    setImage(null);
    setResults(null);
    setNote(null);
    setProvider(null);
    setError(null);
    setFailed(false);
    clearScanPhoto(robotId);
  }

  async function scan() {
    if (!image || busy) return;
    if (!canScan) {
      setError(
        offline
          ? `${OFFLINE_NOTE}. Photo scan needs a connection. Reconnect, then press Scan with AI again.`
          : status
            ? 'Photo scan needs a vision AI key. Add GEMINI_API_KEY or GROQ_API_KEY on the server, then press Refresh.'
            : 'The AI server is not reachable. Check that the dev server is running, then press Refresh status.',
      );
      return;
    }
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setPhase('scanning');
    setAttempt(0);
    setError(null);
    setNote(null);
    setProvider(null);
    const outcome = await runScanWithRetry({
      scan: (signal) => aiScan({ image, catalog: CATALOG }, signal),
      signal: controller.signal,
      canRetry: (reply) => !offlineRef.current && shouldRetryScan(reply),
      onAttempt: (n) => {
        retryingRef.current = false;
        attemptStartRef.current = Date.now();
        setAttempt(n);
        setProgress(scanProgressText(0));
      },
      onRetry: () => {
        retryingRef.current = true;
        setProgress(SCAN_RETRY_TEXT);
      },
    });
    if (scanAbortRef.current === controller) scanAbortRef.current = null;
    if (controller.signal.aborted) return; // The user left the view. The photo stays saved.
    retryingRef.current = false;
    setPhase('idle');
    setProgress('');
    setAttempt(0);
    const res = outcome.result;
    if (!res.ok) {
      setFailed(true);
      setError(
        offlineRef.current
          ? `${OFFLINE_NOTE}. Photo scan needs a connection. Reconnect, then try again.`
          : scanErrorMessage(res),
      );
      return;
    }
    setFailed(false);
    setResults(res.parts ?? []);
    setProvider(res.provider || null);
    setNote(res.note || (res.parts && res.parts.length === 0 ? 'No VEX parts were recognized in this photo. Try a closer, brighter photo.' : null));
  }

  function changeCount(partId: string, delta: number) {
    setResults((prev) =>
      (prev ?? [])
        .map((r) => (r.partId === partId ? { ...r, count: Math.max(0, Math.min(20, r.count + delta)) } : r))
        .filter((r) => r.count > 0),
    );
  }

  function removeResult(partId: string) {
    setResults((prev) => (prev ?? []).filter((r) => r.partId !== partId));
  }

  function addMissedPart(id: string) {
    if (!id) return;
    setResults((prev) => {
      const list = prev ?? [];
      if (list.some((r) => r.partId === id)) {
        return list.map((r) => (r.partId === id ? { ...r, count: Math.min(20, r.count + 1) } : r));
      }
      return [...list, { partId: id, count: 1, confidence: 'added by you' }];
    });
    setAddId('');
  }

  function build(replace: boolean) {
    if (!results || results.length === 0) return;
    onBuild(
      results.map((r) => ({
        partId: r.partId,
        count: r.count,
        ...(validRegion(r.region) ? { region: r.region } : {}),
      })),
      replace,
    );
  }

  const addPartPicker = (label: string) => (
    <div className="scan-add">
      <label className="field-label" htmlFor="scan-add-part">
        {label}
      </label>
      <select id="scan-add-part" className="select-input" value={addId} onChange={(e) => addMissedPart(e.target.value)}>
        <option value="">Choose a part…</option>
        {PARTS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.kit})
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <main className="photo-view">
      <section className="panel photo-left" aria-label="Photo scan">
        <div className="panel-head">
          <h2>Photo scan</h2>
          <p>
            Take a photo of your robot or your parts. The vision AI matches what it sees to the VEX Lab library. You check the
            list before anything goes on the grid.
          </p>
        </div>

        <div className="photo-stage">
          {image ? (
            <img className="photo-preview" src={image} alt="Photo of the robot to scan" />
          ) : (
            <div className="photo-empty">
              <div className="photo-empty-art" aria-hidden="true">
                <span className="cam-lens" />
              </div>
              <strong>No photo yet</strong>
              <span>On a phone, “Take photo” opens your camera. On a computer, it opens a file picker.</span>
            </div>
          )}
          {busy && (
            <div className="photo-busy" role="status">
              <span className="spinner" aria-hidden="true" />
              <span className="photo-busy-text">
                <strong>{progress || (phase === 'reading' ? READ_PHOTO_TEXT : scanProgressText(0))}</strong>
                {phase === 'scanning' && attempt > 1 && (
                  <span className="photo-busy-sub">
                    Try {attempt} of {SCAN_TRIES}
                  </span>
                )}
              </span>
            </div>
          )}
        </div>

        <div className="photo-actions">
          <button type="button" className="btn primary" onClick={() => cameraRef.current?.click()} disabled={busy}>
            Take photo
          </button>
          <button type="button" className="btn" onClick={() => uploadRef.current?.click()} disabled={busy}>
            Upload image
          </button>
          <button type="button" className="btn accent" onClick={() => void scan()} disabled={!image || busy || !canScan}>
            {busy ? (phase === 'reading' ? 'Reading photo…' : 'Scanning…') : failed && image ? 'Try again' : 'Scan with AI'}
          </button>
        </div>
        {image && !busy && (
          <button type="button" className="link-btn photo-remove" onClick={removePhoto}>
            Remove photo
          </button>
        )}
        <input
          ref={cameraRef}
          className="visually-hidden"
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Take a photo with the camera"
          onChange={(e) => void onPick(e)}
        />
        <input
          ref={uploadRef}
          className="visually-hidden"
          type="file"
          accept="image/*"
          aria-label="Upload a photo"
          onChange={(e) => void onPick(e)}
        />

        {offline && (
          <div className="notice warn">
            <strong>{OFFLINE_NOTE}.</strong> Photo scan needs a connection. Reconnect to scan a photo.
          </div>
        )}
        {!offline && statusChecked && !status && (
          <div className="notice warn">
            <strong>AI server offline.</strong> The app could not reach its AI server. Check that the dev server is running,
            then press Refresh status.
            <button type="button" className="link-btn" onClick={onRefreshStatus}>
              Refresh status
            </button>
          </div>
        )}
        {!offline && statusChecked && status && !canScan && (
          <div className="notice warn">
            <strong>Photo scan needs a vision AI key.</strong> Add <code className="inline-code">GEMINI_API_KEY</code> or{' '}
            <code className="inline-code">GROQ_API_KEY</code> on the server, then restart the dev server.
            <button type="button" className="link-btn" onClick={onRefreshStatus}>
              Refresh status
            </button>
          </div>
        )}
        {error && (
          <div className="notice error" role="alert">
            {error}
            {failed && image && canScan ? ` ${SCAN_PHOTO_KEPT_NOTE}` : ''}
          </div>
        )}
        {!image && (
          <ul className="photo-tips">
            <li>Use good light and keep the robot still.</li>
            <li>Show the whole robot from above or from the front.</li>
            <li>Keep the background clear so parts are easy to see.</li>
            <li>Photos stay in this browser; only a scan sends the photo to the AI server.</li>
          </ul>
        )}
      </section>

      <aside className="panel photo-right" aria-label="Recognized parts">
        <div className="panel-head">
          <h2>Recognized parts</h2>
          <p>
            {results === null
              ? image
                ? 'Your photo is still here. Scan it to see the parts the AI finds. You can fix counts or add a missed part.'
                : 'Scan a photo to see the parts the AI finds. You can fix counts or add a missed part.'
              : results.length === 0
                ? 'Nothing matched yet. Fix the photo or add parts by hand below.'
                : 'Check each part and count. Then build it on the grid near the photo positions.'}
          </p>
        </div>

        {results !== null && results.length > 0 && (
          <>
            <ul className="scan-list">
              {results.map((r) => {
                const part = getPart(r.partId);
                if (!part) return null;
                const meta = CATEGORY_META[part.category];
                return (
                  <li key={r.partId} className="scan-row">
                    {crops[r.partId] && (
                      <img className="scan-crop" src={crops[r.partId]} alt={`Photo crop of ${part.name}`} />
                    )}
                    <span className="part-pic" style={{ '--part-accent': meta.color } as CSSProperties}>
                      <PartArt partId={part.id} />
                    </span>
                    <div className="scan-info">
                      <span className="scan-name">{part.name}</span>
                      <span className="scan-meta">
                        {part.kit}
                        {r.confidence && r.confidence !== 'added by you' ? ` · ${r.confidence} confidence` : ' · added by you'}
                      </span>
                    </div>
                    <div className="stepper" role="group" aria-label={`Count of ${part.name}`}>
                      <button type="button" onClick={() => changeCount(r.partId, -1)} aria-label={`One less ${part.name}`}>
                        −
                      </button>
                      <span>{r.count}</span>
                      <button type="button" onClick={() => changeCount(r.partId, 1)} aria-label={`One more ${part.name}`}>
                        +
                      </button>
                    </div>
                    <button type="button" className="icon-btn" onClick={() => removeResult(r.partId)} aria-label={`Remove ${part.name}`}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>

            {addPartPicker('Missed a part? Add it here')}

            <div className="scan-build">
              <button type="button" className="btn primary" onClick={() => build(true)}>
                Build on grid ({total} {total === 1 ? 'part' : 'parts'})
              </button>
              <button type="button" className="btn" onClick={() => build(false)}>
                Add to grid
              </button>
              <p className="scan-hint">
                “Build on grid” clears the current grid of <strong>{robotName || 'Untitled Robot'}</strong> and places these parts.
                “Add to grid” keeps the parts you already placed. Parts go near their boxes in the photo, so the layout is
                approximate. Drag parts on the grid to adjust them.
              </p>
            </div>
          </>
        )}

        {results !== null && results.length === 0 && addPartPicker('Add a part by hand')}

        {note && <div className="notice">{note}</div>}
        {provider && <p className="scan-provider">Scanned by: {provider}</p>}

        {results === null && (
          <div className="scan-placeholder">
            <div className="scan-placeholder-row" />
            <div className="scan-placeholder-row short" />
            <div className="scan-placeholder-row" />
            <div className="scan-placeholder-row short" />
          </div>
        )}
      </aside>
    </main>
  );
}
