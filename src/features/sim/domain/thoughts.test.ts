import { describe, expect, it } from 'vitest';
import {
  createDay,
  isComplaint,
  createThoughts,
  forgetStay,
  lastSubjectOf,
  latestOf,
  loudest,
  REPEAT_TICKS,
  stayCount,
  snapshotThoughts,
  gloomThought,
  surroundingsThought,
  tallyInto,
  think,
  THOUGHT_KINDS,
  type ThoughtKind,
  visitThought,
  widenThoughts,
  worstOf,
} from './thoughts';

describe('a guest thinking', () => {
  it('keeps the first thought and hands it back as the latest', () => {
    const thoughts = createThoughts(3);
    expect(latestOf(thoughts, 1)).toBeNull();
    expect(think(thoughts, 1, 'queue-too-long', 'Bakery', 10)).toBe(true);
    expect(latestOf(thoughts, 1)).toEqual({ kind: 'queue-too-long', subject: 'Bakery' });
    expect(latestOf(thoughts, 0)).toBeNull();
  });

  it('ignores the same thought again within the window, and does not count it', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'no-bed', null, 0);
    for (let tick = 1; tick < REPEAT_TICKS; tick++) {
      expect(think(thoughts, 0, 'no-bed', null, tick)).toBe(false);
    }
    expect(stayCount(thoughts, 0, 'no-bed')).toBe(1);
  });

  it('keeps the window per kind, so another thought in between is no reset', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'no-bed', null, 0);
    expect(think(thoughts, 0, 'nothing-for', 'hunger', 1)).toBe(true);
    expect(think(thoughts, 0, 'no-bed', null, 2)).toBe(false);
    expect(stayCount(thoughts, 0, 'no-bed')).toBe(1);
  });

  it('counts the same kind about somewhere else as a new thought', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'closed', 'Pool', 0);
    expect(think(thoughts, 0, 'closed', 'Beach', 1)).toBe(true);
    expect(stayCount(thoughts, 0, 'closed')).toBe(2);
    expect(latestOf(thoughts, 0)?.subject).toBe('Beach');
  });

  it('counts a repeat once the window has passed', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'filthy', 'Bar', 5);
    expect(think(thoughts, 0, 'filthy', 'Bar', 5 + REPEAT_TICKS)).toBe(true);
    expect(stayCount(thoughts, 0, 'filthy')).toBe(2);
  });

  it('counts a stay per kind', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'lovely', null, 0);
    think(thoughts, 0, 'lovely', null, REPEAT_TICKS);
    think(thoughts, 0, 'littered', null, 0);
    expect(stayCount(thoughts, 0, 'lovely')).toBe(2);
    expect(stayCount(thoughts, 0, 'littered')).toBe(1);
    expect(stayCount(thoughts, 0, 'enjoyed')).toBe(0);
  });

  it('remembers what the most repeated complaint was about, and never a praise', () => {
    const thoughts = createThoughts(1);
    think(thoughts, 0, 'closed', 'Pool', 0);
    expect(worstOf(thoughts, 0)).toEqual({ kind: 'closed', subject: 'Pool' });
    think(thoughts, 0, 'queue-too-long', 'Bar', 1);
    expect(worstOf(thoughts, 0), 'a tie moved the complaint').toEqual({
      kind: 'closed',
      subject: 'Pool',
    });
    think(thoughts, 0, 'queue-too-long', 'Snack Bar', 2);
    expect(worstOf(thoughts, 0)).toEqual({ kind: 'queue-too-long', subject: 'Snack Bar' });
    for (let tick = 0; tick < 5; tick++) think(thoughts, 0, 'enjoyed', 'Pool', tick * REPEAT_TICKS);
    expect(worstOf(thoughts, 0)?.kind).toBe('queue-too-long');
  });

  it('forgets a stay for the next guest in the same body', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 1, 'closed', 'Pool', 0);
    think(thoughts, 0, 'closed', 'Pool', 0);
    forgetStay(thoughts, 1);
    expect(latestOf(thoughts, 1)).toBeNull();
    expect(worstOf(thoughts, 1)).toBeNull();
    expect(stayCount(thoughts, 1, 'closed')).toBe(0);
    expect(think(thoughts, 1, 'closed', 'Pool', 1), 'the old stay still counted').toBe(true);
    expect(stayCount(thoughts, 0, 'closed')).toBe(1);
  });

  it('saturates a stay count rather than wrapping it', () => {
    const thoughts = createThoughts(1);
    for (let time = 0; time < 65_540; time++) {
      think(thoughts, 0, 'lovely', null, time * REPEAT_TICKS);
    }
    expect(stayCount(thoughts, 0, 'lovely')).toBe(65_535);
  });

  it('turns away a body the memory was not sized for', () => {
    const thoughts = createThoughts(1);
    expect(think(thoughts, 1, 'closed', 'Pool', 0)).toBe(false);
    expect(think(thoughts, -1, 'closed', 'Pool', 0)).toBe(false);
  });
});

