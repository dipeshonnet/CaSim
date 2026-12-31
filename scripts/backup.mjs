import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const [source, destination] = process.argv.slice(2);
if (!source || !destination || resolve(source) === resolve(destination) || !existsSync(source) || existsSync(destination)) {
  console.error('Usage: node scripts/backup.mjs path/to/live.sqlite path/to/new-backup.sqlite');
  process.exitCode = 1;
} else {
  const db = new DatabaseSync(source,{readOnly:true});
  try {
    await backup(db,destination);
    console.log(`Backup written to ${resolve(destination)}`);
  } finally {
    db.close();
  }
}
