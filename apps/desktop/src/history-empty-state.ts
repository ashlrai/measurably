import type { ComponentState } from "./desktop-api";

type HistoryReadiness = {
  agent: { state: ComponentState };
  history: { state: ComponentState };
};

export type EmptyHistoryState = Readonly<{
  title: string;
  detail: string;
}>;

export function getEmptyHistoryState(
  snapshot: HistoryReadiness,
): EmptyHistoryState {
  if (snapshot.agent.state === "ready" && snapshot.history.state === "ready") {
    return {
      title: "No derived activity yet",
      detail:
        "The authenticated local agent is ready. Derived activity will appear here after an enabled source records it.",
    };
  }

  return {
    title: "Local history unavailable",
    detail:
      "Activity remains empty until the local agent and encrypted history are available to this shell.",
  };
}
