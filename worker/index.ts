import { Hono } from 'hono';
import { createRealtimeTicket, publishRealtime } from '../freebuff-realtime/server.js';
import { SCHEMA_STATEMENTS } from './schema';

type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  REALTIME: DurableObjectNamespace;
};

type ListRow = {
  id: string;
  title: string;
  description: string;
  capacity: number | null;
  owner_hash: string;
  revision: number;
  created_at: number;
  updated_at: number;
  confirmed_count: number;
  waitlisted_count: number;
};

type ParticipantRow = {
  seq: number;
  id: string;
  list_id?: string;
  token_hash?: string;
  name: string;
  status: 'confirmed' | 'waitlisted';
  created_at: number;
  promoted_at: number | null;
};

type AppEnv = { Bindings: Env };

const app = new Hono<AppEnv>();
const KEY_PATTERN = /^[a-f0-9]{64}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;
const encoder = new TextEncoder();
const MAX_NAME = 50;
const MAX_TITLE = 80;
const MAX_DESCRIPTION = 280;
const MAX_CAPACITY = 10000;

let schemaPromise: Promise<void> | undefined;

function ensureSchema(db: D1Database): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = db
      .batch(SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)))
      .then(() => undefined)
      .catch((error) => {
        schemaPromise = undefined;
        throw error;
      });
  }
  return schemaPromise;
}

function jsonError(c: { json: (body: unknown, status?: number) => Response }, status: number, error: string, extra: Record<string, unknown> = {}) {
  return c.json({ error, ...extra }, status as 400);
}

function sameOrigin(c: { req: { header: (name: string) => string | undefined; url: string } }): boolean {
  const origin = c.req.header('origin');
  if (!origin) return false;
  try {
    return origin === new URL(c.req.url).origin;
  } catch {
    return false;
  }
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes = 32): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function readKey(value: string | undefined): string | null {
  if (!value) return null;
  const key = value.trim().toLowerCase();
  return KEY_PATTERN.test(key) ? key : null;
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

function charLength(value: string): number {
  return Array.from(value).length;
}

function parseCreateBody(body: unknown): { title: string; description: string; capacity: number | null } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send a JSON object.' };
  const input = body as Record<string, unknown>;
  const title = cleanText(input.title);
  const description = cleanText(input.description);
  if (charLength(title) < 2) return { error: 'Add a title with at least 2 characters.' };
  if (charLength(title) > MAX_TITLE) return { error: `Keep the title under ${MAX_TITLE} characters.` };
  if (charLength(description) > MAX_DESCRIPTION) return { error: `Keep the note under ${MAX_DESCRIPTION} characters.` };
  let capacity: number | null = null;
  if (input.capacity !== null && input.capacity !== undefined) {
    if (typeof input.capacity !== 'number' || !Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > MAX_CAPACITY) {
      return { error: `The slot limit must be a whole number from 1 to ${MAX_CAPACITY}, or left empty.` };
    }
    capacity = input.capacity;
  }
  return { title, description, capacity };
}

function cleanName(value: unknown): { name: string } | { error: string } {
  const name = cleanText(value);
  if (charLength(name) < 1) return { error: 'Enter your name.' };
  if (charLength(name) > MAX_NAME) return { error: `Keep names under ${MAX_NAME} characters.` };
  return { name };
}

type Viewer = {
  isOwner: boolean;
  participant: {
    id: string;
    name: string;
    status: 'confirmed' | 'waitlisted';
    position: number;
    createdAt: number;
    promotedAt: number | null;
  } | null;
};

const LIST_SELECT = `
  SELECT l.id, l.title, l.description, l.capacity, l.owner_hash, l.revision, l.created_at, l.updated_at,
    (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'confirmed') AS confirmed_count,
    (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'waitlisted') AS waitlisted_count
  FROM lists l
`;

async function getListRow(db: D1Database, id: string): Promise<ListRow | null> {
  return db.prepare(`${LIST_SELECT} WHERE l.id = ?`).bind(id).first<ListRow>();
}

