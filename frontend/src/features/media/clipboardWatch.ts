import { useEffect, useRef } from "react";

/** Картинка из буфера обмена или undefined, если там её нет или браузер не дал доступ */
export async function readClipboardImage(): Promise<Blob | undefined> {
  if (!navigator.clipboard?.read) {
    return undefined;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((candidate) => candidate.startsWith("image/"));
      if (type) {
        return await item.getType(type);
      }
    }
  } catch {
    // Нет разрешения или буфер занят другим приложением — просто нечего вставлять
  }
  return undefined;
}

/** Отпечаток картинки, чтобы не открывать один и тот же снимок дважды */
export async function imageSignature(blob: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle || !blob.arrayBuffer) {
    return `${blob.type}:${blob.size}`;
  }
  const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Подхватывать новый снимок из буфера, когда пользователь возвращается во вкладку:
 * Win+Shift+S в любом приложении, щелчок по «Осьминогу» — и снимок уже в редакторе.
 * Снимок, который лежал в буфере до включения, не открывается
 */
export function useClipboardWatch(enabled: boolean, onImage: (image: Blob) => void) {
  const seen = useRef<string | null>(null);
  const latest = useRef(onImage);
  useEffect(() => {
    latest.current = onImage;
  });

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let cancelled = false;
    const check = async (open: boolean) => {
      const image = await readClipboardImage();
      if (!image || cancelled) {
        return;
      }
      const signature = await imageSignature(image);
      const fresh = signature !== seen.current;
      seen.current = signature;
      if (open && fresh && !cancelled) {
        latest.current(image);
      }
    };
    void check(false);
    const onFocus = () => void check(true);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled]);

  /** Запомнить картинку как уже открытую, например после ручной вставки */
  return async (image: Blob) => {
    seen.current = await imageSignature(image);
  };
}
