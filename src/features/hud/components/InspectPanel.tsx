import type { RefObject } from 'react';
import type {
  ConditionView,
  GuestView,
  LifeguardWatch,
  PartyMemberView,
  PlaceView,
  SelectionView,
  SendOffers,
  SendState,
  StaffView,
} from '../../inspect/domain/selection';
import type { OrderRole } from '../../sim/domain/staffRouter';
import type { ConditionBand, Works } from '../../sim/domain/condition';
import type { Advice } from '../../sim/domain/advice';
import type { Minded, NuisanceKind } from '../../sim/domain/nuisance';
import { adviceAt } from '../domain/markers';
import { adviceKey, severityOf } from '../domain/news';
import { adviceIcon, adviceSays } from './adviceWords';
import { StaffUpButton, type StaffUpControls } from './StaffUpButton';
import { HudWindow, type HudWindowFrame } from './HudWindow';
import { Actions } from '../../../shared/components/Actions';
import { PixelIcon } from '../../../shared/components/PixelIcon';
import { LevelRow, StatRow } from '../../../shared/components/StatRow';
import { OutOf } from '../../../shared/components/OutOf';
import { EXPECTATION_WORDS, FeelingRows, PARTY_KINDS, ThinksRow } from './GuestRows';
import { VenueActions, VenueKind } from './VenueName';
import { RenovateAction, worksWords, type RenovationControls } from './RenovateAction';

export interface InspectPanelProps {
  readonly frame: HudWindowFrame;
  readonly selection: SelectionView | null;
  readonly advice: readonly Advice[];
  // Written per frame by the overlay, so the panel never re-renders as the resort ticks.
  readonly activityElement: RefObject<HTMLSpanElement | null>;
  readonly onSelectPerson: (person: number) => void;
  // Looks at the inspected worker where they are now: staff walk off while the panel is open.
  readonly onShow: () => void;
  // Takes the camera to the inspected guest's shoulder.
  readonly onFollow: () => void;
  readonly onSend: (role: OrderRole) => void;
  readonly staffUp?: StaffUpControls;
  readonly onRenameVenue: (key: string, name: string) => void;
  readonly renovation: RenovationControls;
  readonly onOpenProgramme: (key: string) => void;
}

const ROLES: { readonly [role in NonNullable<PlaceView['venue']>['role']]: string } = {
  lodging: 'Lodging',
  food: 'Food',
  drink: 'Drinks',
  activity: 'Activity',
  service: 'Service',
};

const nightsOf = (count: number): string => `${count} ${count === 1 ? 'night' : 'nights'}`;

function stayLine({ nights, nightsLeft }: GuestView): string {
  if (nightsLeft < 0) return `${nightsOf(nights)}, ${nightsOf(-nightsLeft)} overdue`;
  return `${nightsLeft} of ${nightsOf(nights)} left`;
}

interface MemberListProps {
  readonly label: string;
  readonly members: readonly PartyMemberView[];
  readonly selected: number | null;
  readonly onSelectPerson: (person: number) => void;
  // A party that checked out has nobody left on the plot to pick.
  readonly gone?: boolean;
}

function MemberList({ label, members, selected, onSelectPerson, gone }: MemberListProps) {
  return (
    <div className="hud-inspect-members" role="group" aria-label={label}>
      {members.map((member) => (
        <button
          key={member.person}
          type="button"
          className="ui-button"
          aria-pressed={member.person === selected}
          disabled={gone}
          onClick={() => onSelectPerson(member.person)}
        >
          {member.name}
          {member.child ? ' (child)' : ''}
        </button>
      ))}
    </div>
  );
}

function WantsRow({ wants }: { readonly wants: GuestView['wants'] }) {
  if (!wants) return <StatRow label="Wants">Nothing right now</StatRow>;
  return <StatRow label="Wants">{wants.label}</StatRow>;
}

function OperatorRow({ operator }: { readonly operator: string | undefined }) {
  return operator ? <StatRow label="Booked">With {operator}</StatRow> : null;
}

