import { writeFile } from 'node:fs/promises';
import {
  expect,
  type BrowserContext,
  type Page,
  type Route,
  type TestInfo,
} from '@playwright/test';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const LOCAL_PORTS = new Set(['8088', '8089', '9000']);
const blockedByContext = new WeakMap<BrowserContext, string[]>();
const guardedContexts = new WeakSet<BrowserContext>();
const guardedPages = new WeakSet<Page>();

export function isLocalStackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const port = url.port || (['https:', 'wss:'].includes(url.protocol) ? '443' : '80');
    return (
      ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) &&
      LOCAL_HOSTS.has(hostname) &&
      LOCAL_PORTS.has(port) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
function hostOnly(value: string): string {
  try {
    return new URL(value).host || 'invalid-url';
  } catch {
    return 'invalid-url';
  }
}

function blockedHosts(context: BrowserContext): string[] {
  let hosts = blockedByContext.get(context);
  if (!hosts) {
    hosts = [];
    blockedByContext.set(context, hosts);
  }
  return hosts;
}

async function blockIfExternal(route: Route, hosts: string[]): Promise<void> {
  const url = route.request().url();
  if (!isLocalStackUrl(url)) {
    hosts.push(hostOnly(url));
    await route.abort('blockedbyclient');
    return;
  }
  await route.fallback();
}

export async function installLocalStackRequestGuard(page: Page): Promise<void> {
  const context = page.context();
  const hosts = blockedHosts(context);

  if (!guardedContexts.has(context)) {
    await context.route('**/*', (route) => blockIfExternal(route, hosts));
    await context.routeWebSocket('**/*', (route) => {
      const url = route.url();
      if (!isLocalStackUrl(url)) {
        hosts.push(hostOnly(url));
        return;
      }
      route.connectToServer();
    });
    guardedContexts.add(context);
  }

  if (!guardedPages.has(page)) {
    await page.route('**/*', (route) => blockIfExternal(route, hosts));
    guardedPages.add(page);
  }
}

export function externalRequestAttempts(context: BrowserContext): string[] {
  return [...new Set(blockedByContext.get(context) ?? [])];
}

export function assertNoExternalRequestAttempts(context: BrowserContext): void {
  expect(externalRequestAttempts(context)).toEqual([]);
}

export function sanitizeBrowserDiagnostic(message: string, maxLength = 1000): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, (value) => {
      try {
        const url = new URL(value);
        return url.origin + url.pathname;
      } catch {
        return '[URL REDACTED]';
      }
    })
    .replace(/\?[^\s"']*/g, '')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|authorization|cookie|set-cookie|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi,
      '[CREDENTIAL REDACTED]',
    )
    .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]')
    .slice(0, maxLength);
}

export async function writeFailureArtifacts(
  page: Page,
  testInfo: TestInfo,
  hasBlockedExternalRequest: boolean,
): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus && !hasBlockedExternalRequest) return;

  const visibleText = await page
    .locator('body')
    .innerText({ timeout: 2500 })
    .catch(() => '[visible page text unavailable]');
  await writeFile(
    testInfo.outputPath('failure-visible-text.txt'),
    sanitizeBrowserDiagnostic(visibleText, 20_000),
    'utf8',
  );

  await page.evaluate(() => {
    const sanitize = (value: string) =>
      value
        .replace(/https?:\/\/[^\s<>"']+/gi, (candidate) => {
          try {
            const url = new URL(candidate);
            return url.origin + url.pathname;
          } catch {
            return '[URL REDACTED]';
          }
        })
        .replace(/\?[^\s"']*/g, '')
        .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
        .replace(
          /\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|authorization|cookie|set-cookie|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi,
          '[CREDENTIAL REDACTED]',
        )
        .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]');

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      node.textContent = sanitize(node.textContent ?? '');
    }

    for (const input of document.querySelectorAll('input, textarea')) {
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
        input.value = '';
      }
    }
  });
  await page.screenshot({
    path: testInfo.outputPath('failure-screenshot.png'),
    fullPage: true,
  });
}
