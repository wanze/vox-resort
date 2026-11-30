import { LEAF } from './models/foliage.ts';
import { PALETTE } from './palette.ts';

export type Color = number;

// One number per voxel rather than an "x,y,z" string: making and splitting those strings
// was most of the time every model took to build at startup.
const CELL_RANGE = 1024;
const CELL_SPAN = 2 * CELL_RANGE;

const onGrid = (value: number): boolean =>
  Number.isInteger(value) && value >= -CELL_RANGE && value < CELL_RANGE;

function cellOf(x: number, y: number, z: number): number {
  if (!onGrid(x) || !onGrid(y) || !onGrid(z)) {
    throw new Error(`Voxel ${x},${y},${z} is not a whole voxel within ${CELL_RANGE} of the origin`);
  }
  return ((x + CELL_RANGE) * CELL_SPAN + (y + CELL_RANGE)) * CELL_SPAN + (z + CELL_RANGE);
}

function voxelAt(cell: number, color: Color): PaintedVoxel {
  const z = (cell % CELL_SPAN) - CELL_RANGE;
  const column = Math.floor(cell / CELL_SPAN);
  return {
    x: Math.floor(column / CELL_SPAN) - CELL_RANGE,
    y: (column % CELL_SPAN) - CELL_RANGE,
    z,
    color,
  };
}

export class VoxelBuilder {
  private readonly cells = new Map<number, Color>();

  set(x: number, y: number, z: number, c: Color): void {
    this.cells.set(cellOf(x, y, z), c);
  }

  del(x: number, y: number, z: number): void {
    this.cells.delete(cellOf(x, y, z));
  }

  get(x: number, y: number, z: number): Color | undefined {
    return this.cells.get(cellOf(x, y, z));
  }

  has(x: number, y: number, z: number): boolean {
    return this.cells.has(cellOf(x, y, z));
  }

  get size(): number {
    return this.cells.size;
  }

  // In painting order and live, like a Map: a voxel added mid-loop is visited too, a repainted
  // one keeps its place.
  *[Symbol.iterator](): IterableIterator<PaintedVoxel> {
    for (const [cell, color] of this.cells) yield voxelAt(cell, color);
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: Color): void {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) this.set(x, y, z, c);
      }
    }
  }
}

export type ModelCategory =
  | 'grounds'
  | 'lodging'
  | 'amenities'
  | 'leisure'
  | 'people'
  | 'sky'
  | 'sea'
  | 'litter'
  | 'props';

// people, sky, sea, litter and props never show: each lives in its own registry, so no
// OBJECT_TYPES entry carries them and the palette drops the empty shelves.
export const MODEL_CATEGORIES: readonly {
  readonly id: ModelCategory;
  readonly label: string;
}[] = [
  { id: 'grounds', label: 'Grounds' },
  { id: 'lodging', label: 'Lodging' },
  { id: 'amenities', label: 'Amenities' },
  { id: 'leisure', label: 'Leisure' },
  { id: 'people', label: 'People' },
  { id: 'sky', label: 'Sky' },
  { id: 'sea', label: 'Sea' },
  { id: 'litter', label: 'Litter' },
  { id: 'props', label: 'Props' },
];

export interface TileFootprint {
  readonly x: number;
  readonly z: number;
}

// x/z is the column the light hangs in, as a seat's is; y is a height, free to fall between layers.
export interface ModelLight {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly color: Color;
  readonly intensity: number;
  readonly distance: number; // voxels
}

// A pole the model paints, and the app flies a flag from: x/z is the pole's column and y the
// layer above its top. The flag's colour is the sea's, so the art leaves the cloth to the app.
export interface ModelFlag {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// The app draws smoke here while the fire below burns: x/z is the flue's middle, a point free to
// fall between columns, and y the layer above its cap.
export interface ModelSmoke {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: SmokeKind;
}

// A hearth burns while somebody is up at home, a kitchen while it is open, an oven before dawn.
export type SmokeKind = 'hearth' | 'kitchen' | 'oven';

// A luggage cart's bay in a stand: the middle of its floor, measured as a flag is. A cart waits
// in it facing `facing`; the list is in the order guests take them, the first bay emptying first.
export interface ModelCartBay {
  readonly x: number;
  readonly z: number;
  readonly facing: QuarterTurns;
}

export type PlacementGround = 'beach' | 'shore';

export interface ModelPlacement {
  readonly ground?: PlacementGround;
  readonly perResort?: { readonly min: number; readonly max: number };
}

export type QuarterTurns = 0 | 1 | 2 | 3;

export type SeatPose = 'sit' | 'lie';

// x/z is the column the hips fill and y the first free layer above the seat:
// hips, because a seated or lying figure has its feet on nothing.
export interface ModelSeat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  // Where the legs point, the one thing sitting and lying agree on, so a
  // lounger's seat faces the foot end of its mattress.
  readonly facing: QuarterTurns;
  readonly pose?: SeatPose;
  // Staff only: guests are never offered it, and a lifeguard is sent to sit here.
  readonly post?: 'lifeguard';
  // A spectator's seat: the venue's line is drawn here while it waits, never its visitors.
  readonly watches?: true;
}

