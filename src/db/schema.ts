import type { SQLiteDatabase } from 'expo-sqlite';

export const DB_NAME = 'expenses.db';

const DEFAULT_CATEGORIES: [string, string][] = [
  ['Food & Dining', '🍔'],
  ['Groceries', '🛒'],
  ['Transport', '🚕'],
  ['Fuel', '⛽'],
  ['Shopping', '🛍️'],
  ['Bills & Utilities', '💡'],
  ['Rent', '🏠'],
  ['Entertainment', '🎬'],
  ['Travel', '✈️'],
  ['Health', '💊'],
  ['Subscriptions', '📺'],
  ['Other', '📦'],
];

/** Runs on app start. Uses PRAGMA user_version to apply each migration once. */
export async function migrate(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;

  if (version < 1) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        CREATE TABLE categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          icon TEXT NOT NULL DEFAULT '📦',
          sort INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE people (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE groups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL
        );
        CREATE TABLE group_members (
          group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
          person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
          PRIMARY KEY (group_id, person_id)
        );
        -- status: pending (manual, awaiting SMS) | confirmed (matched SMS/statement) | statement_only (found only in statement)
        -- source: manual | sms | notification | statement
        CREATE TABLE expenses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          occurred_at TEXT NOT NULL,
          month TEXT NOT NULL,
          total_paise INTEGER NOT NULL,
          my_share_paise INTEGER NOT NULL,
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          merchant TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'manual',
          status TEXT NOT NULL DEFAULT 'pending',
          bank TEXT,
          ref TEXT,
          split_mode TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_expenses_month ON expenses(month);
        CREATE INDEX idx_expenses_ref ON expenses(ref);
        CREATE TABLE splits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
          person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
          amount_paise INTEGER NOT NULL,
          settled_at TEXT
        );
        CREATE INDEX idx_splits_person ON splits(person_id);
        -- Learned merchant -> category choices.
        CREATE TABLE merchant_categories (
          merchant_key TEXT PRIMARY KEY,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE
        );
        CREATE TABLE settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      for (const [i, [name, icon]] of DEFAULT_CATEGORIES.entries()) {
        await db.runAsync('INSERT INTO categories (name, icon, sort) VALUES (?, ?, ?)', name, icon, i);
      }
    });
    version = 1;
    await db.execAsync(`PRAGMA user_version = ${version}`);
  }

  if (version < 2) {
    await db.execAsync(`
      -- Every payment message captured from SMS / payment-app notifications.
      -- status: new (waiting for you) | logged | matched (confirmed a pending entry)
      --         | duplicate (same payment seen twice) | ignored (you said no) | auto_ignored
      CREATE TABLE IF NOT EXISTS captures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        body_hash TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL,
        sender TEXT NOT NULL,
        body TEXT NOT NULL,
        received_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        reason TEXT,
        amount_paise INTEGER NOT NULL,
        merchant TEXT NOT NULL DEFAULT '',
        ref TEXT,
        bank TEXT,
        account TEXT,
        channel TEXT,
        occurred_at TEXT NOT NULL,
        status TEXT NOT NULL,
        expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_captures_status ON captures(status);
      CREATE INDEX IF NOT EXISTS idx_captures_received ON captures(received_at);
      PRAGMA user_version = 2;
    `);
    version = 2;
  }
}
