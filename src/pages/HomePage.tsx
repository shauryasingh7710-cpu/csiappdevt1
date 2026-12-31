import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, createList, errorMessage, getSummaries } from '../api';
import type { ListSummary } from '../types';
import {
  addOwnedList,
  getJoinedLists,
  getOwnedLists,
  removeJoinedList,
  removeOwnedList,
} from '../storage';
import { navigate } from '../router';
import { ArrowRight, ArrowUpRight, BoltIcon, ChatIcon, LinkIcon, UsersIcon } from '../components/Icons';

type DeviceCard = ListSummary & { owned: boolean; joined: boolean };

const PREVIEW_NAMES = ['Maya Patel', 'Jonas Weber', 'Aisha Bello', 'Leo Martins', 'Nina Park'];

function HeroPreview() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="art-orbit art-orbit-one" />
      <div className="art-orbit art-orbit-two" />

      <div className="art-card">
        <div className="art-card-head">
          <div>
            <p className="art-kicker">Sunday football</p>
            <h3>Pick-up squad</h3>
          </div>
          <span className="live-chip">
            <i />
            Live
          </span>
        </div>
        <div className="art-progress-meta">
          <span>8 of 12 spots taken</span>
          <strong>4 left</strong>
        </div>
        <div className="art-progress">
          <span />
        </div>
        <div className="art-rows">
          {PREVIEW_NAMES.map((name, index) => (
            <div className={`art-row ${index === 2 ? 'art-row-you' : ''}`} key={name}>
              <span className="art-num">{index + 1}</span>
              <span className="art-avatar" data-tone={index % 4}>
                {name
                  .split(' ')
                  .map((part) => part[0])
                  .join('')}
              </span>
              <span className="art-name">{name}</span>
              {index === 2 && <em>You</em>}
              <span className="art-check">✓</span>
            </div>
          ))}
          <div className="art-row art-row-faded">
            <span className="art-num">6</span>
            <span className="art-avatar" data-tone="2">
              SR
            </span>
            <span className="art-name">Sam Rivera</span>
            <span className="art-check">✓</span>
          </div>
        </div>
      </div>

      <div className="art-waitlist">
        <div className="art-waitlist-head">
          <span className="art-wait-dot" />
          Waitlist
          <span>3 waiting</span>
        </div>
        <div className="art-wait-row">
          <b>1</b> Priya Shah <span>next up</span>
        </div>
        <div className="art-wait-row">
          <b>2</b> Tom Fisher
        </div>
      </div>

      <div className="art-toast">
        <span className="art-toast-icon">
          <BoltIcon size={17} />
        </span>
        <div>
          <strong>A spot just opened</strong>
          <small>Priya moved up from the waitlist</small>
        </div>
      </div>

      <div className="art-sticker">
        <span>No account</span>
        <span>needed</span>
      </div>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    {
      number: '01',
      icon: <UsersIcon size={22} />,
      title: 'Make the list',
      text: 'Give it a name, add a note, and set a slot limit only if you need one.',
    },
    {
      number: '02',
      icon: <ChatIcon size={22} />,
      title: 'Drop the link',
      text: 'Share it in WhatsApp or any group chat. Friends add their name in seconds.',
    },
    {
      number: '03',
      icon: <BoltIcon size={22} />,
      title: 'Watch it stay right',
      text: 'Every phone updates live. When someone leaves, the next person on the waitlist moves up.',
    },
  ];

  return (
    <section className="how-section" id="how">
      <div className="container">
        <div className="section-heading">
          <p className="eyebrow">How it works</p>
          <h2>
            One link. <em>Everyone in step.</em>
          </h2>
          <p>No sign-ups for you to manage. No scrolling back through chat to find out who is coming.</p>
        </div>
        <div className="how-grid">
          {steps.map((step) => (
            <article className="how-card" key={step.number}>
              <div className="how-card-top">
                <span className="how-icon">{step.icon}</span>
                <span className="how-number">{step.number}</span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </article>
          ))}
        </div>
        <div className="how-strip">
          <div>
            <LinkIcon size={18} />
            <span>One link to share</span>
          </div>
          <div>
            <BoltIcon size={18} />
            <span>Changes appear live</span>
          </div>
          <div>
            <UsersIcon size={18} />
            <span>Waitlist moves up in order</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function HomePage() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [limitMode, setLimitMode] = useState<'unlimited' | 'limited'>('unlimited');
  const [capacityText, setCapacityText] = useState('10');
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);

  const [deviceCards, setDeviceCards] = useState<DeviceCard[]>([]);
  const [deviceStatus, setDeviceStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [deviceRetry, setDeviceRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const owned = getOwnedLists();
    const joined = getJoinedLists();
    const ids = [...new Set([...owned.map((item) => item.id), ...joined.map((item) => item.id)])];
    if (ids.length === 0) {
      setDeviceCards([]);
      setDeviceStatus('ready');
      return;
    }
    setDeviceStatus('loading');
    getSummaries(ids)
      .then(({ lists }) => {
        if (cancelled) return;
        const found = new Map(lists.map((item) => [item.id, item]));
        const ownedIds = new Set(owned.map((item) => item.id));
        const joinedIds = new Set(joined.map((item) => item.id));
        for (const id of ids) {
          if (!found.has(id)) {
            if (ownedIds.has(id)) removeOwnedList(id);
            if (joinedIds.has(id)) removeJoinedList(id);
          }
        }
        const ordered = [
          ...owned.map((item) => item.id),
          ...joined.map((item) => item.id).filter((id) => !ownedIds.has(id)),
        ];
        const cards: DeviceCard[] = [];
        for (const id of ordered) {
          const summary = found.get(id);
          if (summary) cards.push({ ...summary, owned: ownedIds.has(id), joined: joinedIds.has(id) });
        }
        setDeviceCards(cards);
        setDeviceStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setDeviceStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [deviceRetry]);

  const scrollToCreate = () => {
    document.getElementById('create')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.getElementById('list-title')?.focus({ preventScroll: true }), 450);
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creatingRef.current) return;
    setFormError('');
    const cleanTitle = title.replace(/\s+/g, ' ').trim();
    const cleanDescription = description.replace(/\s+/g, ' ').trim();
    if (Array.from(cleanTitle).length < 2) {
      setFormError('Add a title with at least 2 characters.');
      return;
    }
    let capacity: number | null = null;
    if (limitMode === 'limited') {
      const parsed = Number(capacityText);
      if (!capacityText.trim() || !Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
        setFormError('Enter a whole-number slot limit from 1 to 10,000.');
        return;
      }
      capacity = parsed;
    }

    creatingRef.current = true;
    setCreating(true);
    try {
      const result = await createList({ title: cleanTitle, description: cleanDescription, capacity });
      addOwnedList({ id: result.list.id, key: result.ownerKey, title: result.list.title });
      navigate(`/list/${result.list.id}`);
    } catch (error) {
      if (error instanceof ApiError) setFormError(error.message);
      else setFormError(errorMessage(error));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  return (
    <main>
      <section className="hero">
        <div className="container hero-grid">
          <div className="hero-copy">
            <p className="hero-eyebrow">
              <span className="eyebrow-dot" />
              Shared lists, without the chaos
            </p>
            <h1>
              No more <em>lost names</em> in the group chat.
            </h1>
            <p className="hero-lede">
              Rollcall is a shared sign-up list that keeps itself in order. Share one link. Everyone joins in
              seconds. Every phone sees the same list, live.
            </p>
            <div className="hero-actions">
              <button type="button" className="button button-primary button-large" onClick={scrollToCreate}>
                Create a list — it&apos;s free
                <ArrowRight />
              </button>
              <a href="#how" className="button button-ghost button-large">
                See how it works
              </a>
            </div>
            <ul className="hero-trust" aria-label="Good to know">
              <li>
                <span>✓</span> No account needed
              </li>
              <li>
                <span>✓</span> Fair, automatic waitlist
              </li>
              <li>
                <span>✓</span> Ready for WhatsApp
              </li>
            </ul>
          </div>
          <HeroPreview />
        </div>
      </section>

      <section className="device-section" aria-labelledby="device-heading">
        <div className="container">
          {deviceStatus === 'error' && (
            <div className="device-error">
              <span>Could not load your lists on this device.</span>
              <button type="button" className="text-link" onClick={() => setDeviceRetry((value) => value + 1)}>
                Try again
              </button>
            </div>
          )}
          {deviceCards.length > 0 && (
            <>
              <div className="device-heading-row">
                <div>
                  <p className="eyebrow">On this device</p>
                  <h2 id="device-heading">Your lists</h2>
                </div>
                <span className="device-note">Saved in this browser, no password to forget.</span>
              </div>
              <div className="device-grid">
                {deviceCards.map((card) => {
                  const full = card.capacity !== null && card.confirmedCount >= card.capacity;
                  const ratio = card.capacity ? Math.min(100, Math.round((card.confirmedCount / card.capacity) * 100)) : 100;
                  return (
                    <a
                      className="device-card"
                      href={`/list/${card.id}`}
                      key={card.id}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        navigate(`/list/${card.id}`);
                      }}
                    >
                      <div className="device-card-top">
                        <div className="role-chips">
                          {card.owned && <span className="role-chip role-organizer">Organizer</span>}
                          {card.joined && <span className="role-chip role-joined">Joined</span>}
                        </div>
                        <span className="device-arrow">
                          <ArrowUpRight size={18} />
                        </span>
                      </div>
                      <h3>{card.title}</h3>
                      <div className="device-progress" aria-hidden="true">
                        <span style={{ width: `${ratio}%` }} />
                      </div>
                      <div className="device-meta">
                        <span>
                          <strong>{card.confirmedCount}</strong>
                          {card.capacity !== null ? ` / ${card.capacity} confirmed` : ' confirmed'}
                        </span>
                        {card.waitlistedCount > 0 ? (
                          <span>{card.waitlistedCount} waiting</span>
                        ) : (
                          <span>{full ? 'Full' : card.capacity === null ? 'No limit' : 'Spots open'}</span>
                        )}
                      </div>
                    </a>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </section>

      <section className="create-section" id="create">
        <div className="container create-grid">
          <div className="create-copy">
            <p className="eyebrow">Start a list</p>
            <h2>
              A clean sign-up sheet in <em>under a minute.</em>
            </h2>
            <p>
              For football squads, potlucks, volunteering, studio sessions, or anything where &ldquo;add your name
              below&rdquo; keeps going wrong.
            </p>
            <div className="create-points">
              <div>
                <CheckBullet />
                <span>
                  <strong>Optional slot limit.</strong> Leave it open, or cap it. Extra names go to a fair waitlist.
                </span>
              </div>
              <div>
                <CheckBullet />
                <span>
                  <strong>No double entries.</strong> A refresh or a double tap will not add you twice.
                </span>
              </div>
              <div>
                <CheckBullet />
                <span>
                  <strong>Exports when you need them.</strong> Copy numbered text for WhatsApp, or download CSV or PDF.
                </span>
              </div>
            </div>
          </div>

          <form className="create-card" onSubmit={handleCreate} noValidate>
            <div className="create-card-head">
              <span className="form-step">New list</span>
              <span className="form-free">Free · No sign-up</span>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label htmlFor="list-title">List title</label>
                <span className="field-count">{Array.from(title).length}/80</span>
              </div>
              <input
                id="list-title"
                name="title"
                type="text"
                className="input input-large"
                placeholder="e.g. Sunday football squad"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={80}
                autoComplete="off"
                required
              />
              <div className="quick-picks" aria-label="Example titles">
                <span>Try:</span>
                {['Potluck dinner', 'Book club', 'Volunteer shift'].map((example) => (
                  <button type="button" key={example} onClick={() => setTitle(example)}>
                    {example}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label htmlFor="list-note">
                  Note <span className="optional">optional</span>
                </label>
                <span className="field-count">{Array.from(description).length}/280</span>
              </div>
              <textarea
                id="list-note"
                name="description"
                className="input textarea"
                placeholder="When, where, or anything people should know before they join."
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
                    if (!capacityText.trim()) setCapacityText('10');
                  }}
                >
                  Set a limit
                </button>
              </div>
              {limitMode === 'limited' ? (
                <div className="limit-input-row">
                  <div className="number-wrap">
                    <input
                      id="list-capacity"
                      name="capacity"
                      type="number"
                      className="input"
                      inputMode="numeric"
                      min={1}
                      max={10000}
                      step={1}
                      value={capacityText}
                      onChange={(event) => setCapacityText(event.target.value)}
                      aria-label="Number of confirmed spots"
                    />
                    <span>confirmed spots</span>
                  </div>
                  <p>Extra people join a first-come waitlist. Open spots go to them automatically.</p>
                </div>
              ) : (
                <p className="limit-help">Everyone who joins is confirmed. You can add a limit later.</p>
              )}
            </fieldset>

            {formError && (
              <p className="form-error" role="alert">
                {formError}
              </p>
            )}

            <button type="submit" className="button button-primary button-large button-full" disabled={creating}>
              {creating ? 'Making your list…' : 'Create list & get the link'}
              {!creating && <ArrowRight />}
            </button>
            <p className="form-footnote">
              Organizer tools stay in this browser. You do not need an email or password.
            </p>
          </form>
        </div>
      </section>

      <HowItWorks />
    </main>
  );
}

function CheckBullet() {
  return (
    <span className="check-bullet" aria-hidden="true">
      ✓
    </span>
  );
}
