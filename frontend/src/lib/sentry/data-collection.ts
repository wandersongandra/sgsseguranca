import type { NodeOptions } from '@sentry/nextjs';

/**
 * Restrictive data-collection policy shared by the client, server and edge Sentry
 * initializations.
 *
 * Sentry 11 replaced `sendDefaultPii` with `dataCollection`, and an unset
 * `dataCollection` collects everything (cookies, headers, request/response bodies,
 * user info). SGS handles personal and occupational-health data, so every category is
 * switched off explicitly instead of relying on library defaults. Error events keep
 * their message, stack trace, route and release, which is what triage needs.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} satisfies NonNullable<NodeOptions['dataCollection']>;