function GuestDetails({
  guest,
  activityElement,
  onSelectPerson,
  onFollow,
}: {
  readonly guest: GuestView;
  readonly activityElement: RefObject<HTMLSpanElement | null>;
  readonly onSelectPerson: (person: number) => void;
  readonly onFollow: () => void;
}) {
  return (
    <>
      <p className="ui-activity">
        <span ref={activityElement}>—</span>
      </p>
      <dl className="ui-stats hud-advice">
        <StatRow label="Party">{PARTY_KINDS[guest.partyKind]}</StatRow>
        <OperatorRow operator={guest.operator} />
        <StatRow label="Sleeps">{guest.home ? guest.home.label : 'No bed on the plot'}</StatRow>
        <StatRow label="Stay">{stayLine(guest)}</StatRow>
        {guest.welcomed ? <StatRow label="Welcome meeting">attended</StatRow> : null}
        <StatRow label="Expects">{EXPECTATION_WORDS[guest.expects]}</StatRow>
        <WantsRow wants={guest.wants} />
        <FeelingRows guest={guest} />
        <ThinksRow thought={guest.thought} />
      </dl>
      <MemberList
        label="Their party"
        members={guest.members}
        selected={guest.person}
        onSelectPerson={onSelectPerson}
        gone={guest.checkedOut}
      />
      {guest.checkedOut ? null : (
        <Actions>
          <button type="button" className="ui-button-large" onClick={onFollow}>
            <PixelIcon name="camera" />
            Follow
          </button>
        </Actions>
      )}
    </>
  );
}

type Venue = NonNullable<PlaceView['venue']>;

function SurroundingsRow({ setting }: { readonly setting: number }) {
  return <LevelRow label="Surroundings" level={setting} />;
}

const LIFEGUARD_WORDS: { readonly [watch in LifeguardWatch]: string } = {
  watching: 'On watch',
  coming: 'On the way',
  nobody: 'Nobody watching',
};

const NUISANCE_WORDS: { readonly [kind in NuisanceKind]: string } = {
  smell: 'Smell',
  noise: 'Noise',
};

// A lodging is minded only asleep, so it shows the night just past rather than this moment.
function NuisanceRow({
  nuisance,
  night,
}: {
  readonly nuisance: Minded | null;
  readonly night: boolean;
}) {
  if (!nuisance) return null;
  return (
    <StatRow label={night ? 'Last night' : 'Nuisance'}>
      {NUISANCE_WORDS[nuisance.kind]} from {nuisance.from}
    </StatRow>
  );
}

function LifeguardRow({ watch }: { readonly watch: LifeguardWatch | null }) {
  if (watch === null) return null;
  return <StatRow label="Lifeguard">{LIFEGUARD_WORDS[watch]}</StatRow>;
}

function BrokenRow({ broken }: { readonly broken: boolean }) {
  if (!broken) return null;
  return <StatRow label="Repairs">Broken down</StatRow>;
}

function ProgrammeRow({ programme }: { readonly programme: PlaceView['programme'] }) {
  if (!programme) return null;
  return <StatRow label="Programme">{programme.next ?? 'Nothing on this week'}</StatRow>;
}

function PriceStat({ price }: { readonly price: Venue['price'] }) {
  if (!price) return null;
  const list = price.list.toLocaleString('en-US');
  if (price.charged === price.list) return <StatRow label="Price">{list}</StatRow>;
  return (
    <StatRow label="Price">{`${price.charged.toLocaleString('en-US')} (list ${list})`}</StatRow>
  );
}

const BANDS: { readonly [band in ConditionBand]: string } = {
  good: 'Good',
  worn: 'Worn',
  shabby: 'Shabby',
  'run-down': 'Run-down',
};

function ConditionRows({ condition }: { readonly condition: ConditionView | null }) {
  if (!condition) return null;
  return (
    <>
      <LevelRow label="Condition" level={condition.level} word={BANDS[condition.band]} />
      {condition.works ? <StatRow label="Renovation">{worksWords(condition.works)}</StatRow> : null}
    </>
  );
}

function BuildingRow({ building }: { readonly building: Works | undefined }) {
  if (!building) return null;
  return <StatRow label="Construction">{worksWords(building)}</StatRow>;
}

function VenueRows({ place, venue }: { readonly place: PlaceView; readonly venue: Venue }) {
  return (
    <dl className="ui-stats">
      <BuildingRow building={place.building} />
      <StatRow label="Role">{ROLES[venue.role]}</StatRow>
      <ProgrammeRow programme={place.programme} />
      <BrokenRow broken={venue.broken} />
      <StatRow label="Capacity">{venue.capacity}</StatRow>
      {venue.role === 'lodging' ? (
        <StatRow label="Beds">{venue.beds}</StatRow>
      ) : (
        <StatRow label="Serves">{venue.serves.join(', ') || '—'}</StatRow>
      )}
      <StatRow label="Typical stay">{venue.dwell}</StatRow>
      <StatRow label="Inside">
        <OutOf value={venue.inside} total={venue.capacity} />
      </StatRow>
      <StatRow label="Waiting">{venue.waiting === 0 ? 'Nobody' : venue.waiting}</StatRow>
      <LevelRow label="Cleanliness" level={venue.cleanliness} />
      <ConditionRows condition={place.condition} />
      <PriceStat price={venue.price} />
      <StatRow label="Takings today">{venue.takings.toLocaleString('en-US')}</StatRow>
      <LifeguardRow watch={venue.lifeguard} />
      <SurroundingsRow setting={place.setting} />
      <NuisanceRow nuisance={venue.nuisance} night={venue.role === 'lodging'} />
    </dl>
  );
}