async function buildView(
  db: D1Database,
  id: string,
  options: { ownerKey?: string | null; participantKey?: string | null } = {},
): Promise<{ list: Record<string, unknown>; entries: Record<string, unknown>[]; viewer: Viewer } | null> {
  const row = await getListRow(db, id);
  if (!row) return null;
  const { results } = await db
    .prepare('SELECT seq, id, name, status, created_at, promoted_at FROM participants WHERE list_id = ? ORDER BY seq ASC')
    .bind(id)
    .all<ParticipantRow>();
  const entries = results.map((entry) => ({
    id: entry.id,
    name: entry.name,
    status: entry.status,
    createdAt: entry.created_at,
    promotedAt: entry.promoted_at,
  }));

  const ownerKey = readKey(options.ownerKey ?? undefined);
  const isOwner = ownerKey ? (await sha256(ownerKey)) === row.owner_hash : false;

  let participant: Viewer['participant'] = null;
  const participantKey = readKey(options.participantKey ?? undefined);
  if (participantKey) {
    const hash = await sha256(participantKey);
    const mine = await db
      .prepare('SELECT seq, id, name, status, created_at, promoted_at FROM participants WHERE list_id = ? AND token_hash = ?')
      .bind(id, hash)
      .first<ParticipantRow>();
    if (mine) {
      const sameGroup = entries.filter((entry) => entry.status === mine.status);
      const position = sameGroup.findIndex((entry) => entry.id === mine.id) + 1;
      participant = {
        id: mine.id,
        name: mine.name,
        status: mine.status,
        position,
        createdAt: mine.created_at,
        promotedAt: mine.promoted_at,
      };
    }
  }

  return {
    list: {
      id: row.id,
      title: row.title,
      description: row.description,
      capacity: row.capacity,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      confirmedCount: row.confirmed_count,
      waitlistedCount: row.waitlisted_count,
    },
    entries,
    viewer: { isOwner, participant },
  };
}

function listRoom(id: string): string {
  return `list:${id}`;
}

async function announce(env: Env, id: string, revision: number, kind: string): Promise<void> {
  try {
    await publishRealtime(env, {
      room: listRoom(id),
      event: 'list-changed',
      data: { revision, kind, listId: id },
    });
  } catch (error) {
    // The database write already succeeded. Clients also refresh on every socket ready event.
    console.error('Realtime publish failed', error);
  }
}

async function requireOwner(db: D1Database, id: string, ownerKey: string | null): Promise<{ status: 400 | 403 | 404; error: string } | null> {
  const row = await db.prepare('SELECT owner_hash FROM lists WHERE id = ?').bind(id).first<{ owner_hash: string }>();
  if (!row) return { status: 404, error: 'That list does not exist.' };
  if (!ownerKey) return { status: 403, error: 'Only the organizer can do that.' };
  if ((await sha256(ownerKey)) !== row.owner_hash) return { status: 403, error: 'Only the organizer can do that.' };
  return null;
}

async function findParticipant(db: D1Database, id: string, participantKey: string | null): Promise<ParticipantRow | null> {
  if (!participantKey) return null;
  const hash = await sha256(participantKey);
  return db
    .prepare('SELECT seq, id, list_id, name, status, created_at, promoted_at FROM participants WHERE list_id = ? AND token_hash = ?')
    .bind(id, hash)
    .first<ParticipantRow>();
}

function promoteStatement(db: D1Database, id: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `WITH free(n) AS (
         SELECT CASE WHEN l.capacity IS NULL THEN 1000000
           ELSE MAX(0, l.capacity - (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'confirmed')) END
         FROM lists l WHERE l.id = ?
       ),
       ranked AS (
         SELECT p.seq, ROW_NUMBER() OVER (ORDER BY p.seq) AS rn
         FROM participants p WHERE p.list_id = ? AND p.status = 'waitlisted'
       )
       UPDATE participants
       SET status = 'confirmed', promoted_at = ?
       WHERE seq IN (SELECT r.seq FROM ranked r, free WHERE r.rn <= free.n)
       RETURNING id, name`,
    )
    .bind(id, id, now);
}

