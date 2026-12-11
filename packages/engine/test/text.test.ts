import { describe, expect, it } from "vitest";
import { preformatted } from "../src/text.js";

describe("preformatted", () => {
  it("turns line breaks written as \\n into real ones", () => {
    expect(preformatted("Trip    Pickup time\\nT101    09:00 AM\\nT102    10:30 AM")).toBe("Trip    Pickup time\nT101    09:00 AM\nT102    10:30 AM");
  });

  it("turns \\t into tabs and \\r\\n into one line break", () => {
    expect(preformatted("a\\tb\\r\\nc")).toBe("a\tb\nc");
  });

  it("leaves text that already has line breaks alone, \\n inside code included", () => {
    const code = 'print("a\\nb")\nprint("c")';
    expect(preformatted(code)).toBe(code);
  });

  it("leaves text without \\n alone", () => {
    expect(preformatted("x = 1")).toBe("x = 1");
  });
});