// Where a visitor is drawn: `watcher` places are for the line, the rest for somebody at work, a
// `staff` place for a cleaner or a mechanic, a `crew` one for the venue's own hands behind it.
// Measured as a seat is, except that a standing spot's y is the layer the feet stand in.
export interface ModelSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: QuarterTurns;
  readonly pose?: SeatPose | 'stand';
  readonly for?: 'visitor' | 'watcher' | 'animator' | 'lifeguard' | 'staff' | 'crew';
  // A player's place in the venue's game, on the half of the court that is theirs.
  readonly game?: GameKind;
  readonly side?: 0 | 1;
  // Into the venue's lanes: the party playing that lane waits here.
  readonly lane?: number;
  // Drawn doing this rather than standing still; a swing hangs from the bar on layer `pivot`, and
  // tag is played over the `yard`'s cells by everybody at a spot sharing it.
  readonly act?: SpotAct | CrewAct;
  readonly pivot?: number;
  readonly yard?: ModelRect;
  // A `tables` server's round, walked in order and back from the spot.
  readonly stops?: readonly { readonly x: number; readonly z: number }[];
  // A gym's: run and jump on the spot, lift, or sit up on a mat lying with its legs to `facing`.
  readonly station?: Station;
  // Offered to a child before an adult.
  readonly child?: true;
}

export type SpotAct = 'swing' | 'dig' | 'tag' | 'play' | 'rinse';

// A crew spot's: shaking drinks, stirring at a stove, handing over the counter, or a round of
// the venue's tables with a tray.
export type CrewAct = 'shake' | 'cook' | 'serve' | 'tables';

export type Station = 'run' | 'jump' | 'lift' | 'mat';

export interface ModelRect {
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
}

// Open floor whose seated visitors get up and dance on it while a show is on, and whose venue's
// standing visitors cheer where they stand; y is the layer the feet stand in.
export interface ModelFloor extends ModelRect {
  readonly y: number;
}

export type GameKind = 'tennis' | 'basketball' | 'volleyball';

// Its length runs along x, so a net is a column of x and the hoops sit at either end.
// The voxel the flames rise from, and the light they cast once lit.
export interface ModelHearth {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly light: { readonly color: Color; readonly intensity: number; readonly distance: number };
}

export interface ModelCourt {
  // The outer lines, as inclusive voxel columns.
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  // The net's column and the layer of its top, which every ball over it clears.
  readonly net?: { readonly x: number; readonly top: number };
  // Each ring's middle, a point between columns, on the ring's own layer.
  readonly hoops?: readonly { readonly x: number; readonly y: number; readonly z: number }[];
}

// x/z is the doorway's middle so a turn cannot push it over a tile boundary.
// facing is the walk-out direction, declared because a corner door is ambiguous.
export type AreaKind = 'swim' | 'wade';

// Water visitors move about in. x/z/w/d are the wet cells, inside the coping.
export interface ModelArea {
  readonly kind: AreaKind;
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  // The ellipse inscribed in the rectangle, as poolWater's round basin is.
  readonly round?: true;
  // The water's top face, in model voxels.
  readonly surface: number;
  // How many visitors it holds; each is a place in declaration order.
  readonly places: number;
  readonly for?: 'child';
  // Laps run the long way; left out, swimmers wander.
  readonly laps?: boolean;
}

// `hang` goes hand over hand along a bar overhead, `drop` lets go of it.
export type LoopPose = 'walk' | 'climb' | 'slide' | 'swim' | 'hang' | 'drop';

// A swim point's y is the water's top face, as an area's surface is; a slide point's is the
// hips', as a seat's; any other the layer the feet stand in.
export interface ModelLoopPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  // How the rider moves on to the next point; the last one leads back to the first.
  readonly pose: LoopPose;
}

export interface ModelLoop {
  readonly points: readonly ModelLoopPoint[];
  readonly places: number;
  readonly for?: 'child';
}

export interface ModelPoint {
  readonly x: number;
  readonly z: number;
}

// A hole the venue's visitors play in turn, as columns: the ball rolls along `line`, tee first
// and cup last, bent round whatever stands on the felt.
export interface ModelLane {
  readonly line: readonly ModelPoint[];
  // The layer the players' feet stand in.
  readonly y: number;
  // Holed out, the party walks from the cup by these to the tee of lane `next`.
  readonly walk: readonly ModelPoint[];
  readonly next: number;
}

export type PlaceGroup = 'spots' | 'seats' | 'areas' | 'loops';

export interface ModelDoor {
  readonly x: number;
  readonly z: number;
  readonly facing: QuarterTurns;
}

export type GuestNeed = 'hunger' | 'thirst' | 'energy' | 'fun' | 'hygiene' | 'health';

