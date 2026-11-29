// Where a cart waits in its stand, in world voxels, facing as the crowd field turns a figure.
export interface CartBay {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

// Its bays in the order guests take them; x and z are its middle, for the nearest stand.
export interface CartStand {
  readonly key: string;
  readonly x: number;
  readonly z: number;
  readonly bays: readonly CartBay[];
}

// Where its pusher stood and faced when they left it at their door: the cart is before them.
export interface ParkedCart {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly until: number;
  readonly stand: string;
}

interface Returning {
  readonly at: number;
  readonly stand: string;
}

export interface CartPool {
  readonly parked: readonly ParkedCart[];
  freeAt(stand: CartStand): number;
  // From the nearest stand with a cart in it; false when every stand is empty.
  take(person: number, stands: readonly CartStand[], x: number, z: number): boolean;
  // Wheeled back by the staff, and in its bay again by `at`. Only for someone pushing one.
  giveBack(person: number, at: number): void;
  park(person: number, spot: Omit<ParkedCart, 'stand'>): void;
  collect(at: number): void;
}

// None of it is saved: a load finds every stand full, and a cart pushed across it belongs to no
// stand, so it is drawn where it is left and then gone.
export function createCartPool(): CartPool {
  const pushed = new Map<number, string>();
  const returning: Returning[] = [];
  const parked: ParkedCart[] = [];

  const outOf = (key: string): number => {
    let out = 0;
    for (const stand of pushed.values()) if (stand === key) out++;
    for (const each of returning) if (each.stand === key) out++;
    for (const each of parked) if (each.stand === key) out++;
    return out;
  };
  const letGo = (person: number): string => {
    const stand = pushed.get(person) ?? '';
    pushed.delete(person);
    return stand;
  };
  const freeAt = (stand: CartStand): number => Math.max(0, stand.bays.length - outOf(stand.key));

  return {
    parked,
    freeAt,
    take(person, stands, x, z) {
      let best: CartStand | null = null;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const stand of stands) {
        const distance = (stand.x - x) ** 2 + (stand.z - z) ** 2;
        if (distance >= bestDistance || freeAt(stand) === 0) continue;
        best = stand;
        bestDistance = distance;
      }
      if (!best) return false;
      pushed.set(person, best.key);
      return true;
    },
    giveBack(person, at) {
      returning.push({ at, stand: letGo(person) });
    },
    park(person, spot) {
      parked.push({ ...spot, stand: letGo(person) });
    },
    collect(at) {
      for (let each = returning.length - 1; each >= 0; each--) {
        if (returning[each]!.at <= at) returning.splice(each, 1);
      }
      for (let each = parked.length - 1; each >= 0; each--) {
        if (parked[each]!.until <= at) parked.splice(each, 1);
      }
    },
  };
}
