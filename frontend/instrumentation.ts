import * as Sentry from '@sentry/nextjs';
import { scrubSentryEvent, scrubSentrySpan } from '@/lib/sentry/scrub';
import { SENTRY_DATA_COLLECTION } from '@/lib/sentry/data-collection';

function initializeServerSentry() {
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;

  if (!dsn) {
    return;
  }

  Sentry.init({
    dsn,
    environment: process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development',
    release: process.env.NEXT_PUBLIC_BUILD_ID,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    dataCollection: SENTRY_DATA_COLLECTION,
    beforeBreadcrumb(breadcrumb) {
      return scrubSentryEvent(breadcrumb);
    },
    beforeSend(event) {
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
}

function initializeEdgeSentry() {
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;

  if (!dsn) {
    return;
  }

  Sentry.init({
    dsn,
    environment: process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development',
    release: process.env.NEXT_PUBLIC_BUILD_ID,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    dataCollection: SENTRY_DATA_COLLECTION,
    beforeBreadcrumb(breadcrumb) {
      return scrubSentryEvent(breadcrumb);
    },
    beforeSend(event) {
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
}

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    initializeServerSentry();
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    initializeEdgeSentry();
  }
}

export const onRequestError = Sentry.captureRequestError;