function errorCode(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

app.use('/api/*', async (c, next) => {
  await ensureSchema(c.env.DB);
  const method = c.req.method;
  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(c)) {
    return c.json({ error: 'This request must come from the app.' }, 403);
  }
  await next();
  c.header('Cache-Control', 'no-store');
});

app.get('/api/health', (c) => c.json({ ok: true }));

app.post('/api/lists', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseCreateBody(body);
  if ('error' in parsed) return jsonError(c, 400, parsed.error);

  const db = c.env.DB;
  const id = randomId();
  const ownerKey = randomHex(32);
  const ownerHash = await sha256(ownerKey);
  const now = Date.now();

  await db
    .prepare('INSERT INTO lists (id, title, description, capacity, owner_hash, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)')
    .bind(id, parsed.title, parsed.description, parsed.capacity, ownerHash, now, now)
    .run();

  const view = await buildView(db, id, { ownerKey });
  return c.json({ ...view, ownerKey }, 201);
});

app.get('/api/lists/summaries', async (c) => {
  const raw = c.req.query('ids') ?? '';
  const ids = [...new Set(raw.split(',').map((value) => value.trim()).filter((value) => ID_PATTERN.test(value)))].slice(0, 30);
  if (ids.length === 0) return c.json({ lists: [] });
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await c.env.DB.prepare(`${LIST_SELECT} WHERE l.id IN (${placeholders})`)
    .bind(...ids)
    .all<ListRow>();
  return c.json({
    lists: results.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      capacity: row.capacity,
      revision: row.revision,
      createdAt: row.created_at,
      confirmedCount: row.confirmed_count,
      waitlistedCount: row.waitlisted_count,
    })),
  });
});

app.get('/api/lists/:id', async (c) => {
  const id = c.req.param('id');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const view = await buildView(c.env.DB, id, {
    ownerKey: c.req.header('x-owner-key'),
    participantKey: c.req.header('x-participant-key'),
  });
  if (!view) return jsonError(c, 404, 'That list does not exist.');
  return c.json(view);
});

app.post('/api/lists/:id/join', async (c) => {
  const id = c.req.param('id');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError(c, 400, 'Send a JSON object.');
  const input = body as Record<string, unknown>;
  const cleaned = cleanName(input.name);
  if ('error' in cleaned) return jsonError(c, 400, cleaned.error);
  const participantKey = readKey(typeof input.participantKey === 'string' ? input.participantKey : undefined);
  if (!participantKey) return jsonError(c, 400, 'Missing participant key. Reload the page and try again.');
  if (input.participantKey !== participantKey) return jsonError(c, 400, 'Invalid participant key.');

  const db = c.env.DB;
  const tokenHash = await sha256(participantKey);
  const existing = await db
    .prepare('SELECT id FROM participants WHERE list_id = ? AND token_hash = ?')
    .bind(id, tokenHash)
    .first<{ id: string }>();
  if (existing) {
    const view = await buildView(db, id, { ownerKey: c.req.header('x-owner-key'), participantKey });
    if (!view) return jsonError(c, 404, 'That list does not exist.');
    return c.json({ ...view, alreadyJoined: true });
  }

  const now = Date.now();
  const participantId = crypto.randomUUID();
  try {
    const results = await db.batch([
      db
        .prepare(
          `INSERT INTO participants (id, list_id, token_hash, name, status, created_at)
           SELECT ?, l.id, ?, ?, CASE
             WHEN l.capacity IS NULL OR (SELECT COUNT(*) FROM participants p WHERE p.list_id = l.id AND p.status = 'confirmed') < l.capacity
             THEN 'confirmed' ELSE 'waitlisted' END, ?
           FROM lists l WHERE l.id = ?
           RETURNING id, status`,
        )
        .bind(participantId, tokenHash, cleaned.name, now, id),
      db.prepare('UPDATE lists SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision').bind(now, id),
    ]);
    const inserted = results[0].results as Array<{ id: string; status: 'confirmed' | 'waitlisted' }>;
    if (!inserted || inserted.length === 0) return jsonError(c, 404, 'That list does not exist.');
    const revision = Number((results[1].results as Array<{ revision: number }>)[0]?.revision ?? 0);
    await announce(c.env, id, revision, 'join');
    const view = await buildView(db, id, { ownerKey: c.req.header('x-owner-key'), participantKey });
    if (!view) return jsonError(c, 404, 'That list does not exist.');
    return c.json({ ...view, alreadyJoined: false }, 201);
  } catch (error) {
    const duplicate = await db
      .prepare('SELECT id FROM participants WHERE list_id = ? AND token_hash = ?')
      .bind(id, tokenHash)
      .first<{ id: string }>();
    if (duplicate) {
      const view = await buildView(db, id, { ownerKey: c.req.header('x-owner-key'), participantKey });
      if (!view) return jsonError(c, 404, 'That list does not exist.');
      return c.json({ ...view, alreadyJoined: true });
    }
    if (errorCode(error).includes('CAPACITY_FULL')) return jsonError(c, 409, 'This list is full. Reload the page and try again.');
    throw error;
  }
});

