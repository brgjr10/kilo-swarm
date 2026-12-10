#!/usr/bin/env node
// CLI wrapper for detect-dev-server.mjs

import { detectDevServer } from './detect-dev-server.mjs';

const projectDir = process.argv[2] || process.cwd();

detectDevServer(projectDir)
  .then(url => {
    if (url) {
      console.log(url);
    } else {
      process.exit(1);
    }
  })
  .catch(() => process.exit(1));
