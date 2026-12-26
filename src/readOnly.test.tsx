// Read-only mode: when the server in front of the UI says {"readOnly": true}
// (deploy/serve.py without WRITE=1), every control that would change the node is
// disabled and the shell says why, once, under the header. When the server says
// writes are on, or doesn't know /webui/config at all (DAppNode nginx), nothing changes.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("./api/endpoints", async (orig) => ({
  ...(await orig<typeof import("./api/endpoints")>()),
  getPowStatus: vi.fn(),
  getPowRewardsClaimable: vi.fn(),
  getTimeInfo: vi.fn(),
  getLeaderClaimVouchers: vi.fn(),
  getLeaderAgedNotes: vi.fn(),
  powClaim: vi.fn(),
  startAutoClaim: vi.fn(),
  stopAutoClaim: vi.fn(),
  leaderClaim: vi.fn(),
  startMining: vi.fn(),
  stopMining: vi.fn(),
}));

import {
  getLeaderAgedNotes,
  getLeaderClaimVouchers,
  getPowRewardsClaimable,
  getPowStatus,
  getTimeInfo,
} from "./api/endpoints";
import { CapabilitiesProvider, WEB_CAPS, type WriteMode } from "./deploy/capabilities";
import { loadWriteMode } from "./deploy/webuiConfig";
import { READ_ONLY_TEXT } from "./shell/ReadOnlyNotice";
import { Shell } from "./shell/Shell";
import { BackendStatus } from "./shell/shellState";
import { ChannelDepositView } from "./views/ChannelDepositView";
import { LeaderRewardsView } from "./views/LeaderRewardsView";
import { MiningView } from "./views/MiningView";
import { TransferView } from "./views/TransferView";

const ADDR = "5f8870abcd1234567890abcdef1234567890abcdef1234567890abcdef123456";
const NODE_ON = { nodeOffReason: "", nodeOffSeverity: "info" as const };

function withWrites(writes: WriteMode, ui: React.ReactElement) {
  return <CapabilitiesProvider value={{ ...WEB_CAPS, writes }}>{ui}</CapabilitiesProvider>;
}

function jsonResponse(status: number, body: string, type = "application/json") {
  return new Response(body, { status, headers: { "Content-Type": type } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPowStatus).mockResolvedValue({
    is_mining: true,
    are_rewards_enabled: true,
    auto_claim: {
      is_armed: false,
      tick: { unit: "seconds", value: 10 },
      targets: [{ public_key: ADDR, threshold: 1e8, balance: 0 }],
    },
  } as never);
  vi.mocked(getPowRewardsClaimable).mockResolvedValue({
    claimable_tickets: 2,
    slots_until_expiry: [5, 5],
  } as never);
  vi.mocked(getTimeInfo).mockResolvedValue({
    slot_duration_ms: 1000,
    genesis_time_unix_ms: 1790758800000,
    current_slot: 100,
    current_epoch: 4,
    slots_per_epoch: 36000,
  } as never);
  vi.mocked(getLeaderClaimVouchers).mockResolvedValue({
    tip: "a".repeat(64),
    vouchers: [
      { commitment: "c1", nullifier: "n1" },
      { commitment: "c2", nullifier: "n2" },
    ],
    reward_amount: 3819,
    total_claimable: 7638,
  } as never);
  vi.mocked(getLeaderAgedNotes).mockResolvedValue({
    tip: "a".repeat(64),
    notes: [],
    count: 0,
    total_value: 0,
  } as never);
});

describe("loadWriteMode — GET /webui/config", () => {
  const cases: Array<[string, () => Promise<Response>, "on" | "off"]> = [
    ["readOnly: true → off", async () => jsonResponse(200, '{"readOnly":true}'), "off"],
    ["readOnly: false → on", async () => jsonResponse(200, '{"readOnly":false}'), "on"],
    ["404 (DAppNode nginx) → on", async () => jsonResponse(404, "not found", "text/plain"), "on"],
    [
      "SPA fallback index.html (old serve.py) → on",
      async () => jsonResponse(200, '<!doctype html><div id="root"></div>', "text/html"),
      "on",
    ],
    ["network error → on", async () => Promise.reject(new TypeError("fetch failed")), "on"],
    ["readOnly not a boolean → on", async () => jsonResponse(200, '{"readOnly":"yes"}'), "on"],
  ];
  for (const [name, impl, want] of cases) {
    test(name, async () => {
      const f = vi.fn(impl) as unknown as typeof fetch;
      await expect(loadWriteMode(f)).resolves.toBe(want);
      expect(f).toHaveBeenCalledWith("/webui/config", expect.anything());
    });
  }
});

