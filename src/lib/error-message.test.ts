import { describe, expect, it } from "vitest";
import { errorMessage } from "./error-message";

describe("error messages", () => {
  it("extracts database error objects instead of displaying [object Object]", () => {
    expect(errorMessage({ message: "The room is unavailable." })).toBe("The room is unavailable.");
  });

  it("explains that started rooms only allow existing players to reconnect", () => {
    expect(errorMessage(new Error("This game has already started."))).toContain("new players cannot join");
  });

  it("uses a readable fallback for unknown errors", () => {
    expect(errorMessage({})).toBe("Something went wrong. Please try again.");
  });
});
