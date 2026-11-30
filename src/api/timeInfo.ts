/**
 * `GET /time/info` across node versions.
 *
 * 0.3.x: `{ slot_duration_ms, genesis_time_unix_ms, current_slot, current_epoch, slots_per_epoch }`.
 * 0.4.0: `{ genesis_time: "<RFC 3339>", current_slot, current_epoch,
 *          era_timings: { "<start epoch>": { slot_duration_ms, slots_per_epoch }, … } }`
 *        (upstream `nodes/api-common/src/lib.rs`; eras keyed by the epoch each starts at,
 *        the first at epoch 0).
 *
 * `normalizeTimeInfo` turns either into one `TimeInfo`. It keeps the 0.3.x field names
 * (filled from the current era) so simple readers keep working, and adds `eras` for the
 * era-aware helpers `slotToMs` / `slotToEpoch`, which callers should prefer.
 */
import type { Era, RawTimeInfo, TimeInfo } from "./types";

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

/** Eras in order, each with its first slot and the ms offset of that slot from genesis. */
function buildEras(
  timings: Record<string, { slot_duration_ms?: unknown; slots_per_epoch?: unknown }>,
): Era[] {
  const entries = Object.entries(timings)
    .map(([k, v]) => ({
      startEpoch: num(k),
      slotDurationMs: num(v?.slot_duration_ms),
      slotsPerEpoch: num(v?.slots_per_epoch),
    }))
    .filter(
      (e): e is { startEpoch: number; slotDurationMs: number; slotsPerEpoch: number } =>
        e.startEpoch !== undefined &&
        e.slotDurationMs !== undefined &&
        e.slotsPerEpoch !== undefined &&
        e.slotsPerEpoch > 0,
    )
    .sort((a, b) => a.startEpoch - b.startEpoch);

  const eras: Era[] = [];
  let startSlot = 0;
  let startOffsetMs = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (i > 0) {
      const prev = entries[i - 1];
      const slots = (e.startEpoch - prev.startEpoch) * prev.slotsPerEpoch;
      startSlot += slots;
      startOffsetMs += slots * prev.slotDurationMs;
    }
    eras.push({ ...e, startSlot, startOffsetMs });
  }
  return eras;
}

/** Normalize a 0.3.x or 0.4.0 `/time/info` body. Unknown parts become NaN / an empty `eras`. */
export function normalizeTimeInfo(raw: RawTimeInfo | null | undefined): TimeInfo {
  const r = (raw ?? {}) as Record<string, unknown>;
  const currentSlot = num(r.current_slot) ?? NaN;
  const currentEpoch = num(r.current_epoch) ?? NaN;

  let genesisMs = num(r.genesis_time_unix_ms);
  if (genesisMs === undefined && typeof r.genesis_time === "string") {
    const t = Date.parse(r.genesis_time);
    if (Number.isFinite(t)) genesisMs = t;
  }

  let eras: Era[];
  if (r.era_timings && typeof r.era_timings === "object") {
    eras = buildEras(r.era_timings as Record<string, never>);
  } else {
    const d = num(r.slot_duration_ms);
    const s = num(r.slots_per_epoch);
    eras =
      d !== undefined
        ? // 0.2.x had no slots_per_epoch: keep one era; epoch maths then returns -1.
          [{ startEpoch: 0, slotDurationMs: d, slotsPerEpoch: s ?? 0, startSlot: 0, startOffsetMs: 0 }]
        : [];
  }

  const cur = Number.isFinite(currentSlot) ? eraForSlot(eras, currentSlot) : eras[eras.length - 1];
  return {
    genesis_time_unix_ms: genesisMs ?? NaN,
    current_slot: currentSlot,
    current_epoch: currentEpoch,
    slot_duration_ms: cur?.slotDurationMs ?? NaN,
    slots_per_epoch: cur?.slotsPerEpoch ?? NaN,
    eras,
  };
}

function eraForSlot(eras: Era[], slot: number): Era | undefined {
  let found: Era | undefined;
  for (const e of eras) {
    if (e.startSlot <= slot) found = e;
    else break;
  }
  return found;
}

/** Eras of a `TimeInfo`, synthesizing one from the flat fields for hand-built objects. */
function erasOf(time: TimeInfo): Era[] {
  if (time.eras && time.eras.length) return time.eras;
  if (!Number.isFinite(time.slot_duration_ms)) return [];
  return [
    {
      startEpoch: 0,
      slotDurationMs: time.slot_duration_ms,
      slotsPerEpoch: time.slots_per_epoch,
      startSlot: 0,
      startOffsetMs: 0,
    },
  ];
}

/** Wall-clock ms of the start of `slot`, or NaN when the time basis is unknown. */
export function slotToMs(time: TimeInfo | null | undefined, slot: number): number {
  if (!time || !Number.isFinite(slot) || !Number.isFinite(time.genesis_time_unix_ms)) return NaN;
  const era = eraForSlot(erasOf(time), slot);
  if (!era) return NaN;
  return time.genesis_time_unix_ms + era.startOffsetMs + (slot - era.startSlot) * era.slotDurationMs;
}

/** Epoch containing `slot`, or -1 when unknown. */
export function slotToEpoch(time: TimeInfo | null | undefined, slot: number): number {
  if (!time || !Number.isFinite(slot) || slot < 0) return -1;
  const era = eraForSlot(erasOf(time), slot);
  if (!era || !(era.slotsPerEpoch > 0)) return -1;
  return era.startEpoch + Math.floor((slot - era.startSlot) / era.slotsPerEpoch);
}
