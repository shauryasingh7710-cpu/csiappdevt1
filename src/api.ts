import type { CreateListInput, JoinResult, ListSummary, ListView } from './types';

export class ApiError extends Error {
  status: number;
  code?: string;
  minCapacity?: number;

  constructor(message: string, status: number, code?: string, minCapacity?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.minCapacity = minCapacity;
  }
}

type Keys = {
  ownerKey?: string | null;
  participantKey?: string | null;
};

async function request<T>(path: string, init: RequestInit = {}, keys: Keys = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (keys.ownerKey) headers.set('X-Owner-Key', keys.ownerKey);
  if (keys.participantKey) headers.set('X-Participant-Key', keys.participantKey);

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }

  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string; code?: string; minCapacity?: number })
    | null;

  if (!response.ok) {
    throw new ApiError(
      payload?.error ?? 'Something went wrong. Please try again.',
      response.status,
      payload?.code,
      payload?.minCapacity,
    );
  }
  if (payload === null) throw new ApiError('The server sent an empty reply. Please try again.', 500);
  return payload;
}

export function createList(input: CreateListInput): Promise<ListView & { ownerKey: string }> {
  return request('/api/lists', { method: 'POST', body: JSON.stringify(input) });
}

export function getList(id: string, keys: Keys = {}): Promise<ListView> {
  return request(`/api/lists/${encodeURIComponent(id)}`, {}, keys);
}

export function joinList(id: string, name: string, participantKey: string, ownerKey?: string | null): Promise<JoinResult> {
  return request(
    `/api/lists/${encodeURIComponent(id)}/join`,
    { method: 'POST', body: JSON.stringify({ name, participantKey }) },
    { ownerKey },
  );
}

export function renameMyEntry(id: string, name: string, participantKey: string, ownerKey?: string | null): Promise<ListView> {
  return request(
    `/api/lists/${encodeURIComponent(id)}/me`,
    { method: 'PATCH', body: JSON.stringify({ name }) },
    { ownerKey, participantKey },
  );
}

export function leaveList(id: string, participantKey: string, ownerKey?: string | null): Promise<ListView> {
  return request(
    `/api/lists/${encodeURIComponent(id)}/me`,
    { method: 'DELETE' },
    { ownerKey, participantKey },
  );
}

export function updateList(id: string, ownerKey: string, input: CreateListInput, participantKey?: string | null): Promise<ListView> {
  return request(
    `/api/lists/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    { ownerKey, participantKey },
  );
}

export function removeEntry(id: string, participantId: string, ownerKey: string, participantKey?: string | null): Promise<ListView> {
  return request(
    `/api/lists/${encodeURIComponent(id)}/participants/${encodeURIComponent(participantId)}`,
    { method: 'DELETE' },
    { ownerKey, participantKey },
  );
}

export function getSummaries(ids: string[]): Promise<{ lists: ListSummary[] }> {
  if (ids.length === 0) return Promise.resolve({ lists: [] });
  const query = encodeURIComponent(ids.slice(0, 30).join(','));
  return request(`/api/lists/summaries?ids=${query}`);
}

export function shareUrlFor(id: string): string {
  return `${window.location.origin}/list/${encodeURIComponent(id)}`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}