function Residents({
  place,
  onSelectPerson,
}: {
  readonly place: PlaceView;
  readonly onSelectPerson: (person: number) => void;
}) {
  if (place.venue?.role !== 'lodging') return null;
  if (place.residents.length === 0) return <p className="ui-loading">Nobody sleeps here.</p>;
  return (
    <MemberList
      label="Who sleeps here"
      members={place.residents}
      selected={null}
      onSelectPerson={onSelectPerson}
    />
  );
}

// The same icon as the marker over the roof, so a click on one explains itself here.
function Problems({
  problems,
  staffUp,
}: {
  readonly problems: readonly Advice[];
  readonly staffUp: StaffUpControls | undefined;
}) {
  if (problems.length === 0) return null;
  return (
    <ul className="hud-problems" aria-label="Problems">
      {problems.map((advice) => (
        <li
          key={adviceKey(advice)}
          className="hud-problem hud-problem--callout"
          data-severity={severityOf(advice) ?? 'note'}
        >
          <span className="hud-problem-icon">
            <PixelIcon name={adviceIcon(advice.kind)} />
          </span>
          <span>{adviceSays(advice)}</span>
          <StaffUpButton advice={advice} staffUp={staffUp} />
        </li>
      ))}
    </ul>
  );
}

const SEND_LABELS: { readonly [role in OrderRole]: string } = {
  mechanic: 'Send a mechanic',
  cleaner: 'Send a cleaner',
  gardener: 'Send a gardener',
};

const WHY_NOT: { readonly [state in Exclude<SendState, 'ready'>]: (role: OrderRole) => string } = {
  nobody: (role) => `No ${role} is on duty`,
  sent: (role) => `A ${role} is on the way`,
};

function SendButton({
  role,
  state,
  onSend,
}: {
  readonly role: OrderRole;
  readonly state: SendState | null;
  readonly onSend: (role: OrderRole) => void;
}) {
  if (state === null) return null;
  const why = state === 'ready' ? undefined : WHY_NOT[state](role);
  return (
    <button
      type="button"
      className="ui-button-large"
      disabled={why !== undefined}
      title={why}
      onClick={() => onSend(role)}
    >
      {why ?? SEND_LABELS[role]}
    </button>
  );
}

const NO_SEND: SendOffers = { mechanic: null, cleaner: null, gardener: null };

const offersAny = ({ mechanic, cleaner, gardener }: SendOffers): boolean =>
  mechanic !== null || cleaner !== null || gardener !== null;

const offersRenovation = ({ condition }: PlaceView): boolean =>
  condition !== null && (condition.cost !== null || condition.works?.kind === 'closing');

const hasActions = (place: PlaceView): boolean =>
  [
    offersAny(place.send ?? NO_SEND),
    place.programme !== undefined,
    place.naming !== undefined,
    offersRenovation(place),
  ].includes(true);

function PlaceRenovation({
  place,
  renovation,
}: {
  readonly place: PlaceView;
  readonly renovation: RenovationControls;
}) {
  const { condition } = place;
  if (!condition) return null;
  const target = {
    key: place.key,
    cost: condition.cost,
    works: condition.works,
    staying: place.residents.length,
  };
  return (
    <RenovateAction
      target={target}
      controls={renovation}
      className="ui-button-large"
      brief={false}
    />
  );
}

function ProgrammeButton({
  place,
  onOpenProgramme,
}: {
  readonly place: PlaceView;
  readonly onOpenProgramme: (key: string) => void;
}) {
  if (!place.programme) return null;
  return (
    <button type="button" className="ui-button-large" onClick={() => onOpenProgramme(place.key)}>
      Programme
    </button>
  );
}

function PlaceActions({
  place,
  renovation,
  onSend,
  onRenameVenue,
  onOpenProgramme,
}: {
  readonly place: PlaceView;
  readonly renovation: RenovationControls;
  readonly onSend: (role: OrderRole) => void;
  readonly onRenameVenue: (key: string, name: string) => void;
  readonly onOpenProgramme: (key: string) => void;
}) {
  if (!hasActions(place)) return null;
  const send = place.send ?? NO_SEND;
  return (
    <VenueActions
      // Keyed, so a half-typed name is not carried over to the next place selected.
      key={place.key}
      name={place.label}
      naming={place.naming}
      onRename={(name) => onRenameVenue(place.key, name)}
    >
      <SendButton role="mechanic" state={send.mechanic} onSend={onSend} />
      <SendButton role="cleaner" state={send.cleaner} onSend={onSend} />
      <SendButton role="gardener" state={send.gardener} onSend={onSend} />
      <ProgrammeButton place={place} onOpenProgramme={onOpenProgramme} />
      <PlaceRenovation place={place} renovation={renovation} />
    </VenueActions>
  );
}