// The wants. Health is a need but not a want: never drawn, never decayed, and left out here so
// the seeded draws and a guest's contentment stay over the five.
export const GUEST_NEEDS: readonly GuestNeed[] = ['hunger', 'thirst', 'energy', 'fun', 'hygiene'];

export type VenueRole = 'lodging' | 'food' | 'drink' | 'activity' | 'service';

export type Shelter = 'open' | 'covered';

export type SignKind =
  | 'food'
  | 'drink'
  | 'fun'
  | 'service'
  | 'restaurant'
  | 'bakery'
  | 'snack'
  | 'icecream'
  | 'shop'
  | 'coffee'
  | 'bar'
  | 'toilets'
  | 'shower'
  | 'cabins'
  | 'first-aid'
  | 'reception'
  | 'club'
  | 'games'
  | 'gym'
  | 'spa'
  | 'kids'
  | 'playground'
  | 'boats'
  | 'golf'
  | 'pool'
  | 'waterpark'
  | 'tennis'
  | 'basketball'
  | 'volleyball'
  | 'stage'
  | 'nightclub'
  | 'bonfire'
  | 'watersports'
  | 'massage'
  | 'mist';

export type ModelTending = 'water' | 'trim';

export type SoundKind =
  | 'cafe'
  | 'restaurant'
  | 'bar'
  | 'snack'
  | 'shop'
  | 'arcade'
  | 'gym'
  | 'spa'
  | 'pool'
  | 'kids'
  | 'tennis'
  | 'ballcourt'
  | 'minigolf'
  | 'boats'
  | 'reception'
  | 'restrooms'
  | 'massage'
  | 'mist'
  | 'watersports'
  | 'bonfire'
  | 'club'
  | 'fountain'
  | 'torch'
  | 'sail'
  | 'trees';

export interface NeedRelief {
  readonly need: GuestNeed;
  readonly amount: number;
}

export interface ModelVenue {
  readonly role: VenueRole;
  // The sign the app hangs over the door; left out, the role's own sign is shown.
  readonly sign?: SignKind;
  // Suggestions the game draws a venue's name from, in no order; left out, the venue goes by
  // its type until the player names it.
  readonly names?: readonly string[];
  readonly satisfies?: readonly NeedRelief[];
  readonly capacity: number;
  readonly dwellSeconds: { readonly min: number; readonly max: number };
  // Per visit, or per guest-night at a lodging.
  readonly price?: number;
  readonly beds?: number;
  // Optional on purpose: a venue without doors is entered from any walkable
  // tile touching it, so a new model works before it is measured.
  readonly doors?: readonly ModelDoor[];
  // Defaults to 'covered': a venue wrongly left open in a storm carries on,
  // one wrongly shut goes dark.
  readonly shelter?: Shelter;
  // Minutes of the day; closes before opens runs past midnight. Left out, it never shuts.
  readonly hours?: { readonly opens: number; readonly closes: number };
  // Arriving guests check in here before anything else.
  readonly receives?: boolean;
  // The chance, 0 to 1, that a visit sends somebody off holding something to throw away.
  readonly litter?: number;
  // An animator can put a show on here.
  readonly stage?: boolean;
  // The morning welcome may be held on this stage; one for children, like a playground, never is.
  // Read from the original, as a variant only looks different.
  readonly welcomes?: true;
  // A receiving venue only: how many a welcome drink holds when no stage welcomes, beside the
  // desk's own capacity. Read from the original.
  readonly lobby?: number;
  // A courier wheels its supplies in before breakfast. Read from the original, as a variant only
  // looks different.
  readonly deliveries?: true;
  // Music plays whenever it is open: its visitors dance and cheer with or without an animator.
  readonly dj?: true;
  // Guests go in the water here, so somebody should be watching.
  readonly bathing?: boolean;
  // 0 to 1 at a full house; how far it carries is the simulation's.
  readonly noise?: number;
  // 0 to 1 when filthy; a clean one does not smell.
  readonly smell?: number;
  // Guests come here to rest, so noise around it counts fully.
  readonly calm?: true;
  // Worth more to a guest the hotter the day.
  readonly cools?: true;
  // Visits between breakdowns, on average; absent, it never breaks.
  readonly reliability?: number;
  // In declaration order, the order visitors fill them in.
  readonly spots?: readonly ModelSpot[];
  readonly areas?: readonly ModelArea[];
  readonly loops?: readonly ModelLoop[];
  readonly lanes?: readonly ModelLane[];
  readonly floor?: ModelFloor;
  // Which kind of place visitors fill first; left out, spots, seats, areas, loops.
  readonly order?: readonly PlaceGroup[];
  // The prop a game here is played with, and the layer it is struck at.
  readonly ball?: { readonly model: string; readonly y: number };
  readonly court?: ModelCourt;
  // Where a fire burns while an event is held here: the app draws its flames and its light then,
  // and only then, so the pit stands cold by day and on a night with nothing booked.
  readonly hearth?: ModelHearth;
}

// Where the app letters the resort's name: a board facing +z or -z, letters standing in the
// layer in front of `surface`. Blank in the art, since the name is the player's.
export interface ModelNameplate {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly faces: readonly { readonly surface: number; readonly outward: 1 | -1 }[];
  readonly ink: Color;
}

