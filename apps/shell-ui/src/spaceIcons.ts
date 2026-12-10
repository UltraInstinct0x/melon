/**
 * Uploaded Space icons, as macOS's SpaceIcons (SpaceEditor.swift:9-30): a 128x128 PNG kept under the id in `img:<id>`.
 * Here the PNG lives in the shell's local storage; a small copy travels in the Space's synced record.
 */
import { useEffect, useState } from "react";

const PREFIX = "melon.spaceIcon.";
const SIDE = 128;
const listeners = new Set<() => void>();

export const isImageIcon = (icon?: string | null): icon is string => !!icon && icon.startsWith("img:");

/** The data URL of an uploaded icon, or undefined when this computer doesn't have its file. */
export function imageIconURL(icon?: string | null): string | undefined {
  if (!isImageIcon(icon)) return undefined;
  try {
    return localStorage.getItem(PREFIX + icon.slice(4)) ?? undefined;
  } catch {
    return undefined;
  }
}

const SYNC_PREFIX = "melon.spaceIconSync.";
/** The side of the copy that travels in the Space's record (macOS SpaceIcons.syncData: a 96px PNG, base64). */
const SYNC_SIDE = 96;
const making = new Set<string>();

function smaller(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SYNC_SIDE;
      canvas.getContext("2d")!.drawImage(img, 0, 0, SYNC_SIDE, SYNC_SIDE);
      resolve(canvas.toDataURL("image/png").split(",")[1] ?? "");
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** An uploaded icon as it travels with its Space's record; undefined until the small copy is made (listeners hear then). */
export function syncIconData(icon?: string | null): string | undefined {
  const url = imageIconURL(icon);
  if (!url || !isImageIcon(icon)) return undefined;
  const id = icon.slice(4);
  const kept = localStorage.getItem(SYNC_PREFIX + id);
  if (kept) return kept;
  if (!making.has(id)) {
    making.add(id);
    void smaller(url)
      .then((data) => {
        localStorage.setItem(SYNC_PREFIX + id, data);
        listeners.forEach((l) => l());
      })
      .catch(() => undefined)
      .finally(() => making.delete(id));
  }
  return undefined;
}

/** Keeps an icon that arrived with a Space's record (another device uploaded it). */
export function adoptImageIcon(icon: unknown, data: unknown): void {
  if (typeof icon !== "string" || typeof data !== "string" || !isImageIcon(icon)) return;
  const id = icon.slice(4);
  // The id names a stored file on the Mac: never take anything but a plain one.
  if (!/^[A-Za-z0-9-]+$/.test(id) || data.length > 700_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) return;
  try {
    if (localStorage.getItem(PREFIX + id)) return;
    localStorage.setItem(PREFIX + id, `data:image/png;base64,${data}`);
    localStorage.setItem(SYNC_PREFIX + id, data);
  } catch {
    return;
  }
  listeners.forEach((l) => l());
}

/** Hears about icons that were stored or became ready to send. */
export function onImageIcons(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Scales a picked image to 128x128 (stretched to fill, as the Mac draws it) and keeps it; resolves to the `img:` token. */
export async function storeImageIcon(file: Blob): Promise<string | undefined> {
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, SIDE, SIDE);
  const id = crypto.randomUUID();
  try {
    localStorage.setItem(PREFIX + id, canvas.toDataURL("image/png"));
  } catch {
    return undefined;
  }
  listeners.forEach((l) => l());
  return `img:${id}`;
}

/** A Space's icon as an image (undefined for an emoji or a missing file); redraws when a new one is stored. */
export function useImageIcon(icon?: string | null): string | undefined {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return imageIconURL(icon);
}
