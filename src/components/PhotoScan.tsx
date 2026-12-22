import { useRef, useState } from 'react';
import type { AiStatus, ScanItem } from '../api';
import { aiScan } from '../api';
import { CATEGORY_META, PARTS, getPart } from '../parts';

interface Props {
  robotName: string;
  status: AiStatus | null;
  statusChecked: boolean;
  onRefreshStatus: () => void;
  onBuild: (items: { partId: string; count: number }[], replace: boolean) => { added: number; skipped: number };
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

const CATALOG = PARTS.map((p) => ({ id: p.id, name: p.name, kit: p.kit, note: p.note }));

export function PhotoScan({ robotName, status, statusChecked, onRefreshStatus, onBuild }: Props) {
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [results, setResults] = useState<ScanItem[] | null>(null);
  const [addId, setAddId] = useState('');
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const canScan = Boolean(status && status.modes.scan);
  const total = (results ?? []).reduce((sum, r) => sum + r.count, 0);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('That file is not an image. Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    setError(null);
    setNote(null);
    setProvider(null);
    setResults(null);
    try {
      const dataUrl = await readPhoto(file);
      setImage(dataUrl);
    } catch {
      setImage(null);
      setError('This browser could not read that photo. Use a JPEG or PNG photo, or take a new photo with your device camera.');
    }
  }

  async function scan() {
    if (!image || busy) return;
    if (!canScan) {
      setError('Photo scan needs a vision AI key. Add GEMINI_API_KEY or GROQ_API_KEY on the server, then press Refresh.');
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    setProvider(null);
    const res = await aiScan({ image, catalog: CATALOG });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'The photo scan failed. Try again.');
      setResults(null);
      return;
    }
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
      results.map((r) => ({ partId: r.partId, count: r.count })),
      replace,
    );
  }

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
              Looking for VEX parts…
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
            {busy ? 'Scanning…' : 'Scan with AI'}
          </button>
        </div>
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

        {statusChecked && !canScan && (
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
              ? 'Scan a photo to see the parts the AI finds. You can fix counts or add a missed part.'
              : results.length === 0
                ? 'Nothing matched yet. Fix the photo or add parts by hand below.'
                : 'Check each part and count. Then build it on the grid.'}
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
                    <span className="badge" style={{ background: meta.color }}>
                      {part.short}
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

            <div className="scan-add">
              <label className="field-label" htmlFor="scan-add-part">
                Missed a part? Add it here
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

            <div className="scan-build">
              <button type="button" className="btn primary" onClick={() => build(true)}>
                Build on grid ({total} {total === 1 ? 'part' : 'parts'})
              </button>
              <button type="button" className="btn" onClick={() => build(false)}>
                Add to grid
              </button>
              <p className="scan-hint">
                “Build on grid” clears the current grid of <strong>{robotName || 'Untitled Robot'}</strong> and places these parts.
                “Add to grid” keeps the parts you already placed.
              </p>
            </div>
          </>
        )}

        {results !== null && results.length === 0 && (
          <div className="scan-add">
            <label className="field-label" htmlFor="scan-add-part-empty">
              Add a part by hand
            </label>
            <select
              id="scan-add-part-empty"
              className="select-input"
              value={addId}
              onChange={(e) => addMissedPart(e.target.value)}
            >
              <option value="">Choose a part…</option>
              {PARTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kit})
                </option>
              ))}
            </select>
          </div>
        )}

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
