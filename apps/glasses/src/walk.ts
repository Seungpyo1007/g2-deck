import {
  AppLocationAccuracy,
  type AppLocation,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';

export interface WalkSnapshot {
  active: boolean;
  startedAt: number;
  distanceM: number;
  /** Accuracy of the latest fix in metres, null before the first fix. */
  accuracyM: number | null;
  /** Step count for today when the walk started, when a step source exists. */
  stepsAtStart: number | null;
  /** One line describing the walk that just ended. */
  lastSummary: string;
  error: string;
}

export interface FinishedWalk {
  startedAt: number;
  endedAt: number;
  distanceM: number;
}

const MAX_ACCURACY_M = 35;
const MIN_MOVE_M = 3;
/** Faster than this between two fixes is treated as a GPS jump. */
const MAX_SPEED_MPS = 8;

/** Great-circle distance in metres. */
export function haversine(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

interface Fix {
  latitude: number;
  longitude: number;
  at: number;
}

/** Accumulates distance from location fixes, ignoring inaccurate fixes, jitter and jumps. */
export class DistanceMeter {
  distanceM = 0;
  private last: Fix | undefined;

  add(latitude: number, longitude: number, accuracyM: number | undefined, at: number): void {
    if (accuracyM !== undefined && accuracyM > MAX_ACCURACY_M) return;
    if (!this.last) {
      this.last = { latitude, longitude, at };
      return;
    }
    const moved = haversine(this.last.latitude, this.last.longitude, latitude, longitude);
    if (moved < MIN_MOVE_M) return;
    const seconds = Math.max(1, (at - this.last.at) / 1000);
    if (moved / seconds <= MAX_SPEED_MPS) this.distanceM += moved;
    // A jump still moves the reference point, so tracking resumes from the new position.
    this.last = { latitude, longitude, at };
  }
}

/** Tracks one walk at a time with the phone's GPS. */
export class WalkTracker {
  snapshot: WalkSnapshot = {
    active: false,
    startedAt: 0,
    distanceM: 0,
    accuracyM: null,
    stepsAtStart: null,
    lastSummary: '',
    error: '',
  };
  onChange: () => void = () => undefined;

  private meter = new DistanceMeter();
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly bridge: EvenAppBridge) {}

  async start(stepsNow: number | null): Promise<void> {
    if (this.snapshot.active) return;
    this.meter = new DistanceMeter();
    this.snapshot = {
      active: true,
      startedAt: Date.now(),
      distanceM: 0,
      accuracyM: null,
      stepsAtStart: stepsNow,
      lastSummary: '',
      error: '',
    };
    this.onChange();
    this.unsubscribe = this.bridge.onAppLocationChanged((location) => this.onLocation(location));
    let started = false;
    try {
      started = await this.bridge.startAppLocationUpdates({
        accuracy: AppLocationAccuracy.High,
        intervalMs: 3000,
        distanceFilter: 3,
      });
    } catch {
      started = false;
    }
    if (!started) {
      this.cleanup();
      this.snapshot = { ...this.snapshot, active: false, error: 'Location is not available' };
      this.onChange();
    }
  }

  /** Ends the walk and returns it, or null when none was active. */
  stop(): FinishedWalk | null {
    if (!this.snapshot.active) return null;
    this.cleanup();
    const finished = {
      startedAt: this.snapshot.startedAt,
      endedAt: Date.now(),
      distanceM: Math.round(this.snapshot.distanceM),
    };
    const minutes = Math.round((finished.endedAt - finished.startedAt) / 60_000);
    this.snapshot = {
      ...this.snapshot,
      active: false,
      lastSummary: `Last walk: ${(finished.distanceM / 1000).toFixed(2)} km in ${minutes} min`,
    };
    this.onChange();
    return finished;
  }

  private onLocation(location: AppLocation): void {
    if (!this.snapshot.active) return;
    this.meter.add(
      location.latitude,
      location.longitude,
      location.accuracy,
      location.timestamp ?? Date.now(),
    );
    this.snapshot = {
      ...this.snapshot,
      distanceM: this.meter.distanceM,
      accuracyM: location.accuracy ?? null,
    };
    this.onChange();
  }

  private cleanup(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    void this.bridge.stopAppLocationUpdates().catch(() => undefined);
  }
}
