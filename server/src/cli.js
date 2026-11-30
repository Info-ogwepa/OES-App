// node src/cli.js backup <tenant> [file]   |   node src/cli.js restore <file>
import fs from 'node:fs';
import { init, close } from './db.js';
import { exportTenant, importTenant } from './backup.js';
const [cmd, a, b] = process.argv.slice(2); await init();
if (cmd === 'backup' && a) { const d = JSON.stringify(await exportTenant(a)); b ? fs.writeFileSync(b, d, { mode: 0o600 }) : process.stdout.write(d); }
else if (cmd === 'restore' && a) console.log(await importTenant(JSON.parse(fs.readFileSync(a, 'utf8'))));
else { console.error('usage: backup <tenant> [file] | restore <file>'); process.exitCode = 1; }
await close();
