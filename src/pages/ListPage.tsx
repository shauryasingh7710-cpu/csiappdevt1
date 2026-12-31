import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ApiError,
  errorMessage,
  getList,
  joinList,
  leaveList,
  removeEntry,
  renameMyEntry,
  shareUrlFor,
  updateList,
} from '../api';
import type { CreateListInput, ListInfo, ListView, ParticipantEntry } from '../types';
import {
  addJoinedList,
  getOwnedKey,
  getParticipantKey,
  hasJoinedList,
  removeJoinedList,
} from '../storage';
import {
  copyText,
  downloadCsv,
  downloadPdf,
  downloadWhatsApp,
  whatsappText,
  type ExportData,
} from '../export';
import { connectRealtime, type RealtimeStatus } from '../../freebuff-realtime/browser.js';
import { Link } from '../router';
import { Modal } from '../components/Modal';
import {
  ArrowLeft,
  ArrowRight,
  BoltIcon,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  PencilIcon,
  ShareIcon,
  TrashIcon,
  UsersIcon,
} from '../components/Icons';

type ModalState =
  | { type: 'leave' }
  | { type: 'remove'; entry: ParticipantEntry }
  | { type: 'edit' }
  | null;

type ToastState = { message: string; tone: 'ok' | 'info' | 'error' };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => Array.from(part)[0] ?? '');
  return (letters.join('') || '?').toUpperCase();
}