export interface ModelDepot {
  readonly doors: readonly ModelDoor[];
}

export type MosaicSide = 'n' | 'e' | 's' | 'w';

export interface ModelMosaic {
  readonly style: string;
  readonly borders: readonly MosaicSide[];
}

export interface ModelRun {
  readonly style: string;
  readonly joins: readonly MosaicSide[];
}

export interface ModelFleet {
  // Sea model ids: craft never stand on a tile.
  readonly craft: string;
  readonly count: number;
  // A craft goes out only with a full crew, so these are its seats, or its tow's when it tows one.
  readonly riders: number;
  // A share of the crowd's walking speed, so a hire is the same part of the day at every speed.
  readonly pace: number;
  // Pulled on a rope behind each craft.
  readonly tows?: string;
}

export interface ModelHire {
  // In the order the hut lets them out: the first fleet is filled first.
  readonly fleets: readonly ModelFleet[];
}

export interface VoxelModelSource {
  readonly id: string;
  readonly label: string;
  readonly category: ModelCategory;
  readonly tiles: TileFootprint;
  readonly groundDecides?: boolean;
  // Stands on the terrain with no plate under it, so its tiles rather than its voxels give its
  // size: it keeps the place a plated model had, and a placement saved with that size.
  readonly onTerrain?: true;
  // Not a venue: a gate in the venue list would have guests queueing at it.
  readonly gateway?: boolean;
  // Staff only: shifts start here and cleaners restock here. Not a venue, so no guest goes in.
  readonly depot?: ModelDepot;
  // 0 to 1: how much nicer this makes the tiles around it. The reach is the simulation's,
  // so a model states only how strong it is.
  readonly scenery?: number;
  // Shades the sand under it: nobody resting there burns, and in a heatwave they look for it.
  // Not an obstacle on the sand, so its posts must stand clear of every pitch spot.
  readonly shade?: true;
  // What the app plays near it; silent when absent. A variant sounds like its original, so only
  // originals declare it.
  readonly sound?: SoundKind;
  // Derived from the model's size in prices.ts when omitted; declare it only where that is wrong.
  readonly cost?: number;
  // The rating a tycoon resort must hold for a week before it may build this; a variant inherits
  // its original's unless it declares its own, as with cost.
  readonly stars?: number;
  // Tiles a guest holding litter will look for this; 0 is not a bin.
  readonly binReach?: number;
  // A planting that grows untidy and a gardener puts right: a bed is watered, a hedge trimmed.
  readonly tended?: ModelTending;
  // Luggage carts it keeps for the guests, who push their bags on one between desk and room.
  readonly carts?: readonly ModelCartBay[];
  // The sides a run piece joins when laid unturned, north being z = 0: the app picks a piece and
  // its turn by which neighbours stand in the same style, as it does a mosaic's.
  readonly run?: ModelRun;
  // The sides a mosaic piece borders when laid unturned, north being z = 0: the app picks a piece
  // and its turn by which of its neighbours are another style.
  readonly mosaic?: ModelMosaic;
  readonly emissive?: readonly Color[];
  readonly water?: readonly Color[];
  // Declared rather than inferred from the palette: lanterns and shelters are
  // glass too but have no room behind them.
  readonly windows?: readonly Color[];
  // Painted apart from the model and meshed on their own, so hiding one leaves no hole in what it
  // touches: open while guests are up, furled at bedtime and in the rain.
  readonly canopy?: {
    readonly open: (builder: VoxelBuilder) => void;
    readonly furled: (builder: VoxelBuilder) => void;
  };
  readonly lights?: readonly ModelLight[];
  readonly flags?: readonly ModelFlag[];
  readonly smoke?: readonly ModelSmoke[];
  // Litter the sea leaves on the sand after a storm, never what a guest drops.
  readonly washedUp?: true;
  readonly seats?: readonly ModelSeat[];
  readonly placement?: ModelPlacement;
  readonly venue?: ModelVenue;
  // The craft the app puts on the sea in front of it, out while its visitors are. Only originals
  // declare it: a variant hires out its original's.
  readonly hire?: ModelHire;
  readonly nameplate?: ModelNameplate;
  // One voxel's edge in world voxels, for art painted finer than the world; the mesher grows or
  // shrinks it back, so width, height and depth stay in the model's own voxels.
  readonly scale?: number;
  readonly build: (builder: VoxelBuilder) => void;
}

export interface PaintedVoxel {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly color: Color;
}

export interface ModelCanopy {
  readonly open: readonly PaintedVoxel[];
  readonly furled: readonly PaintedVoxel[];
}