describe("Shell header + notice", () => {
  const running = { ready: true, status: BackendStatus.Running, synced: true, miningActive: true };

  test("read-only: Stop Mining disabled and the notice says why, once", () => {
    render(withWrites("off", <Shell model={running} />));
    expect(screen.getByTestId("header-fund-button")).toBeDisabled();
    const notices = screen.getAllByTestId("read-only-notice");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveTextContent(READ_ONLY_TEXT);
    expect(notices[0]).toBeVisible();
  });

  test("writes on: Stop Mining enabled, no notice", () => {
    render(withWrites("on", <Shell model={running} />));
    expect(screen.getByTestId("header-fund-button")).toBeEnabled();
    expect(screen.queryByTestId("read-only-notice")).not.toBeInTheDocument();
  });

  test("no provider (config missing → default caps): enabled, no notice", () => {
    render(<Shell model={running} />);
    expect(screen.getByTestId("header-fund-button")).toBeEnabled();
    expect(screen.queryByTestId("read-only-notice")).not.toBeInTheDocument();
  });

  test("server answer still pending: disabled, but nothing claimed", () => {
    render(withWrites("pending", <Shell model={running} />));
    expect(screen.getByTestId("header-fund-button")).toBeDisabled();
    expect(screen.queryByTestId("read-only-notice")).not.toBeInTheDocument();
  });
});

describe("Mining: auto-claim switch + manual Claim", () => {
  test("read-only: both disabled even with targets and tickets", async () => {
    render(withWrites("off", <MiningView {...NODE_ON} />));
    await waitFor(() => expect(getPowRewardsClaimable).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("mining-card-ready-to-claim")).toHaveTextContent("2"));
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByTestId("mining-manual-claim")).toBeDisabled();
  });

  test("writes on: both enabled", async () => {
    render(withWrites("on", <MiningView {...NODE_ON} />));
    await waitFor(() => expect(screen.getByTestId("mining-manual-claim")).toBeEnabled());
    expect(screen.getByRole("switch")).toBeEnabled();
  });
});

describe("Rewards: Claim", () => {
  test("read-only: disabled with vouchers ready", async () => {
    render(withWrites("off", <LeaderRewardsView {...NODE_ON} />));
    await waitFor(() => expect(getLeaderClaimVouchers).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("rewards-card-ready")).toHaveTextContent("2"));
    expect(screen.getByTestId("rewards-claim-button")).toBeDisabled();
  });

  test("writes on: enabled", async () => {
    render(withWrites("on", <LeaderRewardsView {...NODE_ON} />));
    await waitFor(() => expect(screen.getByTestId("rewards-claim-button")).toBeEnabled());
  });
});

describe("Wallet: Send + Confirm & deposit", () => {
  const ACC = { address: "a".repeat(64), name: "Acct A", roleLabel: "key", balance: "5000000000", notes: {} };

  function transfer(writes: WriteMode) {
    return render(
      withWrites(
        writes,
        <TransferView accounts={[ACC]} nodeRunning {...NODE_ON} onTransfer={vi.fn()} result={null} />,
      ),
    );
  }

  async function fillTransfer() {
    await userEvent.click(screen.getByRole("button", { name: "From account" }));
    await userEvent.click(screen.getByText(/Acct A/));
    fireEvent.change(screen.getByTestId("transfer-to-field"), { target: { value: "b".repeat(64) } });
    fireEvent.change(screen.getByTestId("transfer-amount-field"), { target: { value: "1" } });
  }

  test("read-only: Send disabled with a valid form", async () => {
    transfer("off");
    await fillTransfer();
    expect(screen.getByTestId("transfer-send-button")).toBeDisabled();
  });

  test("writes on: Send enabled with the same form", async () => {
    transfer("on");
    await fillTransfer();
    expect(screen.getByTestId("transfer-send-button")).toBeEnabled();
  });

  async function toDepositConfirm(writes: WriteMode) {
    render(
      withWrites(
        writes,
        <ChannelDepositView
          accounts={[ACC]}
          nodeRunning
          {...NODE_ON}
          lezChannelId=""
          notes={{ loading: false, notes: { n1: 1000 }, tip: "e".repeat(64), error: "", loadedAddress: ACC.address }}
          onGetNotes={vi.fn()}
          onSubmit={vi.fn()}
          onReset={vi.fn()}
          result={{ pending: false, success: false, text: "" }}
        />,
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "Deposit from" }));
    await userEvent.click(screen.getByText("Acct A"));
    await userEvent.click(screen.getAllByRole("checkbox")[0]);
    await userEvent.click(screen.getByTestId("deposit-next"));
    fireEvent.change(screen.getByTestId("deposit-channel-id-field"), { target: { value: "d".repeat(64) } });
    fireEvent.change(screen.getByTestId("deposit-max-fee-field"), { target: { value: "1" } });
    await userEvent.click(screen.getByTestId("deposit-next"));
  }

  test("read-only: Confirm & deposit disabled", async () => {
    await toDepositConfirm("off");
    expect(screen.getByTestId("deposit-confirm-submit")).toBeDisabled();
  });

  test("writes on: Confirm & deposit enabled", async () => {
    await toDepositConfirm("on");
    expect(screen.getByTestId("deposit-confirm-submit")).toBeEnabled();
  });
});