app.patch('/api/lists/:id/me', async (c) => {
  const id = c.req.param('id');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const participantKey = readKey(c.req.header('x-participant-key'));
  const mine = await findParticipant(c.env.DB, id, participantKey);
  if (!mine) return jsonError(c, 403, 'You can only change your own entry.');
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError(c, 400, 'Send a JSON object.');
  const cleaned = cleanName((body as Record<string, unknown>).name);
  if ('error' in cleaned) return jsonError(c, 400, cleaned.error);

  const now = Date.now();
  const results = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE participants SET name = ? WHERE id = ? AND list_id = ? RETURNING id, name').bind(cleaned.name, mine.id, id),
    c.env.DB.prepare('UPDATE lists SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision').bind(now, id),
  ]);
  const updated = results[0].results as Array<{ id: string }>;
  if (!updated || updated.length === 0) return jsonError(c, 403, 'You can only change your own entry.');
  const revision = Number((results[1].results as Array<{ revision: number }>)[0]?.revision ?? 0);
  await announce(c.env, id, revision, 'rename');
  const view = await buildView(c.env.DB, id, { ownerKey: c.req.header('x-owner-key'), participantKey });
  if (!view) return jsonError(c, 404, 'That list does not exist.');
  return c.json(view);
});

app.delete('/api/lists/:id/me', async (c) => {
  const id = c.req.param('id');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const participantKey = readKey(c.req.header('x-participant-key'));
  const mine = await findParticipant(c.env.DB, id, participantKey);
  if (!mine) return jsonError(c, 403, 'You can only remove your own entry.');
  if (!participantKey) return jsonError(c, 403, 'You can only remove your own entry.');

  const db = c.env.DB;
  const now = Date.now();
  const results = await db.batch([
    db.prepare('DELETE FROM participants WHERE id = ? AND list_id = ?').bind(mine.id, id),
    promoteStatement(db, id, now),
    db.prepare('UPDATE lists SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision').bind(now, id),
  ]);
  const revision = Number((results[2].results as Array<{ revision: number }>)[0]?.revision ?? 0);
  await announce(c.env, id, revision, 'leave');
  const view = await buildView(db, id, { ownerKey: c.req.header('x-owner-key'), participantKey });
  if (!view) return jsonError(c, 404, 'That list does not exist.');
  return c.json(view);
});

