// Sandbox entrypoint for predicted-perps-week-01.
// The grader runs this offline with no secrets; its only job is to hand
// the bind receipt to the scorer. Live trading happens in node/bot.mjs
// on the entrant's own machine during the race window.

import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const sourceDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
copyFileSync(join(sourceDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
console.log('PREDICTED.json copied for predicted-perps-week-01');
