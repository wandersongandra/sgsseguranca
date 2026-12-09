'use strict';

/**
 * Puppeteer for the flows suite with real Chromium rendering
 * (FLOWS_PDF_RENDERER=chromium).
 *
 * Puppeteer itself cannot be loaded inside Jest on Node 22 (it requires ESM),
 * so the page surface comes from the lightweight mock and only page.pdf() is
 * real: the HTML and options the server produced are rendered by Chromium in
 * a separate Node process (render-pdf-chromium.cjs), with network requests
 * blocked as in production. The server then validates and stores real PDFs.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const mock = require('./puppeteer-e2e-mock.cjs');

const RENDER_SCRIPT = path.join(__dirname, 'render-pdf-chromium.cjs');

function renderWithChromium(html, options, javaScriptEnabled) {
  const result = spawnSync(process.execPath, [RENDER_SCRIPT], {
    input: JSON.stringify({ html, options: options ?? {}, javaScriptEnabled }),
    maxBuffer: 256 * 1024 * 1024,
    timeout: 180_000,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '').slice(0, 2_000);
    throw new Error(
      `Chromium render failed (exit ${result.status}): ${detail}`,
    );
  }
  return result.stdout;
}

async function launch(options) {
  const browser = await mock.launch(options);
  const newPage = browser.newPage;
  browser.newPage = async () => {
    const page = await newPage();
    let html = '';
    let javaScriptEnabled = true;
    const setContent = page.setContent;
    page.setContent = async (content, setContentOptions) => {
      html = String(content ?? '');
      await setContent(content, setContentOptions);
    };
    page.setJavaScriptEnabled = async (enabled) => {
      javaScriptEnabled = Boolean(enabled);
    };
    page.pdf = async (pdfOptions) =>
      renderWithChromium(html, pdfOptions, javaScriptEnabled);
    return page;
  };
  return browser;
}

module.exports = { ...mock, launch };
