import { describe, expect, it } from "vitest";
import { permissionsPolicyForPath } from "../permissions-policy";

describe("permissions policy", () => {
  it("allows user-invoked local voice only on the public coach", () => {
    expect(permissionsPolicyForPath("/")).toBe(
      "camera=(), microphone=(self), on-device-speech-recognition=(self), geolocation=()"
    );
  });

  it("denies microphone and on-device speech capabilities everywhere else", () => {
    for (const path of ["/privacy", "/dashboard", "/api/ai/rewrite"]) {
      expect(permissionsPolicyForPath(path)).toContain("microphone=()");
      expect(permissionsPolicyForPath(path)).toContain("on-device-speech-recognition=()");
    }
  });
});