app.patch('/api/lists/:id', async (c) => {
  const id = c.req.param('id');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const ownerKey = readKey(c.req.header('x-owner-key'));
  const ownerError = await requireOwner(c.env.DB, id, ownerKey);
  if (ownerError) return jsonError(c, ownerError.status, ownerError.error);
  const body = await c.req.json().catch(() => null);
  const parsed = parseCreateBody(body);
  if ('error' in parsed) return jsonError(c, 400, parsed.error);

  const db = c.env.DB;
  const current = await getListRow(db, id);
  if (!current) return jsonError(c, 404, 'That list does not exist.');
  if (parsed.capacity !== null && parsed.capacity < current.confirmed_count) {
    return jsonError(c, 409, `You already have ${current.confirmed_count} confirmed ${current.confirmed_count === 1 ? 'person' : 'people'}. The limit cannot go lower than that.`, {
      code: 'BELOW_CONFIRMED',
      minCapacity: current.confirmed_count,
    });
  }

  const now = Date.now();
  try {
    const results = await db.batch([
      db
        .prepare('UPDATE lists SET title = ?, description = ?, capacity = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision')
        .bind(parsed.title, parsed.description, parsed.capacity, now, id),
      promoteStatement(db, id, now),
    ]);
    const revision = Number((results[0].results as Array<{ revision: number }>)[0]?.revision ?? 0);
    await announce(c.env, id, revision, 'update');
  } catch (error) {
    if (errorCode(error).includes('BELOW_CONFIRMED')) {
      const latest = await getListRow(db, id);
      return jsonError(c, 409, `The limit cannot go lower than ${latest?.confirmed_count ?? current.confirmed_count} confirmed ${latest?.confirmed_count === 1 ? 'person' : 'people'}.`, {
        code: 'BELOW_CONFIRMED',
        minCapacity: latest?.confirmed_count ?? current.confirmed_count,
      });
    }
    throw error;
  }
  const view = await buildView(db, id, { ownerKey, participantKey: c.req.header('x-participant-key') });
  if (!view) return jsonError(c, 404, 'That list does not exist.');
  return c.json(view);
});

app.delete('/api/lists/:id/participants/:participantId', async (c) => {
  const id = c.req.param('id');
  const participantId = c.req.param('participantId');
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const ownerKey = readKey(c.req.header('x-owner-key'));
  const ownerError = await requireOwner(c.env.DB, id, ownerKey);
  if (ownerError) return jsonError(c, ownerError.status, ownerError.error);

  const db = c.env.DB;
  const target = await db
    .prepare('SELECT id FROM participants WHERE id = ? AND list_id = ?')
    .bind(participantId, id)
    .first<{ id: string }>();
  if (!target) return jsonError(c, 404, 'That entry no longer exists.');

  const now = Date.now();
  const results = await db.batch([
    db.prepare('DELETE FROM participants WHERE id = ? AND list_id = ?').bind(participantId, id),
    promoteStatement(db, id, now),
    db.prepare('UPDATE lists SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision').bind(now, id),
  ]);
  const revision = Number((results[2].results as Array<{ revision: number }>)[0]?.revision ?? 0);
  await announce(c.env, id, revision, 'remove');
  const view = await buildView(db, id, { ownerKey, participantKey: c.req.header('x-participant-key') });
  if (!view) return jsonError(c, 404, 'That list does not exist.');
  return c.json(view);
});

app.post('/api/realtime/ticket', async (c) => {
  const contentType = c.req.header('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) return jsonError(c, 415, 'Send JSON.');
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) {
    return jsonError(c, 400, 'Send only a room name.');
  }
  const room = (body as { room?: unknown }).room;
  if (typeof room !== 'string' || !room.startsWith('list:')) return jsonError(c, 400, 'Invalid room.');
  const id = room.slice('list:'.length);
  if (!ID_PATTERN.test(id)) return jsonError(c, 404, 'That list does not exist.');
  const exists = await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(id).first<{ id: string }>();
  if (!exists) return jsonError(c, 404, 'That list does not exist.');

  const origin = new URL(c.req.url).origin;
  const ticket = await createRealtimeTicket(c.env, {
    room,
    userId: `guest:${crypto.randomUUID()}`,
    origin,
    publish: false,
    presence: false,
  });
  return c.json(ticket, 200, { 'Cache-Control': 'private, no-store' });
});

app.all('/api/*', (c) => jsonError(c, 404, 'API route not found.'));

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'Something went wrong on our side. Please try again.' }, 500);
});

export default app;
