import {defineConfig,devices} from '@playwright/test';

export default defineConfig({
  testDir:'./e2e',
  testMatch:'**/*.pw.mjs',
  testIgnore:process.env.ATENDA_E2E_REAL_EDITOR==='1'?[]:'**/editor-real.pw.mjs',
  workers:1,
  reporter:'list',
  use:{actionTimeout:8000,trace:'retain-on-failure',screenshot:'only-on-failure'},
  projects:[
    {name:'chromium',use:{...devices['Desktop Chrome']}},
    {name:'webkit-mobile',use:{...devices['iPhone 13']}}
  ]
});
