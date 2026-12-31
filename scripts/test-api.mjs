import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const parsedBase = new URL(BASE);
if (!['127.0.0.1', 'localhost'].includes(parsedBase.hostname) && process.env.ALLOW_REMOTE_TESTS !== '1') {
  console.error('Refusing to run destructive tests outside localhost. Set ALLOW_REMOTE_TESTS=1 to override.');
  process.exit(2);
}

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error(`FAILED: ${message}`);
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

function key() {
  return randomBytes(32).toString('hex');
}

async function api(path, { method = 'GET', body, headers = {}, origin = BASE } = {}) {
  const finalHeaders = { ...headers };
  if (origin !== null) finalHeaders.Origin = origin;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function createList({ title = `Test list ${Math.random().toString(36).slice(2, 8)}`, description = '', capacity = null } = {}) {
  const res = await api('/api/lists', { method: 'POST', body: { title, description, capacity } });
  ok(res.status === 201, `create list "${title}" returns 201`);
  ok(typeof res.data.ownerKey === 'string' && res.data.ownerKey.length === 64, 'create returns a private organizer key');
  return res.data;
}

async function join(id, name, participantKey, ownerKey) {
  return api(`/api/lists/${id}/join`, {
    method: 'POST',
    body: { name, participantKey },
    headers: ownerKey ? { 'X-Owner-Key': ownerKey } : {},
  });
}

async function getList(id, { ownerKey, participantKey } = {}) {
  return api(`/api/lists/${id}`, {
    headers: {
      ...(ownerKey ? { 'X-Owner-Key': ownerKey } : {}),
      ...(participantKey ? { 'X-Participant-Key': participantKey } : {}),
    },
  });
}

function split(entries) {
  return {
    confirmed: entries.filter((entry) => entry.status === 'confirmed'),
    waitlisted: entries.filter((entry) => entry.status === 'waitlisted'),
  };
}

function openRealtime(ticket) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(ticket.websocketUrl, { headers: { Origin: BASE } });
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Timed out waiting for realtime ready message'));
    }, 8000);
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.type === 'ready') {
        clearTimeout(timer);
        resolve({ socket, ready: message });
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitForBroadcast(socket, event, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error(`Timed out waiting for realtime event ${event}`));
    }, timeoutMs);
    function onMessage(raw) {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.type === 'broadcast' && message.event === event) {
        clearTimeout(timer);
        socket.off('message', onMessage);
        resolve(message);
      }
    }
    socket.on('message', onMessage);
  });
}

