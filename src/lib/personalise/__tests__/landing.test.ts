import { describe, expect, it } from "vitest";
import { isValidLandingPath, landingChoices, landingRedirectTarget } from "../landing";

describe("landing page", () => {
  it("offers only visible, static pages", () => {
    const paths = landingChoices().map((r) => r.path);
    expect(paths).toContain("/");
    expect(paths).toContain("/option-chain");
    expect(paths.some((p) => p.includes(":"))).toBe(false);
    expect(isValidLandingPath("/learn/:slug")).toBe(false);
    expect(isValidLandingPath("/nope")).toBe(false);
  });

  it("redirects only from / to a valid page, and only once", () => {
    expect(landingRedirectTarget("/", "/option-chain", false)).toBe("/option-chain");
    expect(landingRedirectTarget("/", "/option-chain", true)).toBeNull();
    expect(landingRedirectTarget("/flow", "/option-chain", false)).toBeNull();
    expect(landingRedirectTarget("/", "/", false)).toBeNull();
    expect(landingRedirectTarget("/", "/does-not-exist", false)).toBeNull();
  });
});