export interface VoxelModel {
  readonly id: string;
  readonly label: string;
  readonly category: ModelCategory;
  readonly tiles: TileFootprint;
  readonly groundDecides: boolean;
  readonly onTerrain: boolean;
  readonly gateway: boolean;
  readonly depot: ModelDepot | null;
  readonly scenery: number;
  readonly shade: boolean;
  readonly sound: SoundKind | null;
  readonly cost: number | null;
  readonly binReach: number;
  readonly tended: ModelTending | null;
  readonly run: ModelRun | null;
  readonly mosaic: ModelMosaic | null;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly voxels: readonly PaintedVoxel[];
  readonly emissive: readonly Color[];
  readonly water: readonly Color[];
  readonly windows: readonly Color[];
  readonly canopy: ModelCanopy | null;
  readonly lights: readonly ModelLight[];
  readonly seats: readonly (ModelSeat & { readonly pose: SeatPose })[];
  readonly placement: ModelPlacement;
  readonly venue: ModelVenue | null;
  readonly hire: ModelHire | null;
  readonly nameplate: ModelNameplate | null;
  readonly scale?: number;
  // Left out where absent, so facts.json only grows on the models that have them.
  readonly flags?: readonly ModelFlag[];
  readonly smoke?: readonly ModelSmoke[];
  readonly carts?: readonly ModelCartBay[];
  readonly washedUp?: true;
  readonly stars?: number;
}

export const TILE_VOXELS = 16;

// The stair model is authored to climb exactly this far across one tile.
export const LEVEL_VOXELS = 8;

// path.ts and boardwalk.ts fill their lowest two layers; stairs.ts starts one
// tread above that, which is what makes a flight meet the paving.
export const PAVING_VOXELS = 2;

// Paving plus a metre, so a span over flush inland water reads as a bridge; a
// full level would make a humpback over a two-tile river.
export const BRIDGE_VOXELS = 6;

export function defineModel(source: VoxelModelSource): VoxelModelSource {
  return source;
}

function seatFrom(
  seat: ModelSeat,
  minX: number,
  minY: number,
  minZ: number,
): ModelSeat & { readonly pose: SeatPose } {
  const placed = {
    x: seat.x - minX,
    y: seat.y - minY,
    z: seat.z - minZ,
    facing: seat.facing,
    pose: seat.pose ?? 'sit',
  };
  return {
    ...placed,
    ...(seat.post ? { post: seat.post } : {}),
    ...(seat.watches ? { watches: seat.watches } : {}),
  };
}

// Moved with the voxels as the seats are, or a model painted off the origin draws its visitors
// off its floor.
function venueFrom(venue: ModelVenue, minX: number, minY: number, minZ: number): ModelVenue {
  const moved = <T extends { readonly x: number; readonly z: number }>(at: T): T => ({
    ...at,
    x: at.x - minX,
    z: at.z - minZ,
  });
  return {
    ...venue,
    ...(venue.spots
      ? {
          spots: venue.spots.map((spot) => ({
            ...moved(spot),
            y: spot.y - minY,
            ...(spot.pivot === undefined ? {} : { pivot: spot.pivot - minY }),
            ...(spot.yard ? { yard: moved(spot.yard) } : {}),
            ...(spot.stops ? { stops: spot.stops.map(moved) } : {}),
          })),
        }
      : {}),
    ...(venue.areas
      ? { areas: venue.areas.map((area) => ({ ...moved(area), surface: area.surface - minY })) }
      : {}),
    ...(venue.loops
      ? {
          loops: venue.loops.map((loop) => ({
            ...loop,
            points: loop.points.map((point) => ({ ...moved(point), y: point.y - minY })),
          })),
        }
      : {}),
    ...(venue.lanes
      ? {
          lanes: venue.lanes.map((lane) => ({
            ...lane,
            y: lane.y - minY,
            line: lane.line.map(moved),
            walk: lane.walk.map(moved),
          })),
        }
      : {}),
    ...(venue.floor ? { floor: { ...moved(venue.floor), y: venue.floor.y - minY } } : {}),
    ...(venue.ball ? { ball: { ...venue.ball, y: venue.ball.y - minY } } : {}),
    ...(venue.court ? { court: courtFrom(venue.court, minX, minY, minZ) } : {}),
    ...(venue.hearth ? { hearth: { ...moved(venue.hearth), y: venue.hearth.y - minY } } : {}),
  };
}

function courtFrom(court: ModelCourt, minX: number, minY: number, minZ: number): ModelCourt {
  return {
    x0: court.x0 - minX,
    x1: court.x1 - minX,
    z0: court.z0 - minZ,
    z1: court.z1 - minZ,
    ...(court.net ? { net: { x: court.net.x - minX, top: court.net.top - minY } } : {}),
    ...(court.hoops
      ? {
          hoops: court.hoops.map((hoop) => ({
            x: hoop.x - minX,
            y: hoop.y - minY,
            z: hoop.z - minZ,
          })),
        }
      : {}),
  };
}

function nameplateFrom(
  plate: ModelNameplate | undefined,
  minX: number,
  minY: number,
  minZ: number,
): ModelNameplate | null {
  if (!plate) return null;
  return {
    x0: plate.x0 - minX,
    x1: plate.x1 - minX,
    y0: plate.y0 - minY,
    y1: plate.y1 - minY,
    faces: plate.faces.map((face) => ({ ...face, surface: face.surface - minZ })),
    ink: plate.ink,
  };
}

