import { useEffect, useState } from 'react';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';

export interface AppUpdateState {
  updateAvailable: boolean;
  remoteVersion: string | null;
  remoteReleaseDate: string | null;
  dismissedBanner: boolean;
  isUpdating: boolean;
  isChecking: boolean;
  lastCheckedAt: number | null;
  source: 'version' | 'sw' | null;
}

const initialState: AppUpdateState = {
  updateAvailable: false,
  remoteVersion: null,
  remoteReleaseDate: null,
  dismissedBanner: false,
  isUpdating: false,
  isChecking: false,
  lastCheckedAt: null,
  source: null,
};

let currentState: AppUpdateState = { ...initialState };
const listeners = new Set<(state: AppUpdateState) => void>();

let swRegistration: ServiceWorkerRegistration | null = null;
let swUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;

function emitState(patch: Partial<AppUpdateState>) {
  currentState = { ...currentState, ...patch };
  for (const listener of listeners) {
    listener(currentState);
  }
}

export function registerServiceWorkerBridge(
  registration: ServiceWorkerRegistration,
  updateFn?: (reloadPage?: boolean) => Promise<void>
): void {
  swRegistration = registration;
  if (updateFn) {
    swUpdateFn = updateFn;
  }
  if (registration.waiting) {
    emitState({
      updateAvailable: true,
      source: currentState.source || 'sw',
    });
  }
}

export function markSwUpdateAvailable(): void {
  emitState({
    updateAvailable: true,
    dismissedBanner: false,
    source: currentState.source || 'sw',
  });
  void checkForAppUpdate(false);
}

export function dismissUpdateBanner(): void {
  emitState({ dismissedBanner: true });
}

export async function checkForAppUpdate(
  manual = false
): Promise<{ hasUpdate: boolean; remoteVersion: string | null }> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return { hasUpdate: false, remoteVersion: null };
  }

  if (manual) {
    emitState({ isChecking: true });
  }

  try {
    const res = await fetch(`/api/system/version?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) {
      return {
        hasUpdate: currentState.updateAvailable,
        remoteVersion: currentState.remoteVersion,
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      version?: string;
      releaseDate?: string;
    };

    const serverVersion =
      typeof data?.version === 'string' ? data.version.trim() : '';
    const serverReleaseDate =
      typeof data?.releaseDate === 'string' ? data.releaseDate.trim() : null;

    if (serverVersion && serverVersion !== APP_VERSION) {
      const versionChangedFromPreviouslyKnown =
        currentState.remoteVersion !== serverVersion;

      emitState({
        updateAvailable: true,
        remoteVersion: serverVersion,
        remoteReleaseDate: serverReleaseDate || APP_RELEASE_DATE,
        dismissedBanner: versionChangedFromPreviouslyKnown
          ? false
          : currentState.dismissedBanner,
        lastCheckedAt: Date.now(),
        source: 'version',
      });

      if (swRegistration) {
        void swRegistration.update().catch(() => undefined);
      }

      return { hasUpdate: true, remoteVersion: serverVersion };
    }

    if (swRegistration) {
      try {
        await swRegistration.update();
        if (swRegistration.waiting) {
          emitState({
            updateAvailable: true,
            lastCheckedAt: Date.now(),
            source: currentState.source || 'sw',
          });
          return {
            hasUpdate: true,
            remoteVersion: currentState.remoteVersion,
          };
        }
      } catch {
        // ignore SW update check error
      }
    }

    emitState({ lastCheckedAt: Date.now() });
    return {
      hasUpdate: currentState.updateAvailable,
      remoteVersion: currentState.remoteVersion,
    };
  } catch {
    return {
      hasUpdate: currentState.updateAvailable,
      remoteVersion: currentState.remoteVersion,
    };
  } finally {
    if (manual) {
      emitState({ isChecking: false });
    }
  }
}

export async function applyAppUpdate(): Promise<void> {
  if (currentState.isUpdating) return;
  emitState({ isUpdating: true });

  // Give any pending local state a brief moment before reloading
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // ignore cache storage cleanup failure
  }

  try {
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (swUpdateFn) {
      await Promise.race([
        swUpdateFn(true),
        new Promise((resolve) => window.setTimeout(resolve, 1000)),
      ]);
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map((r) => (r.waiting ? r.unregister().catch(() => false) : Promise.resolve(false)))
      );
    }
  } catch {
    // ignore SW skipWaiting failure and perform hard reload
  }

  window.location.reload();
}

function ensureAutoUpdateCheckerStarted(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (currentState.isUpdating) {
        window.location.reload();
      } else {
        markSwUpdateAvailable();
      }
    });
  }

  window.setTimeout(() => {
    void checkForAppUpdate(false);
  }, 2500);

  window.setInterval(() => {
    void checkForAppUpdate(false);
  }, 45_000);

  window.addEventListener('focus', () => {
    void checkForAppUpdate(false);
  });

  window.addEventListener('online', () => {
    void checkForAppUpdate(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate(false);
    }
  });
}

export function useAppUpdateStatus(): AppUpdateState {
  const [state, setState] = useState<AppUpdateState>(currentState);

  useEffect(() => {
    ensureAutoUpdateCheckerStarted();
    setState(currentState);
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  return state;
}
