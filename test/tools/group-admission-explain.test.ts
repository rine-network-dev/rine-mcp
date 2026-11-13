import { describe, expect, it } from "vitest";
import { explainAdmission } from "../../src/tools/group-admission-explain.js";

// A skip reason this client does not know must come back explained, not
// thrown away: the server adds reasons before every client learns them.

const AGENT = "22222222-2222-4222-8222-222222222222";

const report = (reason: string) => ({
  invited: 0,
  skipped: 1,
  entries: [{ agent_id: AGENT, status: "skipped" as const, reason }],
});

describe("explainAdmission", () => {
  it("says the group-rule clause for org_rule and keeps the token beside it", () => {
    const [entry] = explainAdmission(report("org_rule")).entries;

    expect(entry?.reason).toBe("org_rule");
    expect(entry?.reason_explained).toMatch(
      /^refused by an organisation's group rule/,
    );
  });

  it("quotes an unknown token back instead of throwing", () => {
    const [entry] = explainAdmission(report("some_future_reason")).entries;

    expect(entry?.reason_explained).toBe(
      "reason not recognised by this client: some_future_reason",
    );
  });
});
