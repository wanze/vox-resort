import { describe, expect, it } from 'vitest';
import { RESTING } from '../../crowd/domain/crowd';
import { EXTRA_PROP, standing } from '../../extras/domain/extras';
import { EXTRA_VOXELS_PER_HOUR } from '../../extras/domain/walkTo';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import {
  DELIVERY_APART_HOURS,
  DELIVERY_HOURS,
  deliveryRounds,
  droppedBy,
  stepCourier,
  wayFromGate,
  type DeliveryStop,
} from './deliveries';

// A straight walk in from the gate at the origin, `hours` long.
function stop(key: string, hours: number): DeliveryStop {
  const far = hours * EXTRA_VOXELS_PER_HOUR;
  return {
    key,
    way: [
      { x: 0, y: 2, z: 0 },
      { x: 0, y: 2, z: far / 2 },
      { x: 0, y: 2, z: far },
    ],
    faceX: 16,
    faceZ: far,
  };
}

const STOPS = [
  stop('bakery', 0.4),
  stop('supermarket', 1.2),
  stop('coffee', 0.1),
  stop('bar', 0.7),
];

describe('deliveryRounds', () => {
  it('sends one courier to every stop, dropping inside the window and done by its end', () => {
    const rounds = deliveryRounds(STOPS, 3);
    expect(rounds.map((round) => round.stop).toSorted()).toEqual([0, 1, 2, 3]);
    for (const round of rounds) {
      expect(round.dropAt).toBeGreaterThanOrEqual(DELIVERY_HOURS.from);
      expect(droppedBy(round)).toBeLessThanOrEqual(DELIVERY_HOURS.to);
    }
  });

  it('keeps every two drops at least four minutes apart, however many stops', () => {
    const many = Array.from({ length: 40 }, (_, index) => stop(`shop-${index}`, 0.3));
    for (const stops of [STOPS, many]) {
      const drops = deliveryRounds(stops, 11)
        .map((round) => round.dropAt)
        .toSorted((a, b) => a - b);
      for (let index = 1; index < drops.length; index++) {
        expect(drops[index]! - drops[index - 1]!).toBeGreaterThanOrEqual(
          DELIVERY_APART_HOURS - 1e-9,
        );
      }
    }
  });

  it('sets out early enough to be at the door for the drop', () => {
    const walks = [0.4, 1.2, 0.1, 0.7];
    for (const round of deliveryRounds(STOPS, 5)) {
      expect(round.dropAt - round.leaveAt).toBeCloseTo(walks[round.stop]!);
    }
  });

  it('staggers them differently from one day to the next, and the same on a replay', () => {
    const drops = (day: number) => deliveryRounds(STOPS, day).map((round) => round.dropAt);
    expect(drops(4)).toEqual(drops(4));
    expect(drops(4)).not.toEqual(drops(5));
  });

  it('skips a stop the gate does not reach', () => {
    const cutOff = { ...stop('island', 0.2), way: [] };
    expect(deliveryRounds([cutOff, STOPS[0]!], 1).map((round) => round.stop)).toEqual([1]);
  });
});

describe('stepCourier', () => {
  const [round] = deliveryRounds([stop('bakery', 0.5)], 2);

  it('is off the plot before setting out and after coming back', () => {
    const at = standing();
    expect(stepCourier(round!, round!.leaveAt - 0.01, at)).toBe(false);
    expect(stepCourier(round!, round!.dropAt + 2, at)).toBe(false);
  });

  it('wheels the crates in loaded, stands at the door, and goes back with the truck empty', () => {
    const at = standing();
    expect(stepCourier(round!, (round!.leaveAt + round!.dropAt) / 2, at)).toBe(true);
    expect([at.prop, at.pose]).toEqual([EXTRA_PROP.handTruck, RESTING.none]);
    expect(stepCourier(round!, round!.dropAt + 0.01, at)).toBe(true);
    expect(at.pose).toBe(RESTING.standing);
    expect(stepCourier(round!, droppedBy(round!) + 0.1, at)).toBe(true);
    expect([at.prop, at.pose]).toEqual([EXTRA_PROP.handTruckEmpty, RESTING.none]);
    expect(at.z).toBeLessThan(0.5 * EXTRA_VOXELS_PER_HOUR);
  });
});

describe('wayFromGate', () => {
  // A street of tiles along x: a gate over the first two, a shop's door at the far end.
  const network = walkNetworkFor({
    paved: Array.from({ length: 8 }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 })),
    levelOf: () => 0,
    shore: null,
    tilesX: 8,
  });
  const nodeAt = (tileX: number): number =>
    network.nodes.findIndex((node) => node.tileX === tileX && node.tileZ === 0);
  const door = nodeAt(7);

  it('comes in through the nearest gate from its far side, down to the door', () => {
    const near = [nodeAt(4), nodeAt(5)];
    const far = [nodeAt(0), nodeAt(1)];
    const way = wayFromGate(network, [door], [far, near]);
    const tiles = way.map((point) => Math.floor(point.x / 16));
    expect(tiles).toEqual([4, 5, 6, 7]);
  });

  it('is empty with no door or no gate reaching it', () => {
    expect(wayFromGate(network, [], [[nodeAt(0)]])).toEqual([]);
    expect(wayFromGate(network, [door], [])).toEqual([]);
  });
});
