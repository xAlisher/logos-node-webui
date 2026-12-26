import type { Page, Route } from "@playwright/test";

// Node API mock with long REAL-shaped values, for the built app (no live node).
// 9-decimal amounts up to tens of millions of tokens, a 6-digit peer count, full 64-hex
// LIB/tip, a full libp2p peer id. Writes answer 403 like serve.py in read-only mode.

const HEX = (seed: string) => (seed.repeat(64 / seed.length + 1)).slice(0, 64);
const LIB = "ac131240c5309f43895830b31f14ac36f45be7a6d099fb5570e9c7f390bda041";
const TIP = "13937fee036450f9e6336b14b4387457cb4e31f962ae913f5840f9f5ec3b1daa";
const PEER_ID = "12D3KooWJNSobaCTESNRTQB2Kwtfj78vKBf8mh1k6MNgMG3PD3CW";
const KEY_A = "5f88705981e04bf80471f22a534f10fdad05e76d6577cf8930b89aed6221661a";
const KEY_B = HEX("7c41d0e9");
const PEERS = 123_456;
// Lepta (9 decimals): 13.888322787, 19 946.577045123 and 13 888 322.787 tokens.
const STAKE = 13_888_322_787;
const BIG = 19_946_577_045_123;
const HUGE = 13_888_322_787_000_000;

const connectedPeers = JSON.stringify(
  Array.from({ length: PEERS }, (_, i) => `12D3KooW${i.toString(36).padStart(44, "x")}`),
);

function fixture(path: string): unknown {
  const p = path.split("?")[0];
  if (p === "/cryptarchia/info")
    return {
      cryptarchia_info: { lib: LIB, lib_slot: 1_734_060, tip: TIP, slot: 1_768_093, height: 533_337, state: "Online" },
      phase: "Following",
    };
  if (p === "/time/info")
    return { slot_duration_ms: 1000, genesis_time_unix_ms: 1790758800000, current_slot: 1_768_093, current_epoch: 5, slots_per_epoch: 300_000 };
  if (p === "/blend/info") return { node_id: PEER_ID, core_info: null };
  if (p === "/pow/status")
    return {
      is_mining: true,
      are_rewards_enabled: true,
      auto_claim: {
        is_armed: true,
        tick: { unit: "seconds", value: 10 },
        targets: [
          { public_key: KEY_A, threshold: 18446744073709551615, balance: BIG },
          { public_key: KEY_B, threshold: HUGE, balance: STAKE },
        ],
      },
    };
  if (p === "/pow/rewards/claimable")
    return { claimable_tickets: 123_456, slots_until_expiry: Array.from({ length: 50 }, (_, i) => 299_000 + i) };
  if (p === "/leader/aged-notes")
    return {
      tip: TIP,
      notes: [
        { note_id: HEX("5201bc0c"), value: STAKE, public_key: KEY_A },
        { note_id: HEX("9a8b7c6d"), value: HUGE, public_key: KEY_B },
      ],
      count: 123_456,
      total_value: HUGE + STAKE,
    };
  if (p === "/leader/claim/vouchers")
    return {
      tip: TIP,
      vouchers: Array.from({ length: 12 }, (_, i) => ({ commitment: HEX(`c${i}`), nullifier: HEX(`n${i}`) })),
      reward_amount: STAKE,
      total_claimable: STAKE * 12,
    };
  if (/^\/wallet\/[0-9a-f]{64}\/balance$/.test(p)) {
    const key = p.split("/")[2];
    return { tip: TIP, balance: key === KEY_A ? BIG : HUGE, notes: { [HEX("aa11")]: BIG, [HEX("bb22")]: STAKE }, address: key };
  }
  if (p === "/version")
    return { version: "0.4.4", commit: "926cd84", tag: "0.4.4", target: "x86_64-unknown-linux-gnu", profile: "release", rustc: "rustc 1.98.1" };
  if (p === "/chain/id") return { chain_id: "0.4.4" };
  if (p === "/mantle/gas-prices") return { base_fee: STAKE, priority_fee: STAKE };
  if (p === "/cryptarchia/headers") return [TIP, LIB];
  if (p === "/cryptarchia/blocks_range")
    return Array.from({ length: 5 }, (_, i) => ({
      header: {
        id: HEX(`b${i}e`),
        parent_block: HEX(`a${i}d`),
        slot: 1_768_093 - i * 7,
        body_root: HEX(`f${i}0`),
        proof_of_leadership: { entropy_contribution: HEX("e1"), leader_key: KEY_A, voucher_cm: HEX("c7") },
      },
      transactions: [{ hash: HEX(`7${i}`) }],
    }));
  return null;
}

export async function mockNode(page: Page, readOnly: boolean) {
  await page.route("**/webui/config", (r) =>
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ readOnly }) }),
  );
  await page.route("**/api/**", async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, "") + url.search;
    if (route.request().method() !== "GET") return route.fulfill({ status: 403, body: '{"error":"read_only"}' });
    if (path.startsWith("/network/info"))
      return route.fulfill({
        contentType: "application/json",
        body: `{"listen_addresses":["/ip4/100.108.127.3/udp/3000/quic-v1"],"peer_id":"${PEER_ID}","connected_peers":${connectedPeers}}`,
      });
    if (path.includes("stream")) return route.fulfill({ status: 204, body: "" });
    const body = fixture(path);
    if (body === null) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
}
