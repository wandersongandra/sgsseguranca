'use strict';

const baseConfig = require('./jest-e2e.json');

module.exports = {
  ...baseConfig,
  testRegex: '[/\\\\]operability[/\\\\].*\\.e2e-spec\\.ts$',
  testTimeout: 600_000,
  moduleNameMapper: {
    ...baseConfig.moduleNameMapper,
    '^puppeteer$': '<rootDir>/puppeteer-e2e-mock.cjs',
  },
  globalTeardown: '<rootDir>/setup/e2e-global-teardown.ts',
  openHandlesTimeout: 10_000,
  maxWorkers: 1,
  workerThreads: false,
};