function toneFor(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash % 5;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

function Skeleton() {
  return (
    <div className="list-skeleton" aria-label="Loading list" aria-busy="true">
      <div className="skeleton skeleton-line skeleton-short" />
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-line skeleton-mid" />
      <div className="skeleton skeleton-card" />
      <div className="skeleton-grid">
        <div className="skeleton skeleton-panel" />
        <div className="skeleton skeleton-panel" />
      </div>
    </div>
  );
}

function RosterRow({
  entry,
  position,
  isMe,
  isOwner,
  isFirstWaiting,
  onRemove,
}: {
  entry: ParticipantEntry;
  position: number;
  isMe: boolean;
  isOwner: boolean;
  isFirstWaiting: boolean;
  onRemove: (entry: ParticipantEntry) => void;
}) {
  const nextUp = entry.status === 'waitlisted' && isFirstWaiting;
  return (
    <div className={`roster-row ${isMe ? 'is-me' : ''} ${nextUp ? 'is-next' : ''}`}>
      <span className={`roster-num ${entry.status === 'waitlisted' ? 'wait-num' : ''}`}>{position}</span>
      <span className="avatar" data-tone={toneFor(entry.name)} aria-hidden="true">
        {initials(entry.name)}
      </span>
      <div className="roster-name">
        <span>{entry.name}</span>
        <span className="row-tags">
          {isMe && <em className="you-tag">You</em>}
          {nextUp && <em className="next-tag">Next up</em>}
        </span>
      </div>
      {isOwner && (
        <button
          type="button"
          className="remove-button"
          onClick={() => onRemove(entry)}
          aria-label={`Remove ${entry.name}${entry.status === 'confirmed' ? ' from confirmed list' : ' from waitlist'}`}
          title="Remove entry"
        >
          <TrashIcon size={16} />
        </button>
      )}
    </div>
  );
}

function EditListForm({
  list,
  onSave,
  onCancel,
}: {
  list: ListInfo;
  onSave: (input: CreateListInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(list.title);
  const [description, setDescription] = useState(list.description);
  const [limitMode, setLimitMode] = useState<'unlimited' | 'limited'>(list.capacity === null ? 'unlimited' : 'limited');
  const [capacityText, setCapacityText] = useState(list.capacity === null ? '10' : String(list.capacity));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const savingRef = useRef(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (savingRef.current) return;
    setError('');
    const cleanTitle = title.replace(/\s+/g, ' ').trim();
    const cleanDescription = description.replace(/\s+/g, ' ').trim();
    if (Array.from(cleanTitle).length < 2) {
      setError('Add a title with at least 2 characters.');
      return;
    }
    let capacity: number | null = null;
    if (limitMode === 'limited') {
      const parsed = Number(capacityText);
      if (!capacityText.trim() || !Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
        setError('Enter a whole-number slot limit from 1 to 10,000, or choose No limit.');
        return;
      }
      if (parsed < list.confirmedCount) {
        setError(`You already have ${list.confirmedCount} confirmed ${plural(list.confirmedCount, 'person', 'people')}. The limit cannot go lower than that.`);
        return;
      }
      capacity = parsed;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      await onSave({ title: cleanTitle, description: cleanDescription, capacity });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form className="modal-form" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <div className="field-label-row">
          <label htmlFor="edit-title">List title</label>
          <span className="field-count">{Array.from(title).length}/80</span>
        </div>
        <input
          id="edit-title"
          className="input"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={80}
          autoComplete="off"
          autoFocus
          required
        />
      </div>
      <div className="field">
        <div className="field-label-row">
          <label htmlFor="edit-description">
            Note <span className="optional">optional</span>
          </label>
          <span className="field-count">{Array.from(description).length}/280</span>
        </div>
        <textarea
          id="edit-description"
          className="input textarea"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={280}
          rows={3}
        />
      </div>
      <fieldset className="field limit-field">
        <legend>Slot limit</legend>
        <div className="segmented" role="group" aria-label="Slot limit type">
          <button
            type="button"
            className={limitMode === 'unlimited' ? 'active' : ''}
            aria-pressed={limitMode === 'unlimited'}
            onClick={() => setLimitMode('unlimited')}
          >
            No limit
          </button>
          <button
            type="button"
            className={limitMode === 'limited' ? 'active' : ''}
            aria-pressed={limitMode === 'limited'}
            onClick={() => {
              setLimitMode('limited');
              if (!capacityText.trim()) setCapacityText(String(Math.max(10, list.confirmedCount)));
            }}
          >
            Set a limit
          </button>
        </div>
        {limitMode === 'limited' ? (
          <div className="limit-input-row">
            <div className="number-wrap">
              <input
                id="edit-capacity"
                className="input"
                type="number"
                inputMode="numeric"
                min={Math.max(1, list.confirmedCount)}
                max={10000}
                step={1}
                value={capacityText}
                onChange={(event) => setCapacityText(event.target.value)}
                aria-label="Number of confirmed spots"
              />
              <span>confirmed spots</span>
            </div>
            <p>
              {list.confirmedCount > 0
                ? `At least ${list.confirmedCount} ${plural(list.confirmedCount, 'spot is', 'spots are')} needed for the confirmed ${plural(list.confirmedCount, 'person', 'people')}.`
                : 'Extra people join the waitlist in order.'}
            </p>
          </div>
        ) : (
          <p className="limit-help">No cap. Everyone who joins is confirmed.</p>
        )}
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button button-ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="button button-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}

function connectionLabel(status: RealtimeStatus): string {
  switch (status) {
    case 'connected':
      return 'Live';
    case 'connecting':
      return 'Connecting…';
    case 'disconnected':
      return 'Reconnecting…';
    case 'unauthorized':
      return 'Read only';
    default:
      return 'Offline';
  }
}

export function ListPage({ id }: { id: string }) {
  const [data, setData] = useState<ListView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connection, setConnection] = useState<RealtimeStatus>('connecting');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [modal, setModal] = useState<ModalState>(null);

  const [joinName, setJoinName] = useState('');
  const [joinError, setJoinError] = useState('');
  const [editName, setEditName] = useState('');
  const [editError, setEditError] = useState('');
  const [action, setAction] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  const actionRef = useRef(false);
  const seqRef = useRef(0);
  const revisionRef = useRef(-1);
  const hadSelfRef = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 4600);
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(toastTimer.current);
  }, []);

  const closeModal = useCallback(() => setModal(null), []);

  const refresh = useCallback(
    async (mode: 'initial' | 'sync' | 'remote') => {
      const seq = ++seqRef.current;
      try {
        const view = await getList(id, {
          ownerKey: getOwnedKey(id),
          participantKey: getParticipantKey(false),
        });
        if (seq !== seqRef.current) return;
        const previousRevision = revisionRef.current;
        const hadSelf = hadSelfRef.current;
        revisionRef.current = view.list.revision;
        hadSelfRef.current = Boolean(view.viewer.participant);
        setData(view);
        setLoadError(null);

        if (view.viewer.participant) {
          addJoinedList({ id, title: view.list.title, status: view.viewer.participant.status });
        } else if (hasJoinedList(id)) {
          removeJoinedList(id);
        }

        if (hadSelf && !view.viewer.participant) {
          showToast('Your entry is no longer on this list.', 'info');
        } else if (mode === 'remote' && previousRevision >= 0 && view.list.revision > previousRevision) {
          showToast('List updated live', 'info');
        }
      } catch (error) {
        if (seq !== seqRef.current) return;
        if (error instanceof ApiError && error.status === 404) {
          setLoadError('notfound');
          setData(null);
        } else if (mode === 'initial') {
          setLoadError(errorMessage(error));
        }
      }
    },
    [id, showToast],
  );

  useEffect(() => {
    setLoading(true);
    setData(null);
    setLoadError(null);
    setJoinError('');
    setEditError('');
    setModal(null);
    revisionRef.current = -1;
    hadSelfRef.current = false;
    seqRef.current += 1;
    let active = true;
    refresh('initial').finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [id, refresh]);

  useEffect(() => {
    if (loadError === 'notfound') return;
    let stopped = false;
    setConnection('connecting');
    const connectionSocket = connectRealtime({
      room: `list:${id}`,
      onStatus(status) {
        if (!stopped) setConnection(status);
      },
      onMessage(message) {
        if (stopped) return;
        if (message.type === 'ready') {
          void refresh('sync');
          return;
        }
        if (message.type === 'broadcast' && message.event === 'list-changed') {
          const revision = Number((message.data as { revision?: unknown } | null)?.revision);
          if (!Number.isFinite(revision) || revision > revisionRef.current) void refresh('remote');
        }
      },
    });
    return () => {
      stopped = true;
      connectionSocket.close();
    };
  }, [id, loadError, refresh]);

  const applyView = useCallback(
    (view: ListView) => {
      if (view.list.revision < revisionRef.current) return;
      seqRef.current += 1;
      revisionRef.current = view.list.revision;
      hadSelfRef.current = Boolean(view.viewer.participant);
      setData(view);
      setLoadError(null);
      if (view.viewer.participant) {
        addJoinedList({ id, title: view.list.title, status: view.viewer.participant.status });
      } else if (hasJoinedList(id)) {
        removeJoinedList(id);
      }
    },
    [id],
  );

  const participant = data?.viewer.participant ?? null;
  const participantId = participant?.id ?? null;
  const participantName = participant?.name ?? null;

  useEffect(() => {
    if (participantId) {
      setEditName(participantName ?? '');
      setEditError('');
    }
  }, [participantId, participantName]);

  const handleJoin = async (event: FormEvent) => {
    event.preventDefault();
    if (actionRef.current) return;
    setJoinError('');
    const name = joinName.replace(/\s+/g, ' ').trim();
    if (!name) {
      setJoinError('Enter your name.');
      return;
    }
    if (Array.from(name).length > 50) {
      setJoinError('Keep your name under 50 characters.');
      return;
    }
    actionRef.current = true;
    setAction('join');
    try {
      const key = getParticipantKey(true);
      if (!key) throw new Error('Your browser blocked local storage. Allow site data and reload.');
      const result = await joinList(id, name, key, getOwnedKey(id));
      applyView(result);
      setJoinName('');
      const me = result.viewer.participant;
      if (result.alreadyJoined) {
        showToast("You're already on this list. We did not add a second entry.", 'info');
      } else if (me?.status === 'confirmed') {
        showToast(`You're in! Spot #${me.position} is yours.`, 'ok');
      } else if (me) {
        showToast(`You're on the waitlist at #${me.position}. We'll move you up automatically.`, 'ok');
      }
    } catch (error) {
      setJoinError(errorMessage(error));
    } finally {
      actionRef.current = false;
      setAction(null);
    }
  };

  const handleRename = async (event: FormEvent) => {
    event.preventDefault();
    if (actionRef.current || !participant) return;
    setEditError('');
    const name = editName.replace(/\s+/g, ' ').trim();
    if (!name) {
      setEditError('Enter your name.');
      return;
    }
    if (Array.from(name).length > 50) {
      setEditError('Keep your name under 50 characters.');
      return;
    }
    if (name === participant.name) {
      setEditName(participant.name);
      return;
    }
    actionRef.current = true;
    setAction('rename');
    try {
      const key = getParticipantKey(false);
      if (!key) throw new Error('Your participant key is missing. Reload the page.');
      const view = await renameMyEntry(id, name, key, getOwnedKey(id));
      applyView(view);
      showToast('Your name is updated for everyone.', 'ok');
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setEditError('This entry is no longer yours to change. Reload the page.');
        void refresh('sync');
      } else {
        setEditError(errorMessage(error));
      }
    } finally {
      actionRef.current = false;
      setAction(null);
    }
  };

  const handleLeave = async () => {
    if (actionRef.current || !participant) return;
    actionRef.current = true;
    setAction('leave');
    try {
      const key = getParticipantKey(false);
      if (!key) throw new Error('Your participant key is missing. Reload the page.');
      const waitlistCount = data?.entries.filter((entry) => entry.status === 'waitlisted').length ?? 0;
      const view = await leaveList(id, key, getOwnedKey(id));
      applyView(view);
      setModal(null);
      if (participant.status === 'confirmed' && waitlistCount > 0) {
        showToast('You left the list. Your spot went to the next person waiting.', 'ok');
      } else {
        showToast('You left the list.', 'ok');
      }
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      actionRef.current = false;
      setAction(null);
    }
  };

  const handleRemove = async (entry: ParticipantEntry) => {
    if (actionRef.current) return;
    const ownerKey = getOwnedKey(id);
    if (!ownerKey) {
      showToast('Only the organizer can remove entries.', 'error');
      return;
    }
    actionRef.current = true;
    setAction('remove');
    try {
      const waitlistCount = data?.entries.filter((item) => item.status === 'waitlisted').length ?? 0;
      const view = await removeEntry(id, entry.id, ownerKey, getParticipantKey(false));
      applyView(view);
      setModal(null);
      if (entry.status === 'confirmed' && waitlistCount > 0) {
        showToast('Entry removed. The next person on the waitlist moved up.', 'ok');
      } else {
        showToast('Entry removed.', 'ok');
      }
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      actionRef.current = false;
      setAction(null);
    }
  };

  const handleUpdateList = async (input: CreateListInput) => {
    if (actionRef.current) throw new Error('Another change is still saving. Try again in a moment.');
    const ownerKey = getOwnedKey(id);
    if (!ownerKey) throw new Error('Organizer access is missing on this device.');
    actionRef.current = true;
    setAction('update');
    try {
      const beforeWaitlisted = data?.list.waitlistedCount ?? 0;
      const view = await updateList(id, ownerKey, input, getParticipantKey(false));
      const promoted = Math.max(0, beforeWaitlisted - view.list.waitlistedCount);
      applyView(view);
      setModal(null);
      if (promoted > 0) {
        showToast(`List updated. ${promoted} ${plural(promoted, 'waitlisted person', 'waitlisted people')} moved into open ${plural(promoted, 'spot')}.`, 'ok');
      } else {
        showToast('List updated.', 'ok');
      }
    } finally {
      actionRef.current = false;
      setAction(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="container list-container">
        <Skeleton />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="container list-container">
        <div className="state-card">
          <span className="state-icon">
            <UsersIcon size={30} />
          </span>
          {loadError === 'notfound' ? (
            <>
              <p className="eyebrow">Nothing here</p>
              <h1>This list does not exist.</h1>
              <p>The link may be wrong, or the list is no longer available. Check the link and try again.</p>
            </>
          ) : (
            <>
              <p className="eyebrow">Connection problem</p>
              <h1>We could not load this list.</h1>
              <p>{loadError ?? 'Check your connection and try again.'}</p>
            </>
          )}
          <div className="state-actions">
            <Link to="/" className="button button-primary">
              Make your own list
              <ArrowRight />
            </Link>
            {loadError !== 'notfound' && (
              <button
                type="button"
                className="button button-ghost"
                onClick={() => {
                  setLoading(true);
                  setLoadError(null);
                  void refresh('initial').finally(() => setLoading(false));
                }}
              >
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const { list, entries, viewer } = data;
  const isOwner = viewer.isOwner;
  const confirmed = entries.filter((entry) => entry.status === 'confirmed');
  const waitlisted = entries.filter((entry) => entry.status === 'waitlisted');
  const capacityReached = list.capacity !== null && confirmed.length >= list.capacity;
  const spotsLeft = list.capacity === null ? null : Math.max(0, list.capacity - confirmed.length);
  const progress = list.capacity === null ? 100 : Math.min(100, Math.round((confirmed.length / list.capacity) * 100));
  const link = shareUrlFor(id);
  const exportData: ExportData = { list, entries, link };
  const ownerKey = getOwnedKey(id);
  const busy = action !== null;

  const copyWhatsApp = async () => {
    const ok = await copyText(whatsappText(exportData));
    showToast(ok ? 'WhatsApp text copied. Paste it into any chat.' : 'Could not copy. Use Download .txt instead.', ok ? 'ok' : 'error');
  };

  const shareOnWhatsApp = () => {
    const text = `${list.title} — add your name here: ${link}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const downloadText = () => {
    downloadWhatsApp(exportData);
    showToast('WhatsApp-ready text downloaded.', 'ok');
  };

  const downloadSheet = () => {
    downloadCsv(exportData);
    showToast('CSV spreadsheet downloaded.', 'ok');
  };

  const downloadPdfFile = async () => {
    if (exporting) return;
    setExporting('pdf');
    try {
      await downloadPdf(exportData);
      showToast('PDF downloaded.', 'ok');
    } catch {
      showToast('Could not make the PDF. Please try again.', 'error');
    } finally {
      setExporting(null);
    }
  };

  const confirmedHeadline =
    participant?.status === 'confirmed'
      ? list.capacity === null
        ? `You hold spot #${participant.position}.`
        : `You hold spot #${participant.position} of ${list.capacity}.`
      : '';
  const waitlistHeadline =
    participant?.status === 'waitlisted'
      ? participant.position === 1
        ? "You're next in line. If a spot opens, it is yours automatically."
        : `You're #${participant.position} in line. If a spot opens, you move up automatically.`
      : '';

  return (
    <div className="container list-container">
      <div className="list-topline">
        <Link to="/" className="back-link">
          <ArrowLeft size={16} />
          All lists
        </Link>
        <span className="topline-note">
          {isOwner ? 'Organizer tools are saved in this browser.' : 'No account needed. Your entry is tied to this browser.'}
        </span>
      </div>

      <header className="list-header">
        <div className="list-title-wrap">
          <div className="list-badges">
            <span className="live-pill" data-status={connection}>
              <i />
              {connectionLabel(connection)}
            </span>
            {isOwner && <span className="role-chip role-organizer">You organize this</span>}
            {participant && (
              <span className={`role-chip ${participant.status === 'confirmed' ? 'role-joined' : 'role-waiting'}`}>
                {participant.status === 'confirmed' ? 'You are confirmed' : 'You are waitlisted'}
              </span>
            )}
          </div>
          <h1>{list.title}</h1>
          {list.description && <p className="list-desc">{list.description}</p>}
        </div>

        <div className="capacity-card">
          {list.capacity === null ? (
            <>
              <p className="eyebrow">Confirmed</p>
              <div className="capacity-number">
                <strong>{confirmed.length}</strong>
                <span>{plural(confirmed.length, 'person')}</span>
              </div>
              <div className="progress" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </div>
              <p className="capacity-foot">No limit. Everyone who joins is confirmed.</p>
            </>
          ) : (
            <>
              <p className="eyebrow">Confirmed</p>
              <div className="capacity-number">
                <strong>{confirmed.length}</strong>
                <span>of {list.capacity} {plural(list.capacity, 'spot')}</span>
              </div>
              <div
                className="progress"
                role="progressbar"
                aria-label="Confirmed spots filled"
                aria-valuemin={0}
                aria-valuemax={list.capacity}
                aria-valuenow={confirmed.length}
              >
                <span style={{ width: `${progress}%` }} className={capacityReached ? 'progress-full' : ''} />
              </div>
              <p className={`capacity-foot ${capacityReached ? 'is-full' : ''}`}>
                {spotsLeft && spotsLeft > 0
                  ? `${spotsLeft} ${plural(spotsLeft, 'spot')} left`
                  : `Full${waitlisted.length > 0 ? ` · ${waitlisted.length} on the waitlist` : ' · Waitlist is empty'}`}
              </p>
            </>
          )}
        </div>
      </header>

      <section className="share-card" aria-label="Share this list">
        <span className="share-mark">
          <ShareIcon size={20} />
        </span>
        <div className="share-main">
          <label htmlFor="share-link">Share this list</label>
          <div className="share-link-row">
            <input
              id="share-link"
              type="text"
              value={link}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
              aria-label="Shareable list link"
            />
            <button
              type="button"
              className="button button-ink button-small"
              onClick={async () => {
                const ok = await copyText(link);
                showToast(ok ? 'Link copied. Send it anywhere.' : 'Could not copy the link. Select it and copy instead.', ok ? 'ok' : 'error');
              }}
            >
              <CopyIcon size={16} />
              Copy link
            </button>
          </div>
        </div>
        <button type="button" className="button button-whatsapp" onClick={shareOnWhatsApp}>
          <ChatIcon size={17} />
          Share on WhatsApp
        </button>
      </section>

      {isOwner && ownerKey && (
        <section className="owner-panel" aria-label="Organizer tools">
          <div className="owner-intro">
            <span className="owner-mark">
              <PencilIcon size={19} />
            </span>
            <div>
              <h2>Organizer tools</h2>
              <p>Edit the list or export the roster. Only you can see this panel.</p>
            </div>
          </div>
          <div className="owner-actions">
            <button type="button" className="button button-outline button-small" onClick={() => setModal({ type: 'edit' })}>
              <PencilIcon size={16} />
              Edit list
            </button>
            <div className="export-group" role="group" aria-label="Export list">
              <button type="button" className="export-button" onClick={copyWhatsApp}>
                <ChatIcon size={16} />
                Copy WhatsApp text
              </button>
              <button type="button" className="export-button" onClick={downloadText}>
                <DownloadIcon size={16} />
                TXT
              </button>
              <button type="button" className="export-button" onClick={downloadSheet}>
                <DownloadIcon size={16} />
                CSV
              </button>
              <button type="button" className="export-button" onClick={downloadPdfFile} disabled={exporting === 'pdf'}>
                <DownloadIcon size={16} />
                {exporting === 'pdf' ? 'Making PDF…' : 'PDF'}
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="list-grid">
        <div className="list-main">
          {participant ? (
            <section className={`action-card manage-card status-${participant.status}`} aria-label="Your entry">
              <div className="manage-top">
                <span className="status-emblem">
                  {participant.status === 'confirmed' ? <CheckIcon size={28} /> : <ClockIcon size={28} />}
                </span>
                <div>
                  <p className="eyebrow">{participant.status === 'confirmed' ? 'You are confirmed' : 'You are on the waitlist'}</p>
                  <h2>{participant.status === 'confirmed' ? 'You’re in!' : participant.position === 1 ? 'You’re next up.' : 'You’re in line.'}</h2>
                </div>
              </div>
              <p className="manage-lede">
                {participant.status === 'confirmed' ? confirmedHeadline : waitlistHeadline}
                {participant.status === 'confirmed' && ' Keep your name up to date so the organizer knows who is coming.'}
              </p>

              <form className="rename-form" onSubmit={handleRename} noValidate>
                <label htmlFor="your-name">Your name</label>
                <div className="rename-row">
                  <input
                    id="your-name"
                    className="input"
                    type="text"
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    maxLength={50}
                    autoComplete="name"
                    aria-describedby={editError ? 'edit-name-error' : undefined}
                  />
                  <button
                    type="submit"
                    className="button button-ink"
                    disabled={busy || editName.replace(/\s+/g, ' ').trim() === participant.name}
                  >
                    {action === 'rename' ? 'Saving…' : 'Save name'}
                  </button>
                </div>
                {editError && (
                  <p className="field-error" id="edit-name-error" role="alert">
                    {editError}
                  </p>
                )}
              </form>

              <div className="manage-foot">
                <p>Only you can change or remove this entry from this browser.</p>
                <button type="button" className="text-button danger-text" onClick={() => setModal({ type: 'leave' })} disabled={busy}>
                  Leave the list
                </button>
              </div>
            </section>
          ) : (
            <section className="action-card join-card" aria-label="Join this list">
              <p className="eyebrow">{capacityReached ? 'The list is full' : 'Save your spot'}</p>
              <h2>{capacityReached ? 'Join the waitlist' : 'Add your name.'}</h2>
              <p className="action-lede">
                {capacityReached
                  ? "All confirmed spots are taken right now. Join the waitlist and you'll move into the first spot that opens, automatically."
                  : "No account, no app. Add your name and you're on the list — everyone sees it right away."}
              </p>
              <form className="join-form" onSubmit={handleJoin} noValidate>
                <label htmlFor="join-name">Your name</label>
                <div className="join-row">
                  <input
                    id="join-name"
                    className="input input-large"
                    type="text"
                    placeholder="First and last name"
                    value={joinName}
                    onChange={(event) => setJoinName(event.target.value)}
                    maxLength={50}
                    autoComplete="name"
                    aria-describedby={joinError ? 'join-error' : undefined}
                  />
                  <button type="submit" className="button button-primary button-large" disabled={busy}>
                    {action === 'join' ? 'Joining…' : capacityReached ? 'Join waitlist' : 'Join the list'}
                    {action !== 'join' && <ArrowRight />}
                  </button>
                </div>
                {joinError && (
                  <p className="field-error" id="join-error" role="alert">
                    {joinError}
                  </p>
                )}
              </form>
              <p className="join-hint">
                <CheckIcon size={15} />
                <span>
                  You can edit your name or leave later on this device. The list updates live for everyone.
                </span>
              </p>
            </section>
          )}
        </div>

        <aside className="roster-card" aria-label="People on this list">
          <div className="roster-head">
            <div>
              <p className="eyebrow">Who&apos;s in</p>
              <h2>{confirmed.length} confirmed</h2>
            </div>
            <span className="roster-total">{entries.length} {plural(entries.length, 'person', 'people')} total</span>
          </div>

          {capacityReached && (
            <div className="full-note">
              <BoltIcon size={16} />
              <span>
                All spots are taken. New names join the waitlist, and open spots go to them automatically.
              </span>
            </div>
          )}

          <section className="roster-section" aria-label="Confirmed participants">
            <div className="roster-section-head">
              <h3>
                <span className="section-dot confirmed-dot" />
                Confirmed
              </h3>
              <span>{confirmed.length}{list.capacity !== null ? ` / ${list.capacity}` : ''}</span>
            </div>
            {confirmed.length === 0 ? (
              <div className="roster-empty">
                <span className="empty-orbit">
                  <UsersIcon size={24} />
                </span>
                <div>
                  <strong>No confirmed names yet.</strong>
                  <p>Be the first. Your name shows up here for everyone in real time.</p>
                </div>
              </div>
            ) : (
              <div className="roster-list">
                {confirmed.map((entry, index) => (
                  <RosterRow
                    key={entry.id}
                    entry={entry}
                    position={index + 1}
                    isMe={participant?.id === entry.id}
                    isOwner={isOwner}
                    isFirstWaiting={false}
                    onRemove={(target) => setModal({ type: 'remove', entry: target })}
                  />
                ))}
              </div>
            )}
          </section>

          {(waitlisted.length > 0 || capacityReached) && (
            <section className="roster-section waitlist-section" aria-label="Waitlist">
              <div className="roster-section-head">
                <h3>
                  <span className="section-dot waitlist-dot" />
                  Waitlist
                </h3>
                <span>{waitlisted.length}</span>
              </div>
              {waitlisted.length === 0 ? (
                <p className="waitlist-empty">No one is waiting yet. If someone leaves, their spot opens up.</p>
              ) : (
                <>
                  <div className="roster-list">
                    {waitlisted.map((entry, index) => (
                      <RosterRow
                        key={entry.id}
                        entry={entry}
                        position={index + 1}
                        isMe={participant?.id === entry.id}
                        isOwner={isOwner}
                        isFirstWaiting={index === 0}
                        onRemove={(target) => setModal({ type: 'remove', entry: target })}
                      />
                    ))}
                  </div>
                  <p className="waitlist-note">First come, first served. Open spots go to the top of this list automatically.</p>
                </>
              )}
            </section>
          )}
        </aside>
      </div>

      {modal?.type === 'leave' && participant && (
        <Modal title="Leave this list?" eyebrow="One moment" onClose={closeModal}>
          <p className="modal-copy">
            {participant.status === 'confirmed'
              ? waitlisted.length > 0
                ? `Your spot will go to ${waitlisted[0].name}, the first person on the waitlist.`
                : 'Your spot will open up for someone new. This cannot be undone.'
              : "You'll lose your place in line. You can join again, but you would go to the end of the waitlist."}
          </p>
          <div className="modal-actions">
            <button type="button" className="button button-ghost" onClick={closeModal} disabled={busy}>
              Stay on the list
            </button>
            <button type="button" className="button button-danger" onClick={handleLeave} disabled={busy}>
              {action === 'leave' ? 'Leaving…' : 'Leave the list'}
            </button>
          </div>
        </Modal>
      )}

      {modal?.type === 'remove' && (
        <Modal title={`Remove ${modal.entry.name}?`} eyebrow="Organizer action" onClose={closeModal}>
          <p className="modal-copy">
            {modal.entry.status === 'confirmed'
              ? waitlisted.length > 0
                ? `This removes their entry. Their spot will be offered to ${waitlisted[0].name}, the first person on the waitlist.`
                : 'This removes their entry and opens a spot on the list. This cannot be undone.'
              : 'This removes them from the waitlist. This cannot be undone.'}
          </p>
          <div className="modal-actions">
            <button type="button" className="button button-ghost" onClick={closeModal} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="button button-danger" onClick={() => handleRemove(modal.entry)} disabled={busy}>
              {action === 'remove' ? 'Removing…' : 'Remove entry'}
            </button>
          </div>
        </Modal>
      )}

      {modal?.type === 'edit' && (
        <Modal title="Edit list" eyebrow="Organizer tools" onClose={closeModal} width="medium">
          <EditListForm list={list} onSave={handleUpdateList} onCancel={closeModal} />
        </Modal>
      )}

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast && (
          <div className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
            <span className="toast-icon">
              {toast.tone === 'error' ? '!' : toast.tone === 'info' ? <BoltIcon size={15} /> : <CheckIcon size={16} />}
            </span>
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </div>
  );
}
