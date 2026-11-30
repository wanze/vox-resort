import { HelpTip } from '../../../shared/components/HelpTip';
import { OutOf } from '../../../shared/components/OutOf';
import type { IconName } from '../../../shared/components/pixelIcons';
import {
  STAFF_ROLES,
  STAFFING_LEVELS,
  WAGES,
  wagesFor,
  type StaffingLevel,
  type StaffRole,
} from '../../sim/domain/staff';
import type { RoleTally, StaffTally } from '../domain/staffPins';
import { roleWord } from './staffWords';
import type { ShowcaseStats } from '../domain/views';
import { PanelSummary } from '../../../shared/components/PanelSummary';
import { SettingGroup, SettingRow } from './SettingRows';

export interface StaffPanelProps {
  readonly staff: ShowcaseStats['staff'] | null;
  // Hourly, with the status: what those on duty were doing on the hour.
  readonly tally: StaffTally | undefined;
  readonly onStaffing: (level: StaffingLevel) => void;
}

const formatNumber = (value: number): string => value.toLocaleString('en-US');

const ROLE_ICONS: { readonly [role in StaffRole]: IconName } = {
  cleaner: 'cleaner',
  lifeguard: 'lifeguard',
  animator: 'animator',
  mechanic: 'mechanic',
  waiter: 'bar',
  gardener: 'gardener',
};

const SHARES = ['working', 'walking', 'idle'] as const;

const dutyWords = (tally: RoleTally): string =>
  SHARES.map((share) => `${tally[share]} ${share}`).join(', ');

// One lamp a head, lit by what they are doing, as the gates' lamp is lit when they are open;
// a share drawn as a bar read as a level. The row keeps its height with nobody on duty.
function DutyLamps({ tally }: { readonly tally: RoleTally | null }) {
  if (!tally) return <span className="hud-staff-duty" />;
  const words = dutyWords(tally);
  return (
    <span className="hud-staff-duty" role="img" aria-label={words} title={words}>
      {SHARES.flatMap((share) =>
        Array.from({ length: tally[share] }, (_, at) => (
          <span key={`${share}${at}`} className="hud-staff-lamp" data-share={share} />
        )),
      )}
    </span>
  );
}

function Headcount({ count, wanted }: { readonly count: number; readonly wanted: number }) {
  if (wanted === count) return formatNumber(count);
  return (
    <OutOf value={count} total={wanted} unit="needed" tone={count < wanted ? 'bad' : undefined} />
  );
}

function StaffRow({
  role,
  staff,
  tally,
}: {
  readonly role: StaffRole;
  readonly staff: ShowcaseStats['staff'];
  readonly tally: RoleTally | null;
}) {
  const count = staff.roster[role];
  return (
    <SettingRow
      icon={ROLE_ICONS[role]}
      name={roleWord(role, 2)}
      under={<DutyLamps tally={count > 0 ? tally : null} />}
      value={<Headcount count={count} wanted={staff.recommended[role]} />}
      note={`${formatNumber(count * WAGES[role])}/day`}
    />
  );
}

const LEVEL_WORDS: { readonly [level in StaffingLevel]: string } = {
  lean: 'Lean',
  normal: 'Normal',
  generous: 'Generous',
};

function LevelChoice({
  level,
  onStaffing,
}: {
  readonly level: StaffingLevel;
  readonly onStaffing: StaffPanelProps['onStaffing'];
}) {
  return (
    <div
      className="ui-form-row ui-form-row--choice hud-staff-level"
      role="group"
      aria-label="Staffing level"
    >
      <span>Staffing</span>
      <div className="ui-form-choices">
        {STAFFING_LEVELS.map((each) => (
          <button
            key={each}
            type="button"
            className="ui-form-choice"
            aria-pressed={each === level}
            onClick={() => onStaffing(each)}
          >
            {LEVEL_WORDS[each]}
          </button>
        ))}
      </div>
    </div>
  );
}

function StaffHelp() {
  return (
    <HelpTip label="How staff work">
      <p>Lean saves wages but service slips; generous costs more and serves faster.</p>
      <p>Green lamps are working, amber walking, unlit idle.</p>
    </HelpTip>
  );
}

export function StaffPanel({ staff, tally, onStaffing }: StaffPanelProps) {
  if (!staff) return <p className="ui-loading">Meshing the catalogue…</p>;

  return (
    <div className="hud-settings">
      <PanelSummary
        figures={[
          {
            label: 'Staff',
            value: formatNumber(STAFF_ROLES.reduce((sum, role) => sum + staff.roster[role], 0)),
          },
          { label: 'Wages', value: `${formatNumber(wagesFor(staff.roster))}/day` },
        ]}
        help={<StaffHelp />}
      />
      <LevelChoice level={staff.staffing} onStaffing={onStaffing} />
      <SettingGroup>
        {STAFF_ROLES.map((role) => (
          <StaffRow key={role} role={role} staff={staff} tally={tally?.[role] ?? null} />
        ))}
      </SettingGroup>
    </div>
  );
}
