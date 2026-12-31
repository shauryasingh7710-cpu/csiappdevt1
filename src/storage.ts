const OWNED_KEY = 'rollcall.owned.v1';
const JOINED_KEY = 'rollcall.joined.v1';
const PARTICIPANT_KEY = 'rollcall.participant.v1';

export type OwnedList = { id: string; key: string; title: string };
export type JoinedList = { id: string; title: string; status: 'confirmed' | 'waitlisted' };

function readArray<T>(key: string): T[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeArray<T>(key: string, value: T[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or full storage must not stop the list from working.
  }
}

export function getOwnedLists(): OwnedList[] {
  return readArray<OwnedList>(OWNED_KEY).filter((item) => item && typeof item.id === 'string' && typeof item.key === 'string');
}

export function getOwnedKey(id: string): string | null {
  return getOwnedLists().find((item) => item.id === id)?.key ?? null;
}

export function addOwnedList(item: OwnedList): void {
  const next = [item, ...getOwnedLists().filter((entry) => entry.id !== item.id)].slice(0, 30);
  writeArray(OWNED_KEY, next);
}

export function removeOwnedList(id: string): void {
  writeArray(OWNED_KEY, getOwnedLists().filter((entry) => entry.id !== id));
}

export function getJoinedLists(): JoinedList[] {
  return readArray<JoinedList>(JOINED_KEY).filter(
    (item) =>
      item &&
      typeof item.id === 'string' &&
      (item.status === 'confirmed' || item.status === 'waitlisted'),
  );
}

export function addJoinedList(item: JoinedList): void {
  const next = [item, ...getJoinedLists().filter((entry) => entry.id !== item.id)].slice(0, 30);
  writeArray(JOINED_KEY, next);
}

export function removeJoinedList(id: string): void {
  writeArray(JOINED_KEY, getJoinedLists().filter((entry) => entry.id !== id));
}

export function hasJoinedList(id: string): boolean {
  return getJoinedLists().some((entry) => entry.id === id);
}

export function getParticipantKey(create = false): string | null {
  let key: string | null = null;
  try {
    key = window.localStorage.getItem(PARTICIPANT_KEY);
  } catch {
    key = null;
  }
  if (key && /^[a-f0-9]{64}$/.test(key)) return key;
  if (!create) return null;
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  try {
    window.localStorage.setItem(PARTICIPANT_KEY, fresh);
  } catch {
    // The key still works for this page view if storage is unavailable.
  }
  return fresh;
}
