// Each string is one complete SQLite statement. The Worker applies these with
// D1 batch() on the first API request, so a fresh database works without a
// separate migration command.
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    capacity INTEGER CHECK (capacity IS NULL OR (capacity >= 1 AND capacity <= 10000)),
    owner_hash TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS participants (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('confirmed', 'waitlisted')),
    created_at INTEGER NOT NULL,
    promoted_at INTEGER,
    UNIQUE (list_id, token_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_participants_list_status
    ON participants (list_id, status, seq)`,
  // Last line of defence: no code path can put a confirmed entry past capacity.
  `CREATE TRIGGER IF NOT EXISTS capacity_guard_insert
   BEFORE INSERT ON participants
   WHEN NEW.status = 'confirmed'
     AND EXISTS (
       SELECT 1 FROM lists l
       WHERE l.id = NEW.list_id
         AND l.capacity IS NOT NULL
         AND (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'confirmed') >= l.capacity
     )
   BEGIN
     SELECT RAISE(ABORT, 'CAPACITY_FULL');
   END`,
  `CREATE TRIGGER IF NOT EXISTS capacity_guard_promote
   BEFORE UPDATE OF status ON participants
   WHEN OLD.status = 'waitlisted'
     AND NEW.status = 'confirmed'
     AND EXISTS (
       SELECT 1 FROM lists l
       WHERE l.id = NEW.list_id
         AND l.capacity IS NOT NULL
         AND (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'confirmed') >= l.capacity
     )
   BEGIN
     SELECT RAISE(ABORT, 'CAPACITY_FULL');
   END`,
  `CREATE TRIGGER IF NOT EXISTS capacity_guard_update
   BEFORE UPDATE OF capacity ON lists
   WHEN NEW.capacity IS NOT NULL
     AND NEW.capacity < (SELECT COUNT(*) FROM participants p WHERE p.list_id = NEW.id AND p.status = 'confirmed')
   BEGIN
     SELECT RAISE(ABORT, 'BELOW_CONFIRMED');
   END`,
];
