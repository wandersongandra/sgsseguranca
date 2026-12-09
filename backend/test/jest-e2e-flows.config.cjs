'use strict';

const baseConfig = require('./jest-e2e.json');

// FLOWS_PDF_RENDERER=chromium renders PDFs with real Chromium (CI round);
// otherwise the lightweight mock keeps local runs fast. Both keep the HTML.
const realChromium = process.env.FLOWS_PDF_RENDERER === 'chromium';

module.exports = {
  ...baseConfig,
  testRegex: '[/\\\\]flows[/\\\\].*\\.flow\\.e2e-spec\\.ts$',
  testTimeout: realChromium ? 600_000 : 300_000,
  moduleNameMapper: {
    ...baseConfig.moduleNameMapper,
    '^puppeteer$': realChromium
      ? '<rootDir>/puppeteer-e2e-chromium.cjs'
      : '<rootDir>/puppeteer-e2e-mock.cjs',
  },
  globalTeardown: '<rootDir>/setup/e2e-global-teardown.ts',
  openHandlesTimeout: 10_000,
  maxWorkers: 1,
  workerThreads: false,
};
