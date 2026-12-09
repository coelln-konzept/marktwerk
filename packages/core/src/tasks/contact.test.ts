import { describe, expect, it } from "vitest";
import {
  type ContactContext,
  contactForRole,
  isTaskContactRole,
  suggestTaskContact,
} from "./contact";

const NO_CONTACT_CONTEXT: ContactContext = { venueOwner: null, authorityIds: [] };

const cityOne: ContactContext = {
  venueOwner: { id: "stadt", kind: "authority" },
  authorityIds: ["ordnungsamt"],
};

const cityTwo: ContactContext = {
  venueOwner: { id: "stadt", kind: "authority" },
  authorityIds: ["ordnungsamt", "strassenverkehr"],
};

const privateGround: ContactContext = {
  venueOwner: { id: "eigentuemer", kind: "landowner" },
  authorityIds: [],
};

describe("isTaskContactRole", () => {
  it("knows Behörde and Eigentümer only", () => {
    expect(isTaskContactRole("authority")).toBe(true);
    expect(isTaskContactRole("landowner")).toBe(true);
    expect(isTaskContactRole("supplier")).toBe(false);
    expect(isTaskContactRole(null)).toBe(false);
  });
});

describe("contactForRole", () => {
  it("Eigentümer is the Ort's owner, whatever its kind", () => {
    expect(contactForRole("landowner", cityOne)).toBe("stadt");
    expect(contactForRole("landowner", privateGround)).toBe("eigentuemer");
    expect(contactForRole("landowner", NO_CONTACT_CONTEXT)).toBeNull();
  });

  it("Behörde returns the single named authority if unambiguous", () => {
    expect(contactForRole("authority", cityOne)).toBe("ordnungsamt");
    expect(
      contactForRole("authority", {
        venueOwner: null,
        authorityIds: ["ordnungsamt", "ordnungsamt"],
      }),
    ).toBe("ordnungsamt");
  });

  it("never guesses between two authorities: falls back to venue owner if authority, else null", () => {
    expect(contactForRole("authority", cityTwo)).toBe("stadt");
    expect(
      contactForRole("authority", {
        venueOwner: { id: "p", kind: "landowner" },
        authorityIds: ["a", "b"],
      }),
    ).toBeNull();
  });
});

describe("suggestTaskContact", () => {
  const base = { category: "general", role: null, context: cityOne } as const;

  it("suggests authority for permits category and owner on private ground", () => {
    expect(suggestTaskContact({ ...base, category: "permits" })).toEqual({
      contactId: "ordnungsamt",
      reason: "authority",
    });
    expect(suggestTaskContact({ ...base, category: "permits", context: privateGround })).toEqual({
      contactId: "eigentuemer",
      reason: "landowner",
    });
  });

  it("suggests Ort owner for logistics tasks", () => {
    expect(suggestTaskContact({ ...base, category: "logistics", context: privateGround })).toEqual({
      contactId: "eigentuemer",
      reason: "landowner",
    });
  });

  it("uses template item role when set", () => {
    expect(
      suggestTaskContact({
        ...base,
        category: "communication",
        role: "landowner",
        context: privateGround,
      }),
    ).toEqual({ contactId: "eigentuemer", reason: "landowner" });
    expect(suggestTaskContact({ ...base, category: "office", role: "authority" })).toEqual({
      contactId: "ordnungsamt",
      reason: "authority",
    });
  });
});
