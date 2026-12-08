// @ts-check
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  timeout: 60000,
  fullyParallel: true,
  workers: 4,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
