type ToastListener = (message: string) => void;

const listeners = new Set<ToastListener>();

/** Emit a toast message that any currently visible LumioModal will display inside its own window. */
export function emitModalToast(message: string): void {
  const clean = String(message || '').trim();
  if (!clean) return;
  listeners.forEach((cb) => {
    try {
      cb(clean);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeModalToast(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
