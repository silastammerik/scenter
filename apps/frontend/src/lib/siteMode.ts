import { useSyncExternalStore } from 'react';

/**
 * Modo do site definido no backend (SIGNUP_ENABLED / SHOWCASE_SITE). Chega
 * junto do HTML da landing (`__LANDING_BOOT__`) e é confirmado por
 * `/api/brand`, que cobre também as telas servidas sem o boot.
 */
export interface SiteMode {
  signupEnabled: boolean;
  showcase: boolean;
}

let current: SiteMode = { signupEnabled: true, showcase: false };
const listeners = new Set<() => void>();

export function setSiteMode(next: Partial<SiteMode> | undefined): void {
  const merged: SiteMode = {
    signupEnabled: next?.signupEnabled ?? current.signupEnabled,
    showcase: next?.showcase ?? current.showcase,
  };
  if (merged.signupEnabled === current.signupEnabled && merged.showcase === current.showcase) return;
  current = merged;
  listeners.forEach((l) => l());
}

export function useSiteMode(): SiteMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
