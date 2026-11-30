import { describe, expect, it } from "vitest";
import { normalizeTimeInfo, slotToEpoch, slotToMs } from "./timeInfo";

// Live 0.3.x body (sneg, 0.3.7).
const V03 = {
  slot_duration_ms: 1000,
  genesis_time_unix_ms: 1790758800000,
  current_slot: 176848,
  current_epoch: 4,
  slots_per_epoch: 36000,
};

// Live 0.4.0 body (sneg, 2026-11-30): era 1 starts at epoch 17.
const V04 = {
  genesis_time: "2026-10-09T14:30:00Z",
  current_slot: 4512955,
  current_epoch: 15,
  era_timings: {
    "0": { slot_duration_ms: 1000, slots_per_epoch: 300000 },
    "17": { slot_duration_ms: 1000, slots_per_epoch: 300000 },
  },
};

describe("normalizeTimeInfo", () => {
  it("passes the 0.3.x shape through", () => {
    const t = normalizeTimeInfo(V03);
    expect(t.genesis_time_unix_ms).toBe(1790758800000);
    expect(t.slot_duration_ms).toBe(1000);
    expect(t.slots_per_epoch).toBe(36000);
    expect(t.current_epoch).toBe(4);
    expect(slotToEpoch(t, 176848)).toBe(4);
    expect(slotToMs(t, 10)).toBe(1790758800000 + 10_000);
  });

  it("reads the 0.4.0 shape (genesis_time + era_timings)", () => {
    const t = normalizeTimeInfo(V04);
    const g = Date.UTC(2026, 9, 9, 14, 30, 0);
    expect(t.genesis_time_unix_ms).toBe(g);
    expect(t.current_slot).toBe(4512955);
    expect(t.current_epoch).toBe(15);
    expect(t.slot_duration_ms).toBe(1000);
    expect(t.slots_per_epoch).toBe(300000);
    expect(t.eras?.map((e) => [e.startEpoch, e.startSlot])).toEqual([
      [0, 0],
      [17, 17 * 300000],
    ]);
    expect(slotToEpoch(t, 4512955)).toBe(15);
    expect(slotToEpoch(t, 17 * 300000)).toBe(17);
    expect(slotToMs(t, 4512955)).toBe(g + 4512955 * 1000);
  });

  it("handles two eras with different slot durations and epoch lengths", () => {
    const t = normalizeTimeInfo({
      genesis_time: "2026-01-01T00:00:00Z",
      current_slot: 0,
      current_epoch: 0,
      era_timings: {
        // keys out of numeric order on purpose (JSON object order is not guaranteed numeric)
        "2": { slot_duration_ms: 500, slots_per_epoch: 20 },
        "0": { slot_duration_ms: 1000, slots_per_epoch: 10 },
      },
    });
    const g = Date.UTC(2026, 0, 1);
    // Era 0: epochs 0–1, slots 0–19, 1 s each. Era 1 starts at slot 20, offset 20 s.
    expect(slotToMs(t, 19)).toBe(g + 19_000);
    expect(slotToMs(t, 20)).toBe(g + 20_000);
    expect(slotToMs(t, 24)).toBe(g + 20_000 + 4 * 500);
    expect(slotToEpoch(t, 19)).toBe(1);
    expect(slotToEpoch(t, 20)).toBe(2);
    expect(slotToEpoch(t, 39)).toBe(2);
    expect(slotToEpoch(t, 40)).toBe(3);
    // The flat fields describe the era of current_slot.
    expect(t.slot_duration_ms).toBe(1000);
    expect(normalizeTimeInfo({ ...t, genesis_time: "2026-01-01T00:00:00Z", current_slot: 25, era_timings: { "0": { slot_duration_ms: 1000, slots_per_epoch: 10 }, "2": { slot_duration_ms: 500, slots_per_epoch: 20 } } } as never).slot_duration_ms).toBe(500);
  });

  it("degrades to unknown instead of throwing", () => {
    const t = normalizeTimeInfo({} as never);
    expect(Number.isNaN(t.genesis_time_unix_ms)).toBe(true);
    expect(slotToMs(t, 5)).toBeNaN();
    expect(slotToEpoch(t, 5)).toBe(-1);
    expect(slotToEpoch(null, 5)).toBe(-1);
    // 0.2.x had no slots_per_epoch: time works, epoch is unknown.
    const old = normalizeTimeInfo({ slot_duration_ms: 1000, genesis_time_unix_ms: 0, current_slot: 1, current_epoch: 0 });
    expect(slotToMs(old, 3)).toBe(3000);
    expect(slotToEpoch(old, 3)).toBe(-1);
  });

  it("works on hand-built TimeInfo objects without eras", () => {
    expect(slotToMs(V03, 1)).toBe(1790758800000 + 1000);
    expect(slotToEpoch(V03, 72000)).toBe(2);
  });
});
