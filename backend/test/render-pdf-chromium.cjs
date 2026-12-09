'use strict';

/**
 * Renders one PDF with real Chromium, outside Jest. Reads
 * { html, options, javaScriptEnabled } as JSON on stdin and writes the PDF
 * bytes to stdout. Network requests are blocked except inline data, as the
 * production PdfService does. Synthetic content only (flows suite).
 */
const fs = require('node:fs');
const puppeteer = require('puppeteer');

async function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(input.javaScriptEnabled !== false);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = request.url();
      if (url.startsWith('data:') || url === 'about:blank') {
        void request.continue().catch(() => undefined);
      } else {
        void request.abort('blockedbyclient').catch(() => undefined);
      }
    });
    await page.setContent(String(input.html ?? ''), {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    const pdf = await page.pdf({ ...(input.options ?? {}), timeout: 60_000 });
    process.stdout.write(Buffer.from(pdf));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(String((error && error.stack) || error));
  process.exit(1);
});
