import { useEffect, useState } from 'react';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';

export interface AppUpdateState {
  updateAvailable: boolean;
  initialCheckDone: boolean;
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
  initialCheckDone: false,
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
      initialCheckDone: true,
      dismissedBanner: false,
      source: currentState.source || 'sw',
    });
  }
}

export function markSwUpdateAvailable(): void {
  emitState({
    updateAvailable: true,
    initialCheckDone: true,
    dismissedBanner: false,
    source: currentState.source || 'sw',
  });
  void checkForAppUpdate(false);
}

export function dismissUpdateBanner(): void {
  // Mandatory updates cannot be dismissed to keep working
  emitState({ dismissedBanner: false });
}

export function notifyServerAppVersion(
  serverVersion?: string | null,
  serverReleaseDate?: string | null
): void {
  const cleanVersion =
    typeof serverVersion === 'string' ? serverVersion.trim() : '';
  if (!cleanVersion) return;

  if (cleanVersion !== APP_VERSION) {
    emitState({
      updateAvailable: true,
      initialCheckDone: true,
      remoteVersion: cleanVersion,
      remoteReleaseDate:
        (typeof serverReleaseDate === 'string' && serverReleaseDate.trim()) ||
        currentState.remoteReleaseDate ||
        APP_RELEASE_DATE,
      dismissedBanner: false,
      lastCheckedAt: Date.now(),
      source: 'version',
    });
    if (swRegistration) {
      void swRegistration.update().catch(() => undefined);
    }
  } else if (!currentState.initialCheckDone) {
    emitState({
      initialCheckDone: true,
      lastCheckedAt: Date.now(),
    });
  }
}

export async function checkForAppUpdate(
  manual = false
): Promise<{ hasUpdate: boolean; remoteVersion: string | null }> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    if (!currentState.initialCheckDone) {
      emitState({ initialCheckDone: true });
    }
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
      if (!currentState.initialCheckDone) {
        emitState({ initialCheckDone: true });
      }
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
      emitState({
        updateAvailable: true,
        initialCheckDone: true,
        remoteVersion: serverVersion,
        remoteReleaseDate: serverReleaseDate || APP_RELEASE_DATE,
        dismissedBanner: false,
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
            initialCheckDone: true,
            dismissedBanner: false,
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

    emitState({
      initialCheckDone: true,
      lastCheckedAt: Date.now(),
    });
    return {
      hasUpdate: currentState.updateAvailable,
      remoteVersion: currentState.remoteVersion,
    };
  } catch {
    if (!currentState.initialCheckDone) {
      emitState({ initialCheckDone: true });
    }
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

  // Clear all Cache Storage entries so old bundles are never served
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // ignore cache storage cleanup failure
  }

  // Activate waiting SW or unregister stale SW registrations
  try {
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (swUpdateFn) {
      await Promise.race([
        swUpdateFn(true),
        new Promise((resolve) => window.setTimeout(resolve, 900)),
      ]);
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {
    // ignore SW cleanup failure and perform hard cache-busted reload
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_upd', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

function cleanCacheBustQueryParam(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_upd')) {
      url.searchParams.delete('_upd');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // ignore URL cleanup errors
  }
}

function ensureAutoUpdateCheckerStarted(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  cleanCacheBustQueryParam();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (currentState.isUpdating) {
        window.location.reload();
      } else {
        markSwUpdateAvailable();
      }
    });
  }

  // Immediate blocking check on startup (0ms delay) so outdated tabs cannot start working
  void checkForAppUpdate(false);

  // Safety fallback if the user is offline so initialCheckDone never hangs forever
  window.setTimeout(() => {
    if (!currentState.initialCheckDone) {
      emitState({ initialCheckDone: true });
    }
  }, 2500);

  // Automatic periodic check every 30s while the app is open
  window.setInterval(() => {
    void checkForAppUpdate(false);
  }, 30_000);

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
