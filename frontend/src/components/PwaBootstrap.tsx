'use client';

import { useEffect } from 'react';
import { toast } from 'sonner';
import { registerOfflineSync, type OfflineItemEvent } from '@/lib/offline-sync';

const SERVICE_WORKER_BUILD_ID =
  process.env.NEXT_PUBLIC_BUILD_ID?.trim() || 'local-dev';
const SERVICE_WORKER_URL = `/sw.js?build=${encodeURIComponent(SERVICE_WORKER_BUILD_ID)}`;

/** Conta, em qualquer tela, o destino do que foi salvo sem conexão. */
function announceOfflineItem(event: Event) {
  const { status, item, error, fromForm } = (event as OfflineItemEvent).detail;
  if (fromForm) return;
  if (status === 'sent') {
    toast.success(`${item.label}: enviado ao servidor.`);
  }
  if (status === 'conflict' || status === 'rejected') {
    toast.error(
      `${item.label}: ${error} O que você escreveu continua na fila offline.`,
      { duration: 10_000 },
    );
  }
}

export function PwaBootstrap() {
  useEffect(() => {
    window.addEventListener('app:offline-sync-item', announceOfflineItem);
    return () => window.removeEventListener('app:offline-sync-item', announceOfflineItem);
  }, []);

  useEffect(() => {
    const cleanup = registerOfflineSync();

    if (process.env.NODE_ENV !== 'production') {
      return cleanup;
    }

    if ('serviceWorker' in navigator) {
      const hadExistingController = Boolean(navigator.serviceWorker.controller);
      let hasReloadedForUpdate = false;
      const onControllerChange = () => {
        if (!hadExistingController || hasReloadedForUpdate) {
          return;
        }

        hasReloadedForUpdate = true;
        window.location.reload();
      };

      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

      navigator.serviceWorker
        .register(SERVICE_WORKER_URL)
        .then((registration) => {
          const promoteWaitingWorker = () => {
            registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
          };

          registration.update().catch(() => undefined);
          promoteWaitingWorker();

          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) {
              return;
            }

            installing.addEventListener('statechange', () => {
              if (
                installing.state === 'installed' &&
                navigator.serviceWorker.controller
              ) {
                promoteWaitingWorker();
              }
            });
          });
        })
        .catch(() => undefined);

      return () => {
        navigator.serviceWorker.removeEventListener(
          'controllerchange',
          onControllerChange,
        );
        cleanup();
      };
    }

    return cleanup;
  }, []);

  return null;
}