describe('what a guest notices', () => {
  it('finds a venue well past needing a clean filthy, whatever it is', () => {
    expect(visitThought('food', 0.3)).toBe('filthy');
    expect(visitThought('activity', 0.39)).toBe('filthy');
    expect(visitThought('food', 0.5), 'merely due a clean').toBeNull();
  });

  it('enjoys a clean activity, and says nothing about a clean meal', () => {
    expect(visitThought('activity', 0.8)).toBe('enjoyed');
    expect(visitThought('activity', 0.79)).toBeNull();
    expect(visitThought('food', 1)).toBeNull();
  });

  it('hears only the two ends of the surroundings', () => {
    expect(surroundingsThought(0.7)).toBe('lovely');
    expect(surroundingsThought(0.6)).toBeNull();
    expect(surroundingsThought(0)).toBeNull();
    expect(surroundingsThought(-0.31)).toBe('littered');
  });

  it('hears the dark only well into the night on an unlit path', () => {
    expect(gloomThought(1)).toBe('dark');
    expect(gloomThought(0.6)).toBeNull();
    expect(gloomThought(0)).toBeNull();
  });
});

describe("the day's loudest thoughts", () => {
  it('ranks by count, then by kind, then by subject, so two runs agree', () => {
    const day = createDay();
    const hear = (kind: Parameters<typeof tallyInto>[1], subject: string | null, times: number) => {
      for (let time = 0; time < times; time++) tallyInto(day, kind, subject);
    };
    hear('filthy', 'Bar', 2);
    hear('closed', 'Pool', 2);
    hear('closed', 'Beach', 2);
    hear('no-bed', null, 5);
    hear('lovely', null, 1);
    expect(loudest(day, 4)).toEqual([
      { kind: 'no-bed', subject: null, count: 5 },
      { kind: 'closed', subject: 'Beach', count: 2 },
      { kind: 'closed', subject: 'Pool', count: 2 },
      { kind: 'filthy', subject: 'Bar', count: 2 },
    ]);
  });

  it('shows nothing for a quiet day', () => {
    expect(loudest(createDay(), 5)).toEqual([]);
  });
});

const widenedFrom = (kind: ThoughtKind) => {
  const thoughts = createThoughts(2);
  think(thoughts, 1, 'sunrise', null, 5);
  const kinds = THOUGHT_KINDS.length;
  const known = THOUGHT_KINDS.indexOf(kind);
  const old = snapshotThoughts(thoughts, new Map());
  const short = (column: ArrayLike<number | string | null>) =>
    Array.from(column).filter((_, at) => at % kinds < known);
  const widened = widenThoughts({
    ...old,
    stay: Uint16Array.from(short(old.stay) as number[]),
    heardAt: Int32Array.from(short(old.heardAt) as number[]),
    heardSubject: short(old.heardSubject) as (string | null)[],
  });
  return { widened, old };
};

