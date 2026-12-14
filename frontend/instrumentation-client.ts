import { scrubSentryEvent, scrubSentrySpan } from '@/lib/sentry/scrub';
import { SENTRY_DATA_COLLECTION } from '@/lib/sentry/data-collection';
import { triggerStuckRouteRecovery } from '@/lib/stuck-route-recovery';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const replayEnabled = process.env.NEXT_PUBLIC_SENTRY_REPLAY_ENABLED === 'true';

let captureRouterTransitionStartRef: ((...args: unknown[]) => void) | undefined;

function initSentryClient() {
  if (typeof window === 'undefined' || !dsn) {
    return;
  }

  const start = () => {
    void import('@sentry/nextjs').then((Sentry) => {
      Sentry.init({
        dsn,
        environment: process.env.NEXT_PUBLIC_APP_ENV ?? process.env.NODE_ENV ?? 'development',
        release: process.env.NEXT_PUBLIC_BUILD_ID,
        tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
        dataCollection: SENTRY_DATA_COLLECTION,
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: replayEnabled ? 0.1 : 0,
        integrations: replayEnabled
          ? [
              Sentry.replayIntegration({
                maskAllText: true,
                blockAllMedia: true,
                maskAllInputs: true,
                beforeAddRecordingEvent(event) {
                  return scrubSentryEvent(event);
                },
              }),
            ]
          : [],
        denyUrls: [
          /extensions\//i,
          /^chrome-extension:\/\//i,
          /^moz-extension:\/\//i,
          /^safari-extension:\/\//i,
          /^safari-web-extension:\/\//i,
        ],
        beforeBreadcrumb(breadcrumb) {
          return scrubSentryEvent(breadcrumb);
        },
        beforeSend(event) {
          const errorType = event.exception?.values?.[0]?.type ?? '';
          const errorMessage = event.exception?.values?.[0]?.value ?? '';

          if (
            errorType === 'ChunkLoadError' ||
            errorMessage.includes('ChunkLoadError') ||
            errorMessage.includes('Loading chunk') ||
            errorMessage.includes('ResizeObserver loop') ||
            errorMessage.includes('Network Error') ||
            errorMessage.includes('ERR_NETWORK') ||
            errorMessage.includes('Load failed')
          ) {
            return null;
          }

          return scrubSentryEvent(event);
        },
        beforeSendSpan(span) {
          return scrubSentrySpan(span);
        },
        beforeSendLog(log) {
          return scrubSentryEvent(log);
        },
        beforeSendMetric(metric) {
          return scrubSentryEvent(metric);
        },
      });

      Sentry.addEventProcessor((event) =>
        event.type === 'replay_event' ? scrubSentryEvent(event) : event,
      );

      captureRouterTransitionStartRef = Sentry.captureRouterTransitionStart as (
        ...args: unknown[]
      ) => void;
    });
  };

  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(start, { timeout: 3000 });
    return;
  }

  setTimeout(start, 0);
}

if (typeof window !== 'undefined') {
  initSentryClient();

  const isChunkLoadingFailure = (message: string, type: string) => {
    return (
      type === 'ChunkLoadError' ||
      message.includes('ChunkLoadError') ||
      message.includes('Loading chunk') ||
      message.includes('dynamically imported module') ||
      message.includes('Failed to fetch dynamically imported module')
    );
  };

  const tryRecoverFromChunkError = (message: string | undefined, type: string | undefined) => {
    const normalizedMessage = (message || '').trim();
    const normalizedType = (type || '').trim();
    if (!isChunkLoadingFailure(normalizedMessage, normalizedType)) {
      return;
    }

    void triggerStuckRouteRecovery('chunk-load-error');
  };

  window.addEventListener('error', (event) => {
    tryRecoverFromChunkError(event.message, event.error?.name);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; name?: string } | undefined;
    tryRecoverFromChunkError(reason?.message, reason?.name);
  });
}

export const onRouterTransitionStart = (...args: unknown[]) => {
  captureRouterTransitionStartRef?.(...args);
};
