#!/usr/bin/env node
'use strict';
// Atalho antigo: o diagnóstico agora é o vehicle-validate.js.   node engine/tools/diagnose-vehicles.js [id ...]
require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname, 'vehicle-validate.js'), ...process.argv.slice(2)], { stdio: 'inherit' })
  .status && (process.exitCode = 1);
