import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

export function openStore(path, migrations) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)');
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    tx(() => {
      if (db.prepare('SELECT name FROM migrations WHERE name = ?').get(name)) return;
      db.exec(readFileSync(new URL(name, migrations), 'utf8'));
      db.prepare('INSERT INTO migrations VALUES (?)').run(name);
    });
  }
  const get = db.prepare('SELECT document FROM records WHERE kind = ? AND id = ?');
  const list = db.prepare('SELECT document FROM records WHERE kind = ? ORDER BY rowid');
  const set = db.prepare(`INSERT INTO records VALUES (?, ?, ?)
    ON CONFLICT(kind, id) DO UPDATE SET document = excluded.document`);
  const remove = db.prepare('DELETE FROM records WHERE kind = ? AND id = ?');
  return {
    get: (kind, id) => {
      const row = get.get(kind, id);
      return row ? JSON.parse(row.document) : undefined;
    },
    list: (kind) => list.all(kind).map(row => JSON.parse(row.document)),
    set: (kind, record) => {
      set.run(kind, record.id, JSON.stringify(record));
      return record;
    },
    remove: (kind, id) => remove.run(kind, id),
    tx,
    backup: (target) => backup(db, target),
    close: () => db.close(),
  };
}