function defaultsOf(source: VoxelModelSource) {
  return {
    groundDecides: source.groundDecides ?? false,
    onTerrain: source.onTerrain === true,
    gateway: source.gateway ?? false,
    depot: source.depot ?? null,
    sound: source.sound ?? null,
    cost: source.cost ?? null,
    mosaic: source.mosaic ?? null,
  };
}

// What a fixture does for the guests around it, none of it by default.
function servicesOf(source: VoxelModelSource) {
  return {
    scenery: source.scenery ?? 0,
    shade: source.shade === true,
    binReach: source.binReach ?? 0,
    tended: source.tended ?? null,
  };
}

const paintedBy = (build: (builder: VoxelBuilder) => void): PaintedVoxel[] => {
  const builder = new VoxelBuilder();
  build(builder);
  return [...builder];
};

// The terrain's top lies a layer and a half above the bench, so a model with no plate stands a
// layer up and sinks its foot half a layer into the ground rather than floating over it.
export const ON_TERRAIN_LIFT = 1;

function boundsOf(source: VoxelModelSource, painted: readonly (readonly PaintedVoxel[])[]) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const voxels of painted) {
    for (const { x, y, z } of voxels) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      maxZ = Math.max(maxZ, z);
    }
  }
  if (source.onTerrain) {
    minY -= ON_TERRAIN_LIFT;
    const tile = TILE_VOXELS / (source.scale ?? 1);
    minX = Math.min(minX, 0);
    minZ = Math.min(minZ, 0);
    maxX = Math.max(maxX, source.tiles.x * tile - 1);
    maxZ = Math.max(maxZ, source.tiles.z * tile - 1);
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

export function buildModel(source: VoxelModelSource): VoxelModel {
  const painted = paintedBy(source.build);
  if (painted.length === 0) throw new Error(`Model "${source.id}" painted no voxels`);
  const open = source.canopy ? paintedBy(source.canopy.open) : [];
  const furled = source.canopy ? paintedBy(source.canopy.furled) : [];

  const { minX, minY, minZ, maxX, maxY, maxZ } = boundsOf(source, [painted, open, furled]);

  const shifted = (voxels: readonly PaintedVoxel[]): PaintedVoxel[] =>
    voxels
      .map((voxel) => ({
        x: voxel.x - minX,
        y: voxel.y - minY,
        z: voxel.z - minZ,
        color: voxel.color,
      }))
      .toSorted((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  const voxels = shifted(painted);

  const model = withScale(source, {
    id: source.id,
    label: source.label,
    category: source.category,
    tiles: source.tiles,
    ...defaultsOf(source),
    ...servicesOf(source),
    run: source.run ?? null,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    depth: maxZ - minZ + 1,
    voxels,
    emissive: [...new Set(source.emissive ?? [])],
    water: [...new Set(source.water ?? [])],
    windows: [...new Set(source.windows ?? [])],
    canopy: source.canopy ? { open: shifted(open), furled: shifted(furled) } : null,
    lights: (source.lights ?? []).map((light) => ({
      x: light.x - minX,
      y: light.y - minY,
      z: light.z - minZ,
      color: light.color,
      intensity: light.intensity,
      distance: light.distance,
    })),
    seats: (source.seats ?? []).map((seat) => seatFrom(seat, minX, minY, minZ)),
    placement: source.placement ?? {},
    venue: source.venue ? venueFrom(source.venue, minX, minY, minZ) : null,
    hire: source.hire ?? null,
    nameplate: nameplateFrom(source.nameplate, minX, minY, minZ),
  });
  return withFlags(source, model, { x: minX, y: minY, z: minZ });
}

const withScale = (source: VoxelModelSource, model: VoxelModel): VoxelModel =>
  source.scale === undefined ? model : { ...model, scale: source.scale };

function withFlags(
  source: VoxelModelSource,
  model: VoxelModel,
  min: { readonly x: number; readonly y: number; readonly z: number },
): VoxelModel {
  const flags = source.flags?.map((flag) => ({
    x: flag.x - min.x,
    y: flag.y - min.y,
    z: flag.z - min.z,
  }));
  const smoke = source.smoke?.map((flue) => ({
    x: flue.x - min.x,
    y: flue.y - min.y,
    z: flue.z - min.z,
    kind: flue.kind,
  }));
  const carts = source.carts?.map((bay) => ({ ...bay, x: bay.x - min.x, z: bay.z - min.z }));
  return {
    ...model,
    ...(flags && flags.length > 0 ? { flags } : {}),
    ...(smoke && smoke.length > 0 ? { smoke } : {}),
    ...(carts && carts.length > 0 ? { carts } : {}),
    ...(source.washedUp ? { washedUp: true as const } : {}),
    ...(source.stars === undefined ? {} : { stars: source.stars }),
  };
}

// As it stands by day; the furled canopy is only ever drawn in its place.
export const dayVoxelsOf = (
  model: Pick<VoxelModel, 'voxels'> & { readonly canopy?: ModelCanopy | null },
): readonly PaintedVoxel[] =>
  model.canopy ? [...model.voxels, ...model.canopy.open] : model.voxels;

export const allVoxelsOf = (model: VoxelModel): readonly PaintedVoxel[] =>
  model.canopy ? [...model.voxels, ...model.canopy.open, ...model.canopy.furled] : model.voxels;

export interface ModelFacts extends Omit<VoxelModel, 'voxels' | 'canopy'> {
  readonly voxelCount: number;
  readonly dayVoxelCount: number;
  readonly dominantColor: Color;
  // Per tile of the model's own grid, row by row, the top of its highest solid layer; 0 for none.
  readonly solidTops: readonly number[];
  // x, top, z of a flat spot high on each model tile that has one, in the model's own voxels.
  readonly perches: readonly number[];
  // As perches, but low enough for a cat to jump to and never on leaves.
  readonly ledges: readonly number[];
  readonly turnless: boolean;
  // Tile voxels between the edge of its footprint and the nearest of its lowest layers; 0 for a
  // model on a plate, whose plate is its foot.
  readonly footInset: number;
}

// A quarter of a tile's cells: a roof, a floor or a hedge fills that, a lamp post or a court's
// fence does not, though filled share over the whole model cannot tell a lamp from a court.
const SOLID_CELLS = (TILE_VOXELS * TILE_VOXELS) / 4;

export function solidTopsOf(
  model: Pick<VoxelModel, 'width' | 'height' | 'depth' | 'voxels'>,
): number[] {
  const across = Math.ceil(model.width / TILE_VOXELS);
  const deep = Math.ceil(model.depth / TILE_VOXELS);
  const layers = Math.max(1, model.height);
  const filled = new Int32Array(across * deep * layers);
  for (const { x, y, z } of model.voxels) {
    const tile = Math.floor(z / TILE_VOXELS) * across + Math.floor(x / TILE_VOXELS);
    filled[tile * layers + y]!++;
  }
  return Array.from({ length: across * deep }, (_, tile) => {
    for (let y = layers - 1; y >= 0; y--)
      if (filled[tile * layers + y]! >= SOLID_CELLS) return y + 1;
    return 0;
  });
}

// Off the ground by more than a person's height: lower is a deck, a court or a hedge.
const PERCH_LAYERS = 12;
// Layers a perch may stand above its tile's solid top: a parapet or a ridge, not a post or a lamp.
const ROOF_DEPTH = 4;

type PerchModel = Pick<VoxelModel, 'width' | 'height' | 'depth' | 'voxels' | 'scale'> & {
  readonly canopy?: ModelCanopy | null;
};

// A canopy opens and furls over its columns, so nothing stands there: -1 marks them.
function columnTopsOf(model: PerchModel): Int16Array {
  const tops = new Int16Array(model.width * model.depth);
  for (const { x, y, z } of model.voxels) {
    const cell = z * model.width + x;
    tops[cell] = Math.max(tops[cell]!, y + 1);
  }
  for (const { x, z } of [...(model.canopy?.open ?? []), ...(model.canopy?.furled ?? [])]) {
    tops[z * model.width + x] = -1;
  }
  return tops;
}

const topAt = (tops: Int16Array, width: number, x: number, z: number): number =>
  x < 0 || x >= width || z < 0 || z * width >= tops.length ? -1 : tops[z * width + x]!;

// Level with both neighbours along one axis: a ridge, a parapet or a flat roof, not a slope.
function isLevel(tops: Int16Array, width: number, x: number, z: number): boolean {
  const top = topAt(tops, width, x, z);
  const along = topAt(tops, width, x - 1, z) === top && topAt(tops, width, x + 1, z) === top;
  return along || (topAt(tops, width, x, z - 1) === top && topAt(tops, width, x, z + 1) === top);
}

interface Perch {
  readonly top: number;
  readonly off: number;
  readonly x: number;
  readonly z: number;
}

const offMiddle = (at: number): number =>
  Math.abs(at + 0.5 - (Math.floor(at / TILE_VOXELS) + 0.5) * TILE_VOXELS);

const outranks = (held: Perch | undefined, top: number, off: number): boolean =>
  held !== undefined && (held.top > top || (held.top === top && held.off <= off));

// The highest accepted level cell over each tile, the one nearest its middle among equals.
function bestPerTile(
  model: PerchModel,
  tops: Int16Array,
  accepts: (cell: number, top: number, tile: number) => boolean,
  level: typeof isLevel = isLevel,
): number[] {
  const { width, depth } = model;
  const across = Math.ceil(width / TILE_VOXELS);
  const best = new Map<number, Perch>();
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const cell = z * width + x;
      const top = tops[cell]!;
      const tile = Math.floor(z / TILE_VOXELS) * across + Math.floor(x / TILE_VOXELS);
      if (!accepts(cell, top, tile)) continue;
      const off = offMiddle(x) + offMiddle(z);
      if (!level(tops, width, x, z) || outranks(best.get(tile), top, off)) continue;
      best.set(tile, { top, off, x, z });
    }
  }
  return [...best.values()].flatMap(({ top, x, z }) => [x + 0.5, top, z + 0.5]);
}

export function perchesOf(model: PerchModel): number[] {
  if ((model.scale ?? 1) !== 1) return [];
  const roofs = solidTopsOf(model);
  return bestPerTile(
    model,
    columnTopsOf(model),
    (_cell, top, tile) => top >= PERCH_LAYERS && top - roofs[tile]! <= ROOF_DEPTH,
  );
}

// A cat's jump: a stone wall, a bed's rim or a kiosk roof; lower is a plate, higher a house.
const LEDGE_LAYERS = { low: 5, high: 16 } as const;

const LEAVES: ReadonlySet<Color> = new Set([
  ...Object.values(PALETTE.foliage),
  ...Object.values(PALETTE.grass),
  ...Object.values(LEAF),
]);

// A hedge or a crown gives under a cat, so a column topped with leaves is no ledge.
function leafyColumnsOf(model: PerchModel): Uint8Array {
  const tops = new Int16Array(model.width * model.depth).fill(-1);
  const leafy = new Uint8Array(model.width * model.depth);
  for (const { x, y, z, color } of model.voxels) {
    const cell = z * model.width + x;
    if (y <= tops[cell]!) continue;
    tops[cell] = y;
    leafy[cell] = LEAVES.has(color) ? 1 : 0;
  }
  return leafy;
}

// Level both ways, so a cat has room to sit: a lamp, a sign board or a bench's back is too thin.
function isRoomy(tops: Int16Array, width: number, x: number, z: number): boolean {
  const top = topAt(tops, width, x, z);
  const along = topAt(tops, width, x - 1, z) === top && topAt(tops, width, x + 1, z) === top;
  return along && topAt(tops, width, x, z - 1) === top && topAt(tops, width, x, z + 1) === top;
}

export function ledgesOf(model: PerchModel): number[] {
  if ((model.scale ?? 1) !== 1) return [];
  const leafy = leafyColumnsOf(model);
  return bestPerTile(
    model,
    columnTopsOf(model),
    (cell, top) => top >= LEDGE_LAYERS.low && top <= LEDGE_LAYERS.high && leafy[cell] !== 1,
    isRoomy,
  );
}

// A seat, a light or a sign faces somewhere even on a symmetric model, so any of them rules it out.
export function turnlessOf(model: VoxelModel): boolean {
  const { width: across, depth: deep } = model;
  if (across !== deep || model.seats.length > 0 || model.lights.length > 0) return false;
  if (model.venue || model.hire || model.nameplate) return false;
  const voxels = allVoxelsOf(model);
  const painted = new Map(voxels.map(({ x, y, z, color }) => [`${x},${y},${z}`, color]));
  return voxels.every(({ x, y, z, color }) => painted.get(`${deep - 1 - z},${y},${x}`) === color);
}

// A terrace step's height: what stands lower than this over a sloped edge hangs in the air.
const FOOT_LAYERS = 8;

export function footInsetOf(model: VoxelModel): number {
  if (!model.onTerrain) return 0;
  const tile = TILE_VOXELS / (model.scale ?? 1);
  const across = model.tiles.x * tile;
  const deep = model.tiles.z * tile;
  const low = ON_TERRAIN_LIFT + FOOT_LAYERS / (model.scale ?? 1);
  let inset = Infinity;
  for (const { x, y, z } of dayVoxelsOf(model)) {
    if (y >= low) continue;
    inset = Math.min(inset, x, z, across - 1 - x, deep - 1 - z);
  }
  if (inset === Infinity) return TILE_VOXELS / 2;
  return Math.max(0, inset * (model.scale ?? 1));
}

// The swatch colour: the colour painted most by day; a tie goes to the colour met first.
function dominantColorOf(model: VoxelModel): Color {
  const counts = new Map<Color, number>();
  for (const voxels of [model.voxels, model.canopy?.open ?? []]) {
    for (const voxel of voxels) counts.set(voxel.color, (counts.get(voxel.color) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = -1;
  for (const [color, count] of counts) {
    if (count > bestCount) {
      best = color;
      bestCount = count;
    }
  }
  return best;
}

// Everything the page and the prep worker know about a model; only the mesh worker needs voxels.
// Pure, so a model made at runtime gets its facts the same way the committed file does.
export function factsOf(model: VoxelModel): ModelFacts {
  const { voxels, canopy, ...facts } = model;
  return {
    ...facts,
    voxelCount: voxels.length,
    dayVoxelCount: voxels.length + (canopy?.open.length ?? 0),
    dominantColor: dominantColorOf(model),
    solidTops: solidTopsOf(model),
    perches: perchesOf(model),
    ledges: ledgesOf(model),
    turnless: turnlessOf(model),
    footInset: footInsetOf(model),
  };
}
