"use client";

import { useEffect } from "react";

/**
 * Offline use is switched off for now. Devices that installed the earlier offline worker
 * would keep showing saved screens, so this removes that worker and its saved pages.
 * The browser's saved accounts copy (IndexedDB) is left alone: it may hold receipts that never synced.
 */
export function RemoveServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      .catch(() => undefined);
    if ("caches" in window) {
      caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key.startsWith("alfurqan-")).map((key) => caches.delete(key))))
        .catch(() => undefined);
    }
  }, []);
  return null;
}
