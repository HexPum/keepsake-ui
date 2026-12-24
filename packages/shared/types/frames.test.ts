import { describe, expect, test } from "vitest";

import { objectProfileToSearchText, zObjectProfileSchema } from "./frames";
import type { ZObjectProfile } from "./frames";

const emptyProfile: ZObjectProfile = {
  category: null,
  brand: null,
  colours: [],
  materials: [],
  form: null,
  features: [],
};

describe("objectProfileToSearchText", () => {
  test("joins every attribute", () => {
    expect(
      objectProfileToSearchText({
        category: "trousers",
        brand: "Acme",
        colours: ["olive", "black"],
        materials: ["cotton"],
        form: "cargo",
        features: ["side pockets"],
      }),
    ).toEqual("trousers, Acme, olive, black, cotton, cargo, side pockets");
  });

  test("skips missing and blank attributes", () => {
    expect(
      objectProfileToSearchText({
        ...emptyProfile,
        brand: "  ",
        colours: ["", " red "],
      }),
    ).toEqual("red");
  });

  test("is null when there is nothing to index", () => {
    expect(objectProfileToSearchText(emptyProfile)).toBeNull();
    expect(objectProfileToSearchText(null)).toBeNull();
    expect(objectProfileToSearchText(undefined)).toBeNull();
  });

  test("the schema requires every attribute", () => {
    expect(zObjectProfileSchema.safeParse(emptyProfile).success).toBe(true);
    expect(zObjectProfileSchema.safeParse({}).success).toBe(false);
  });
});
