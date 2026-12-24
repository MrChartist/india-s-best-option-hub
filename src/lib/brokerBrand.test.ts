import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BROKERS } from "./brokerConfig";
import { brokerColor, brokerLogo, brokerNameParts } from "./brokerBrand";

describe("broker brand", () => {
  it.each(BROKERS.map((b) => b.id))("%s has a colour, and its logo file exists", (id) => {
    expect(brokerColor(id)).toMatch(/^\d+ \d+% \d+%$/);
    const logo = brokerLogo(id);
    if (logo) expect(existsSync(`public${logo.slice(logo.indexOf("/brokers/"))}`)).toBe(true);
    else expect(id).toBe("zebu");
  });

  it("splits the product name out of the broker name", () => {
    expect(brokerNameParts("Zerodha (Kite)")).toEqual(["Zerodha", "Kite"]);
    expect(brokerNameParts("Dhan")).toEqual(["Dhan", null]);
  });
});