async function main() {
  console.log(`Testing ${BASE}`);

  const health = await api('/api/health');
  ok(health.status === 200 && health.data.ok === true, 'health endpoint responds');

  // --- Create, privacy, and summaries ---
  const capped = await createList({ title: 'Concurrency picnic', description: 'Bring a plate', capacity: 3 });
  const id = capped.list.id;
  ok(capped.list.capacity === 3 && capped.viewer.isOwner === true, 'organizer sees owner view on create');
  ok(capped.viewer.participant === null, 'organizer is not added as a participant automatically');

  const anon = await getList(id);
  ok(anon.status === 200 && anon.data.viewer.isOwner === false, 'public view hides organizer status');
  ok(!JSON.stringify(anon.data).includes(capped.ownerKey), 'public view never exposes organizer key');
  ok((await getList(id, { ownerKey: key() })).data.viewer.isOwner === false, 'wrong organizer key gets no access');
  ok((await getList(id, { ownerKey: capped.ownerKey })).data.viewer.isOwner === true, 'correct organizer key gets owner view');

  const summaries = await api(`/api/lists/summaries?ids=${id},missing-id-000`);
  ok(summaries.status === 200 && summaries.data.lists.length === 1 && summaries.data.lists[0].confirmedCount === 0, 'summaries return saved lists');

  const dupCap = await api('/api/lists', { method: 'POST', body: { title: 'Bad cap', capacity: 0 } });
  ok(dupCap.status === 400, 'capacity below 1 is rejected');
  const floatCap = await api('/api/lists', { method: 'POST', body: { title: 'Bad cap', capacity: 2.5 } });
  ok(floatCap.status === 400, 'fractional capacity is rejected');
  const shortTitle = await api('/api/lists', { method: 'POST', body: { title: 'x' } });
  ok(shortTitle.status === 400, 'too-short title is rejected');

  // --- Many different people join at the same moment ---
  console.log('Concurrent joins');
  const joiners = Array.from({ length: 12 }, (_, index) => ({
    name: `Person ${String(index + 1).padStart(2, '0')}`,
    token: key(),
  }));
  const responses = await Promise.all(joiners.map((person) => join(id, person.name, person.token)));
  ok(responses.every((res) => res.status === 201), 'all 12 simultaneous joins succeed');
  const joined = await getList(id);
  const { confirmed, waitlisted } = split(joined.data.entries);
  ok(confirmed.length === 3, 'exactly 3 people are confirmed at a capacity of 3');
  ok(waitlisted.length === 9, 'the other 9 people go to the waitlist');
  ok(joined.data.entries.length === 12, 'no entry is lost under concurrent joins');
  ok(new Set(joined.data.entries.map((entry) => entry.id)).size === 12, 'every participant has a distinct id');
  const responseStatuses = responses.map((res) => res.data.viewer.participant.status);
  ok(responseStatuses.filter((status) => status === 'confirmed').length === 3, 'join replies agree with final statuses');
  ok(joined.data.list.confirmedCount === 3 && joined.data.list.waitlistedCount === 9, 'stored counts match the roster');
  const firstWaitlistedBeforeLeave = waitlisted[0].name;
  const firstConfirmed = confirmed[0];
  // requests[index] belongs to joiners[index], so response ids map back to tokens.
  const tokenByParticipantId = new Map();
  responses.forEach((res, index) => tokenByParticipantId.set(res.data.viewer.participant.id, joiners[index].token));

  // --- Same person submits many requests at once ---
  console.log('Duplicate protection');
  const dedupe = await createList({ title: 'Double tap test', capacity: 2 });
  const dedupeToken = key();
  const duplicateCalls = await Promise.all(
    Array.from({ length: 8 }, () => join(dedupe.list.id, 'Dana Double', dedupeToken)),
  );
  ok(duplicateCalls.every((res) => res.status === 200 || res.status === 201), 'duplicate submissions all return a usable reply');
  ok(duplicateCalls.filter((res) => res.status === 201).length === 1, 'only one duplicate submission creates an entry');
  const dupeList = await getList(dedupe.list.id);
  ok(dupeList.data.entries.length === 1, '8 simultaneous identical requests leave exactly one entry');
  ok(dupeList.data.entries[0].status === 'confirmed', 'the single entry holds one confirmed spot');
  const dedupeView = await getList(dedupe.list.id, { participantKey: dedupeToken });
  ok(dedupeView.data.viewer.participant?.name === 'Dana Double', 'the owner of the entry sees their own status');
  const again = await join(dedupe.list.id, 'Someone Else', dedupeToken);
  ok(again.status === 200 && again.data.alreadyJoined === true, 'joining again is idempotent');
  ok((await getList(dedupe.list.id)).data.entries.length === 1, 'joining again does not add a second entry');
  ok((await getList(dedupe.list.id)).data.entries[0].name === 'Dana Double', 'duplicate join does not overwrite the saved name');

  // --- Ownership checks ---
  console.log('Ownership checks');
  const ownerToken = key();
  const otherToken = key();
  ok((await join(dedupe.list.id, 'Owner Person', ownerToken)).status === 201, 'second person joins normally');
  ok((await join(dedupe.list.id, 'Other Person', otherToken)).status === 201, 'third person joins the waitlist');
  const wrongRename = await api(`/api/lists/${dedupe.list.id}/me`, {
    method: 'PATCH',
    body: { name: 'Hijacked' },
    headers: { 'X-Participant-Key': key() },
  });
  ok(wrongRename.status === 403, 'a different participant key cannot rename an entry');
  const wrongLeave = await api(`/api/lists/${dedupe.list.id}/me`, {
    method: 'DELETE',
    headers: { 'X-Participant-Key': key() },
  });
  ok(wrongLeave.status === 403, 'a different participant key cannot remove an entry');
  const renameMissing = await api(`/api/lists/${dedupe.list.id}/me`, {
    method: 'PATCH',
    body: { name: 'Hijacked' },
  });
  ok(renameMissing.status === 403, 'a request with no participant key cannot rename an entry');
  ok((await getList(dedupe.list.id)).data.entries.find((entry) => entry.name === 'Owner Person').name === 'Owner Person', 'failed hijack attempts did not change names');
  const ownRename = await api(`/api/lists/${dedupe.list.id}/me`, {
    method: 'PATCH',
    body: { name: 'Dana Renamed' },
    headers: { 'X-Participant-Key': dedupeToken },
  });
  ok(ownRename.status === 200 && ownRename.data.viewer.participant.name === 'Dana Renamed', 'a participant can rename their own entry');
  ok(ownRename.data.entries.find((entry) => entry.id === ownRename.data.viewer.participant.id).name === 'Dana Renamed', 'the renamed entry is updated for everyone');
  const nonOwnerPatch = await api(`/api/lists/${dedupe.list.id}`, {
    method: 'PATCH',
    body: { title: 'Not mine', description: '', capacity: 2 },
    headers: { 'X-Owner-Key': key() },
  });
  ok(nonOwnerPatch.status === 403, 'a non-organizer cannot edit list settings');
  const nonOwnerRemove = await api(`/api/lists/${dedupe.list.id}/participants/${dupeList.data.entries[0].id}`, {
    method: 'DELETE',
    headers: { 'X-Owner-Key': key() },
  });
  ok(nonOwnerRemove.status === 403, 'a non-organizer cannot remove someone else');
  const badOrigin = await api(`/api/lists/${dedupe.list.id}/join`, {
    method: 'POST',
    origin: 'https://evil.example',
    body: { name: 'Cross Site', participantKey: key() },
  });
  ok(badOrigin.status === 403, 'a cross-origin join is rejected');
  ok((await getList(dedupe.list.id)).data.entries.length === 3, 'rejected requests leave the roster unchanged');

  // --- Realtime ---
  console.log('Realtime');
  const ticket = await api('/api/realtime/ticket', {
    method: 'POST',
    body: { room: `list:${id}` },
  });
  ok(ticket.status === 200 && typeof ticket.data.websocketUrl === 'string', 'ticket endpoint issues a realtime ticket for an existing list');
  const crossOriginTicket = await api('/api/realtime/ticket', {
    method: 'POST',
    body: { room: `list:${id}` },
    origin: 'https://evil.example',
  });
  ok(crossOriginTicket.status === 403, 'ticket endpoint rejects another origin');
  const missingRoom = await api('/api/realtime/ticket', {
    method: 'POST',
    body: { room: 'list:missing-id-000' },
  });
  ok(missingRoom.status === 404, 'ticket endpoint refuses a room for a missing list');
  const extraField = await api('/api/realtime/ticket', {
    method: 'POST',
    body: { room: `list:${id}`, publish: true },
  });
  ok(extraField.status === 400, 'ticket endpoint ignores attempts to request publish rights');
  const { socket } = await openRealtime(ticket.data);
  ok(true, 'websocket opens and becomes ready');
  const broadcastPromise = waitForBroadcast(socket, 'list-changed');
  const liveJoin = await join(id, 'Live Watcher', key());
  ok(liveJoin.status === 201, 'a join happens while another client is connected');
  const broadcast = await broadcastPromise;
  ok(broadcast.data.listId === id, 'connected clients receive the list-changed event for the right list');
  ok(broadcast.data.revision === liveJoin.data.list.revision, 'broadcast carries the new revision');
  ok(broadcast.userId === null, 'broadcast is server-authored, not client-authored');
  socket.close();

  // --- Leaving promotes the first waitlisted person ---
  console.log('Leave and automatic promotion');
  const beforeLeave = (await getList(id)).data;
  const beforeSplit = split(beforeLeave.entries);
  const leavingConfirmed = beforeSplit.confirmed[0];
  const nextWaiting = beforeSplit.waitlisted[0];
  const leaveToken = tokenByParticipantId.get(leavingConfirmed.id);
  ok(Boolean(leaveToken), 'test knows the leaving participant key');
  const left = await api(`/api/lists/${id}/me`, { method: 'DELETE', headers: { 'X-Participant-Key': leaveToken } });
  ok(left.status === 200 && left.data.viewer.participant === null, 'participant can leave and loses access to their entry');
  const afterLeave = split(left.data.entries);
  ok(afterLeave.confirmed.length === 3, 'confirmed count stays at capacity after a confirmed person leaves');
  ok(!afterLeave.confirmed.some((entry) => entry.id === leavingConfirmed.id), 'the person who left is removed');
  const promoted = afterLeave.confirmed.find((entry) => entry.id === nextWaiting.id);
  ok(Boolean(promoted), 'the first waitlisted person is promoted automatically');
  ok(promoted.promotedAt !== null, 'promotion time is recorded');
  ok(afterLeave.waitlisted.length === beforeSplit.waitlisted.length - 1, 'waitlist shrinks by one');
  ok(afterLeave.waitlisted[0].id === beforeSplit.waitlisted[1].id, 'waitlist order stays first come, first served');
  ok(left.data.list.revision === beforeLeave.list.revision + 1, 'revision advances exactly once for the leave and promotion');
  const staleLeave = await api(`/api/lists/${id}/me`, { method: 'DELETE', headers: { 'X-Participant-Key': leaveToken } });
  ok(staleLeave.status === 403, 'leaving twice does not remove a second person');

  // --- Organizer removal promotes the next person ---
  console.log('Organizer removal');
  const beforeRemove = split((await getList(id)).data.entries);
  const removed = beforeRemove.confirmed[0];
  const nextInLine = beforeRemove.waitlisted[0];
  const removeRes = await api(`/api/lists/${id}/participants/${removed.id}`, {
    method: 'DELETE',
    headers: { 'X-Owner-Key': capped.ownerKey },
  });
  ok(removeRes.status === 200, 'organizer can remove an entry');
  const afterRemove = split(removeRes.data.entries);
  ok(afterRemove.confirmed.length === 3, 'capacity is still exact after organizer removal');
  ok(afterRemove.confirmed.some((entry) => entry.id === nextInLine.id), 'organizer removal promotes the first waitlisted person');
  ok(!afterRemove.waitlisted.some((entry) => entry.id === nextInLine.id), 'promoted person leaves the waitlist');

  // --- Capacity edits and automatic promotion ---
  console.log('Capacity edits');
  const beforeEdit = (await getList(id)).data;
  const tooLow = await api(`/api/lists/${id}`, {
    method: 'PATCH',
    body: { title: beforeEdit.list.title, description: beforeEdit.list.description, capacity: 2 },
    headers: { 'X-Owner-Key': capped.ownerKey },
  });
  ok(tooLow.status === 409 && tooLow.data.code === 'BELOW_CONFIRMED' && tooLow.data.minCapacity === 3, 'cannot lower capacity below confirmed count');
  ok((await getList(id)).data.entries.filter((entry) => entry.status === 'confirmed').length === 3, 'failed capacity edit changes nothing');
  const beforeRaise = split(beforeEdit.entries);
  const raise = await api(`/api/lists/${id}`, {
    method: 'PATCH',
    body: { title: 'Concurrency picnic — bigger table', description: 'Bring a plate', capacity: 5 },
    headers: { 'X-Owner-Key': capped.ownerKey },
  });
  ok(raise.status === 200 && raise.data.list.capacity === 5, 'organizer can raise the limit');
  const afterRaise = split(raise.data.entries);
  ok(afterRaise.confirmed.length === 5, 'raising the limit by 2 promotes 2 people');
  ok(afterRaise.waitlisted.length === beforeRaise.waitlisted.length - 2, 'the 2 promoted people leave the waitlist');
  ok(afterRaise.confirmed.slice(-2).map((entry) => entry.id).join(',') === beforeRaise.waitlisted.slice(0, 2).map((entry) => entry.id).join(','), 'the 2 earliest waitlisted people are promoted in order');
  ok(raise.data.list.title === 'Concurrency picnic — bigger table', 'organizer can edit the title');
  const unlimited = await api(`/api/lists/${id}`, {
    method: 'PATCH',
    body: { title: 'Concurrency picnic — open table', description: '', capacity: null },
    headers: { 'X-Owner-Key': capped.ownerKey },
  });
  ok(unlimited.status === 200 && unlimited.data.list.capacity === null, 'organizer can remove the limit');
  const afterUnlimited = split(unlimited.data.entries);
  ok(afterUnlimited.waitlisted.length === 0, 'removing the limit confirms everyone waiting');
  const afterUnlimitedAll = await getList(id);
  ok(afterUnlimited.confirmed.length === 11, 'all 11 remaining people are confirmed after removing the limit');
  ok(afterUnlimitedAll.data.entries.length === 11, 'no entry was lost across leave, removal, and capacity edits');
  ok(afterUnlimitedAll.data.entries.every((entry) => entry.status === 'confirmed'), 'no one remains waitlisted without a limit');
  const tooLowAgain = await api(`/api/lists/${id}`, {
    method: 'PATCH',
    body: { title: 'Open table', description: '', capacity: 1 },
    headers: { 'X-Owner-Key': capped.ownerKey },
  });
  ok(tooLowAgain.status === 409 && tooLowAgain.data.minCapacity === afterUnlimitedAll.data.entries.length, 'cannot add a limit below the new confirmed count');

  // --- Unlimited list from the start ---
  const open = await createList({ title: 'Open studio', capacity: null });
  const openJoins = await Promise.all(Array.from({ length: 4 }, (_, index) => join(open.list.id, `Open ${index + 1}`, key())));
  ok(openJoins.every((res) => res.status === 201), 'joins to an unlimited list succeed');
  const openView = await getList(open.list.id);
  ok(openView.data.entries.length === 4 && openView.data.entries.every((entry) => entry.status === 'confirmed'), 'everyone is confirmed on an unlimited list');
  ok(openView.data.list.waitlistedCount === 0, 'an unlimited list has no waitlist');

  console.log(`\nAll ${passed} checks passed.`);
}

main().catch((error) => {
  console.error(`\n${error.stack ?? error}`);
  process.exit(1);
});
