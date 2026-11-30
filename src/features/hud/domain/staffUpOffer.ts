import type { Advice, AdviceKind } from '../../sim/domain/advice';
import { nextLevel, type StaffingLevel } from '../../sim/domain/staff';

export interface StaffUpOffer {
  readonly level: StaffingLevel;
}

// A place's own staff problem: more hands are what it is missing. Lines and crowds are not.
const STAFFED: ReadonlySet<AdviceKind> = new Set([
  'unwatched',
  'broken',
  'dirty',
  'smelly',
  'unmade',
  'untidy',
]);

export function staffUpOffer(advice: Advice, level: StaffingLevel | null): StaffUpOffer | null {
  if (level === null || !STAFFED.has(advice.kind)) return null;
  const next = nextLevel(level);
  return next === null ? null : { level: next };
}
