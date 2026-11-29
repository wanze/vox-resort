import type { Advice } from '../../sim/domain/advice';
import type { StaffUpOffer } from '../domain/staffUpOffer';

export interface StaffUpControls {
  readonly offerFor: (advice: Advice) => StaffUpOffer | null;
  readonly onStaffUp: (offer: StaffUpOffer) => void;
}

export function StaffUpButton({
  advice,
  staffUp,
}: {
  readonly advice: Advice;
  readonly staffUp: StaffUpControls | undefined;
}) {
  const offer = staffUp?.offerFor(advice);
  if (!staffUp || !offer) return null;
  return (
    <button
      type="button"
      className="ui-button hud-advice-show"
      aria-label={`Staff up: raise the staffing level to ${offer.level}`}
      onClick={() => staffUp.onStaffUp(offer)}
    >
      Staff up
    </button>
  );
}
