// SQLite persistence (Node's built-in node:sqlite). One file at DATA_DIR/galleria.db;
// back up that file together with DATA_DIR/uploads.
import crypto from 'crypto'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { DATA_DIR } from './config'

export const db = new DatabaseSync(path.join(DATA_DIR, 'galleria.db'))

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS shoots (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    date        TEXT NOT NULL,
    created_at  TEXT NOT NULL
  );

  -- shoot_id NULL = public portfolio photo
  CREATE TABLE IF NOT EXISTS photos (
    id            TEXT PRIMARY KEY,
    shoot_id      TEXT REFERENCES shoots(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    file_key      TEXT NOT NULL UNIQUE,
    content_type  TEXT NOT NULL,
    size          INTEGER NOT NULL,
    original_name TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS photos_by_shoot ON photos(shoot_id, created_at);

  CREATE TABLE IF NOT EXISTS shares (
    shoot_id   TEXT NOT NULL REFERENCES shoots(id) ON DELETE CASCADE,
    email      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (shoot_id, email)
  );
  CREATE INDEX IF NOT EXISTS shares_by_email ON shares(email);

  CREATE TABLE IF NOT EXISTS otps (
    email      TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    issued_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    email      TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`)

export type ShootRow = { id: string; title: string; description: string; date: string; created_at: string }
export type PhotoRow = {
  id: string
  shoot_id: string | null
  title: string
  file_key: string
  content_type: string
  size: number
  original_name: string
  created_at: string
}

export const newId = () => crypto.randomUUID()
const now = () => new Date().toISOString()

export const normalizeEmail = (email: string) => email.trim().toLowerCase()
export const isValidEmail = (email: string) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// ---- Shoots ----------------------------------------------------------------

export const allShoots = () => db.prepare('SELECT * FROM shoots ORDER BY date DESC, created_at DESC').all() as ShootRow[]

export const shootsSharedWith = (email: string) =>
  db
    .prepare(
      `SELECT s.* FROM shoots s JOIN shares sh ON sh.shoot_id = s.id
       WHERE sh.email = ? ORDER BY s.date DESC, s.created_at DESC`
    )
    .all(email) as ShootRow[]

export const findShoot = (id: string) => db.prepare('SELECT * FROM shoots WHERE id = ?').get(id) as ShootRow | undefined

export function insertShoot(fields: { title: string; description: string; date: string }): ShootRow {
  const row: ShootRow = { id: newId(), ...fields, created_at: now() }
  db.prepare('INSERT INTO shoots (id, title, description, date, created_at) VALUES (?, ?, ?, ?, ?)').run(
    row.id,
    row.title,
    row.description,
    row.date,
    row.created_at
  )
  return row
}

export function updateShoot(id: string, fields: Partial<Pick<ShootRow, 'title' | 'description' | 'date'>>) {
  const s = findShoot(id)!
  const next = { ...s, ...fields }
  db.prepare('UPDATE shoots SET title = ?, description = ?, date = ? WHERE id = ?').run(
    next.title,
    next.description,
    next.date,
    id
  )
  return next
}

/** Deletes the shoot and its photo/share rows; returns the file keys to remove from storage. */
export function deleteShoot(id: string): string[] {
  return transaction(() => {
    const keys = (db.prepare('SELECT file_key FROM photos WHERE shoot_id = ?').all(id) as { file_key: string }[]).map(
      (r) => r.file_key
    )
    db.prepare('DELETE FROM shoots WHERE id = ?').run(id)
    return keys
  })
}

// ---- Shares ----------------------------------------------------------------

export const sharesFor = (shootId: string) =>
  (db.prepare('SELECT email FROM shares WHERE shoot_id = ? ORDER BY created_at').all(shootId) as { email: string }[]).map(
    (r) => r.email
  )

export const isSharedWith = (shootId: string, email: string) =>
  !!db.prepare('SELECT 1 FROM shares WHERE shoot_id = ? AND email = ?').get(shootId, email)

export const emailHasAnyShoot = (email: string) => !!db.prepare('SELECT 1 FROM shares WHERE email = ? LIMIT 1').get(email)

/** Returns true if this email was newly added. */
export const addShare = (shootId: string, email: string) =>
  Number(
    db.prepare('INSERT OR IGNORE INTO shares (shoot_id, email, created_at) VALUES (?, ?, ?)').run(shootId, email, now())
      .changes
  ) > 0

export const removeShare = (shootId: string, email: string) =>
  db.prepare('DELETE FROM shares WHERE shoot_id = ? AND email = ?').run(shootId, email)

// ---- Photos ----------------------------------------------------------------

export const photosFor = (shootId: string | null) =>
  (shootId === null
    ? db.prepare('SELECT * FROM photos WHERE shoot_id IS NULL ORDER BY created_at').all()
    : db.prepare('SELECT * FROM photos WHERE shoot_id = ? ORDER BY created_at').all(shootId)) as PhotoRow[]

export const photoCount = (shootId: string) =>
  Number((db.prepare('SELECT COUNT(*) AS n FROM photos WHERE shoot_id = ?').get(shootId) as { n: number }).n)

export const firstPhoto = (shootId: string) =>
  db.prepare('SELECT * FROM photos WHERE shoot_id = ? ORDER BY created_at LIMIT 1').get(shootId) as PhotoRow | undefined

export const findPhoto = (id: string) => db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as PhotoRow | undefined

export function insertPhoto(fields: Omit<PhotoRow, 'id' | 'created_at'>): PhotoRow {
  const row: PhotoRow = { id: newId(), ...fields, created_at: now() }
  db.prepare(
    `INSERT INTO photos (id, shoot_id, title, file_key, content_type, size, original_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(row.id, row.shoot_id, row.title, row.file_key, row.content_type, row.size, row.original_name, row.created_at)
  return row
}

export const deletePhotoRow = (id: string) => db.prepare('DELETE FROM photos WHERE id = ?').run(id)
