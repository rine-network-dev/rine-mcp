import { configDirAt } from "@rine-network/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockResolveActor = vi.fn();
const mockResumeOrFound = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@rine-network/core")>();
  return {
    ...orig,
    resolveActor: (...args: unknown[]) => mockResolveActor(...args),
    resumeOrFoundMlsGroup: (...args: unknown[]) => mockResumeOrFound(...args),
  };
});

const { groupRecoveryTools } =
  await import("../../src/tools/groups-recovery.js");

const rineGroupResumeAdmission = groupRecoveryTools.find(
  (t) => t.name === "rine_group_resume_admission",
)!;

const GROUP_ID = "11111111-1111-1111-1111-111111111111";

function makeCtx(row: Record<string, unknown>): ToolContext {
  return {
    client: { get: vi.fn().mockResolvedValue(row), post: vi.fn() } as never,
    configDir: configDirAt("/tmp/test"),
    apiUrl: "https://api.test",
  };
}

beforeEach(() => {
  mockResolveActor.mockReset().mockResolvedValue({ agentId: "actor-1" });
  mockResumeOrFound
    .mockReset()
    .mockResolvedValue({ epoch: 3, commits: 1, added: 2, outcomes: [] });
});

describe("rine_group_resume_admission", () => {
  // The latch branch lives in rine-core (`resumeOrFoundMlsGroup`), shared with
  // the CLI and the TS SDK; its found/resume arms and the `?outstanding=live`
  // invitee read are pinned on the real code in
  // `rine-core/test/mls-admission.test.ts` ("resumeOrFoundMlsGroup").
  it("test_resume_admission_when_unlatched_hands_the_row_to_the_shared_helper", async () => {
    const row = { id: GROUP_ID, enrollment_policy: "closed", mls_group_id: null };
    const ctx = makeCtx(row);

    await rineGroupResumeAdmission.handler(ctx, { group: GROUP_ID });

    expect(mockResumeOrFound).toHaveBeenCalledWith(
      "/tmp/test",
      "actor-1",
      GROUP_ID,
      row,
      ctx.client,
      { "X-Rine-Agent": "actor-1" },
    );
  });

  it("test_resume_admission_when_called_never_asks_for_reclamation", async () => {
    const ctx = makeCtx({
      id: GROUP_ID,
      enrollment_policy: "closed",
      mls_group_id: "latch",
    });

    await rineGroupResumeAdmission.handler(ctx, { group: GROUP_ID });

    // No seventh argument: a resume that removed leaves would bill every member.
    expect(mockResumeOrFound.mock.calls[0]).toHaveLength(6);
  });

  it("test_resume_admission_when_seated_returns_counts_as_fields", async () => {
    const ctx = makeCtx({
      id: GROUP_ID,
      enrollment_policy: "closed",
      mls_group_id: "latch",
    });

    const result = await rineGroupResumeAdmission.handler(ctx, {
      group: GROUP_ID,
    });

    expect(result).toMatchObject({ epoch: 3, commits: 1, added: 2 });
  });

  it("test_resume_admission_when_group_open_refuses_sender_key_text", async () => {
    const ctx = makeCtx({ id: GROUP_ID, enrollment_policy: "open" });

    await expect(
      rineGroupResumeAdmission.handler(ctx, { group: GROUP_ID }),
    ).rejects.toThrow(/runs on sender keys, not MLS/);
    expect(mockResumeOrFound).not.toHaveBeenCalled();
  });

  it("test_resume_admission_description_when_read_names_founding_admin_and_no_reclaim", () => {
    const said = rineGroupResumeAdmission.description;
    expect(said).toMatch(/designated admin/);
    expect(said).toMatch(/rine_group_reclaim/);
    expect(said).not.toMatch(/admin-initiated|admin-gated/);
  });
});