describe('widenThoughts', () => {
  it('pads a save from before the newest kind, keeping every row where it was', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 1, 'hurt', 'Pool', 5);
    const kinds = THOUGHT_KINDS.length;
    const old = snapshotThoughts(thoughts, new Map());
    const narrow = (column: ArrayLike<number | string | null>, fill: number | string | null) =>
      Array.from({ length: 2 * (kinds - 1) }, (_, at) => {
        const person = Math.floor(at / (kinds - 1));
        const kind = at % (kinds - 1);
        return column[person * kinds + kind] ?? fill;
      });
    const saved = {
      ...old,
      stay: Uint16Array.from(narrow(old.stay, 0) as number[]),
      heardAt: Int32Array.from(narrow(old.heardAt, 0) as number[]),
      heardSubject: narrow(old.heardSubject, null) as (string | null)[],
    };
    const widened = widenThoughts(saved);
    expect(widened.stay).toEqual(old.stay);
    expect(widened.heardAt).toEqual(old.heardAt);
    expect(widened.heardSubject).toEqual(old.heardSubject);
    expect(widenThoughts(old)).toBe(old);
  });

  it('pads a save from before the shows, two kinds short, and hears a show as praise', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 0, 'no-step-free', 'Pool', 5);
    const kinds = THOUGHT_KINDS.length;
    const old = snapshotThoughts(thoughts, new Map());
    const saved = {
      ...old,
      stay: old.stay.filter((_, at) => at % kinds < kinds - 2),
      heardAt: old.heardAt.filter((_, at) => at % kinds < kinds - 2),
      heardSubject: old.heardSubject.filter((_, at) => at % kinds < kinds - 2),
    };
    const widened = widenThoughts(saved);
    expect(widened.stay).toEqual(old.stay);
    expect(widened.heardSubject).toEqual(old.heardSubject);
    expect(isComplaint('great-show')).toBe(false);
    expect(isComplaint('called-off')).toBe(true);
  });

  it('pads a save from before the welcome, three kinds short of a save from before the shows', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 1, 'hurt', 'Pool', 5);
    const kinds = THOUGHT_KINDS.length;
    const old = snapshotThoughts(thoughts, new Map());
    const short = (column: ArrayLike<number | string | null>) =>
      Array.from(column).filter((_, at) => at % kinds < kinds - 3);
    const widened = widenThoughts({
      ...old,
      stay: Uint16Array.from(short(old.stay) as number[]),
      heardAt: Int32Array.from(short(old.heardAt) as number[]),
      heardSubject: short(old.heardSubject) as (string | null)[],
    });
    expect(widened.stay).toEqual(old.stay);
    expect(widened.heardSubject).toEqual(old.heardSubject);
    expect(isComplaint('welcomed')).toBe(false);
  });

  it('pads a save from before the fireworks, and hears them as praise', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 0, 'welcomed', 'Welcome meeting', 5);
    const kinds = THOUGHT_KINDS.length;
    const fireworks = THOUGHT_KINDS.indexOf('fireworks');
    const old = snapshotThoughts(thoughts, new Map());
    const short = (column: ArrayLike<number | string | null>) =>
      Array.from(column).filter((_, at) => at % kinds < fireworks);
    const widened = widenThoughts({
      ...old,
      stay: Uint16Array.from(short(old.stay) as number[]),
      heardAt: Int32Array.from(short(old.heardAt) as number[]),
      heardSubject: short(old.heardSubject) as (string | null)[],
    });
    expect(widened.stay).toEqual(old.stay);
    expect(widened.heardSubject).toEqual(old.heardSubject);
    expect(THOUGHT_KINDS.slice(fireworks, fireworks + 3)).toEqual(['fireworks', 'photo', 'sunset']);
    expect(isComplaint('fireworks')).toBe(false);
  });

  it('hears both photo thoughts as praise, and remembers what the last photo was of', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 1, 'photo', 'Fountain', 10);
    think(thoughts, 1, 'photo', 'Sea', 400);
    expect(isComplaint('photo')).toBe(false);
    expect(isComplaint('sunset')).toBe(false);
    expect(lastSubjectOf(thoughts, 1, 'photo')).toBe('Sea');
    expect(lastSubjectOf(thoughts, 0, 'photo')).toBeNull();
  });

  it('pads a save from before value for money, praising good value and grumbling at the price', () => {
    const thoughts = createThoughts(2);
    think(thoughts, 1, 'sunset', null, 5);
    const kinds = THOUGHT_KINDS.length;
    const worth = THOUGHT_KINDS.indexOf('not-worth-it');
    const old = snapshotThoughts(thoughts, new Map());
    const short = (column: ArrayLike<number | string | null>) =>
      Array.from(column).filter((_, at) => at % kinds < worth);
    const widened = widenThoughts({
      ...old,
      stay: Uint16Array.from(short(old.stay) as number[]),
      heardAt: Int32Array.from(short(old.heardAt) as number[]),
      heardSubject: short(old.heardSubject) as (string | null)[],
    });
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.slice(worth, worth + 3)).toEqual([
      'not-worth-it',
      'good-value',
      'sunrise',
    ]);
    expect(isComplaint('not-worth-it')).toBe(true);
    expect(isComplaint('good-value')).toBe(false);
  });

  it('pads a save from before ageing, and hears a shabby building as a complaint', () => {
    const { widened, old } = widenedFrom('shabby');
    expect(widened.stay).toEqual(old.stay);
    expect(isComplaint('shabby')).toBe(true);
  });

  it('pads a save from before venues closed for renovation, and hears one as a complaint', () => {
    const { widened, old } = widenedFrom('renovating');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-10)).toBe('renovating');
    expect(isComplaint('renovating')).toBe(true);
  });

  it('pads a save from before the dark, and hears an unlit path as a complaint', () => {
    const { widened, old } = widenedFrom('dark');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-9)).toBe('dark');
    expect(isComplaint('dark')).toBe(true);
  });

  it('pads a save from before nervous swimmers, and hears unwatched water as a complaint', () => {
    const { widened, old } = widenedFrom('unwatched');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-8)).toBe('unwatched');
    expect(isComplaint('unwatched')).toBe(true);
  });

  it('pads a save from before smell and noise, and hears both as complaints', () => {
    const { widened, old } = widenedFrom('smelly');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.slice(-7, -5)).toEqual(['smelly', 'noisy']);
    expect(isComplaint('smelly')).toBe(true);
    expect(isComplaint('noisy')).toBe(true);
  });

  it('pads a save from before crowded paths, and hears a packed one as a complaint', () => {
    const { widened, old } = widenedFrom('crowded');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-5)).toBe('crowded');
    expect(isComplaint('crowded')).toBe(true);
  });

  it('pads a save from before group bookings, and hears a broken promise as a complaint', () => {
    const { widened, old } = widenedFrom('promised');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-4)).toBe('promised');
    expect(isComplaint('promised')).toBe(true);
  });

  it('pads a save from before weddings, and hears a ceremony as praise', () => {
    const { widened, old } = widenedFrom('wedding');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-3)).toBe('wedding');
    expect(isComplaint('wedding')).toBe(false);
  });

  it('pads a save from before luggage, and hears bags dragged across the resort as a complaint', () => {
    const { widened, old } = widenedFrom('heavy-bags');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-2)).toBe('heavy-bags');
    expect(isComplaint('heavy-bags')).toBe(true);
  });

  it('pads a save from before waiters, and hears a drink at the lounger as praise', () => {
    const { widened, old } = widenedFrom('served');
    expect(widened.stay).toEqual(old.stay);
    expect(THOUGHT_KINDS.at(-1)).toBe('served');
    expect(isComplaint('served')).toBe(false);
  });
});
