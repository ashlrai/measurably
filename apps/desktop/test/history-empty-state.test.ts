import { describe, expect, it } from "vitest";

import { getEmptyHistoryState } from "../src/history-empty-state";

describe("desktop empty history state", () => {
  it("describes a ready zero-event snapshot as healthy", () => {
    expect(
      getEmptyHistoryState({
        agent: { state: "ready" },
        history: { state: "ready" },
      }),
    ).toEqual({
      title: "No derived activity yet",
      detail:
        "The authenticated local agent is ready. Derived activity will appear here after an enabled source records it.",
    });
  });

  it.each([
    ["unavailable", "ready"],
    ["ready", "unavailable"],
    ["unavailable", "unavailable"],
  ] as const)(
    "keeps unavailable readiness distinct for agent=%s history=%s",
    (agent, history) => {
      expect(
        getEmptyHistoryState({
          agent: { state: agent },
          history: { state: history },
        }),
      ).toEqual({
        title: "Local history unavailable",
        detail:
          "Activity remains empty until the local agent and encrypted history are available to this shell.",
      });
    },
  );
});