function PlaceDetails({
  place,
  advice,
  renovation,
  onSelectPerson,
  onSend,
  staffUp,
  onRenameVenue,
  onOpenProgramme,
}: {
  readonly place: PlaceView;
  readonly advice: readonly Advice[];
  readonly renovation: RenovationControls;
  readonly onSelectPerson: (person: number) => void;
  readonly onSend: (role: OrderRole) => void;
  readonly staffUp: StaffUpControls | undefined;
  readonly onRenameVenue: (key: string, name: string) => void;
  readonly onOpenProgramme: (key: string) => void;
}) {
  if (!place.venue) {
    return (
      <>
        <p className="ui-loading">Dressing: nothing here for a guest to do.</p>
        <Problems
          problems={adviceAt(advice, { tileX: place.tile.x, tileZ: place.tile.z })}
          staffUp={staffUp}
        />
        <dl className="ui-stats">
          {place.tidiness === undefined ? null : <LevelRow label="Tidy" level={place.tidiness} />}
          <SurroundingsRow setting={place.setting} />
        </dl>
        <PlaceActions
          place={place}
          renovation={renovation}
          onSend={onSend}
          onRenameVenue={onRenameVenue}
          onOpenProgramme={onOpenProgramme}
        />
      </>
    );
  }
  return (
    <>
      <VenueKind naming={place.naming} />
      <Problems
        problems={adviceAt(advice, { tileX: place.tile.x, tileZ: place.tile.z })}
        staffUp={staffUp}
      />
      <VenueRows place={place} venue={place.venue} />
      <Residents place={place} onSelectPerson={onSelectPerson} />
      <PlaceActions
        place={place}
        renovation={renovation}
        onSend={onSend}
        onRenameVenue={onRenameVenue}
        onOpenProgramme={onOpenProgramme}
      />
    </>
  );
}

function StaffDetails({
  worker,
  activityElement,
  onShow,
}: {
  readonly worker: StaffView;
  readonly activityElement: RefObject<HTMLSpanElement | null>;
  readonly onShow: () => void;
}) {
  return (
    <>
      <p className="ui-activity">
        <span ref={activityElement}>—</span>
      </p>
      <dl className="ui-stats">
        <StatRow label="Role">{worker.roleTitle}</StatRow>
        <StatRow label="Shift">{worker.onDuty ? 'On duty' : 'Off duty'}</StatRow>
        <StatRow label="Wage">{worker.wage.toLocaleString('en-US')}/day</StatRow>
      </dl>
      {worker.onDuty ? (
        <Actions>
          <button type="button" className="ui-button-large" onClick={onShow}>
            Show
          </button>
        </Actions>
      ) : null}
    </>
  );
}

function titleOf(selection: SelectionView): string {
  if (selection.kind === 'place') return selection.label;
  if (selection.kind === 'staff') return selection.name;
  return selection.child ? `${selection.name} (child)` : selection.name;
}

function Details({
  selection,
  advice,
  activityElement,
  onSelectPerson,
  onShow,
  onFollow,
  onSend,
  staffUp,
  onRenameVenue,
  renovation,
  onOpenProgramme,
}: Omit<InspectPanelProps, 'frame' | 'selection'> & { readonly selection: SelectionView }) {
  if (selection.kind === 'guest') {
    return (
      <GuestDetails
        guest={selection}
        activityElement={activityElement}
        onSelectPerson={onSelectPerson}
        onFollow={onFollow}
      />
    );
  }
  if (selection.kind === 'staff') {
    return <StaffDetails worker={selection} activityElement={activityElement} onShow={onShow} />;
  }
  return (
    <PlaceDetails
      place={selection}
      advice={advice}
      renovation={renovation}
      onSelectPerson={onSelectPerson}
      onSend={onSend}
      staffUp={staffUp}
      onRenameVenue={onRenameVenue}
      onOpenProgramme={onOpenProgramme}
    />
  );
}

export function InspectPanel({ frame, selection, ...details }: InspectPanelProps) {
  if (!selection) return null;

  return (
    <HudWindow
      frame={frame}
      title={titleOf(selection)}
      icon={selection.kind === 'place' ? 'resort' : 'guests'}
    >
      <div className="ui-inset hud-inspect">
        <Details selection={selection} {...details} />
      </div>
    </HudWindow>
  );
}
