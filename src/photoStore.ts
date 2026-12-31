/** Keeps the Photo scan photo for one robot in this tab, so a retry, a view change, or a reload needs no new upload. */

export const SCAN_PHOTO_KEY = 'vexlab.scanPhoto.v1';

/** The small storage API the photo store needs. sessionStorage and test fakes fit it. */
export interface PhotoStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface SavedPhoto {
  robotId: string;
  image: string;
}

function tabStorage(): PhotoStore | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function readSaved(storage: PhotoStore): SavedPhoto | null {
  try {
    const value = storage.getItem(SCAN_PHOTO_KEY);
    if (!value) return null;
    const saved = JSON.parse(value) as Partial<SavedPhoto> | null;
    if (!saved || typeof saved.robotId !== 'string' || typeof saved.image !== 'string') return null;
    if (!saved.image.startsWith('data:image/')) return null;
    return { robotId: saved.robotId, image: saved.image };
  } catch {
    return null;
  }
}

/** The saved photo for this robot, or null when this robot has none or the saved value is not an image. */
export function loadScanPhoto(robotId: string, storage: PhotoStore | null = tabStorage()): string | null {
  if (!storage || !robotId) return null;
  const saved = readSaved(storage);
  return saved && saved.robotId === robotId ? saved.image : null;
}

/** Save the photo for this robot in this tab. A saved photo for another robot is replaced. */
export function saveScanPhoto(robotId: string, dataUrl: string, storage: PhotoStore | null = tabStorage()): boolean {
  if (!storage || !robotId || !dataUrl.startsWith('data:image/')) return false;
  try {
    storage.setItem(SCAN_PHOTO_KEY, JSON.stringify({ robotId, image: dataUrl }));
    return true;
  } catch {
    return false;
  }
}

/** Remove this robot's saved photo. Errors from blocked storage are ignored. */
export function clearScanPhoto(robotId: string, storage: PhotoStore | null = tabStorage()): void {
  if (!storage || !robotId) return;
  try {
    const saved = readSaved(storage);
    if (!saved || saved.robotId === robotId) storage.removeItem(SCAN_PHOTO_KEY);
  } catch {
    // Blocked storage has nothing to clear.
  }
}
