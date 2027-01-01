import hubSchema from '../hub/migrations/001_records.sql';
import caseSchema from '../case-runtime/migrations/001_records.sql';

export function durableStore(storage, hub = false) {
  const { sql } = storage;
  sql.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)');
  const tx = fn => storage.transactionSync(fn);
  tx(() => {
    if (sql.exec('SELECT name FROM migrations WHERE name = ?', '001_records.sql').toArray().length) return;
    sql.exec(hub ? hubSchema : caseSchema);
    sql.exec('INSERT INTO migrations VALUES (?)', '001_records.sql');
  });
  return {
    get(kind, id) {
      const [row] = sql.exec('SELECT document FROM records WHERE kind = ? AND id = ?', kind, id).toArray();
      return row ? JSON.parse(row.document) : undefined;
    },
    list(kind) {
      return Array.from(sql.exec('SELECT document FROM records WHERE kind = ? ORDER BY rowid', kind),
        row => JSON.parse(row.document));
    },
    set(kind, record) {
      sql.exec(`INSERT INTO records VALUES (?, ?, ?)
        ON CONFLICT(kind, id) DO UPDATE SET document = excluded.document`, kind, record.id, JSON.stringify(record));
      return record;
    },
    remove(kind, id) {
      sql.exec('DELETE FROM records WHERE kind = ? AND id = ?', kind, id);
    },
    tx,
    close() {},
  };
}
