import { describe, expect, it } from "vitest";
import { createCleanSession } from "./session.ts";
import type { EntityType } from "../core/types/index.ts";

describe("session compacte de clean", () => {
  it("conserve les numéros par type dans leur ordre d'apparition et au-delà de 999", () => {
    const session = createCleanSession();
    for (let n = 1; n <= 1200; n++) {
      for (const [type, form, label] of [
        ["DATE", `2026-12-01T00:00:00.${String(n).padStart(6, "0")}Z`, "DATE"],
        ["EMAIL", `essai${n}@example.org`, "EMAIL"],
        ["USERNAME", `compte${n}`, "LOGIN"],
      ] as const) {
        const entity = session.resolve(form, type);
        expect(entity).toEqual({
          id: `${type}:${n}`,
          entityType: type,
          pseudonym: `${label}_${String(n).padStart(3, "0")}`,
          surfaceForms: [],
          needsReview: false,
        });
      }
    }
    for (const n of [1200, 1000, 999, 2, 1, 1200]) {
      expect(
        session.resolve(`2026-12-01T00:00:00.${String(n).padStart(6, "0")}Z`, "DATE").pseudonym,
      ).toBe(`DATE_${String(n).padStart(3, "0")}`);
      expect(session.resolve(`essai${n}@example.org`, "EMAIL").id).toBe(`EMAIL:${n}`);
      expect(session.resolve(`compte${n}`, "USERNAME").id).toBe(`USERNAME:${n}`);
    }
  });

  it.each<{
    type: EntityType;
    forms: string[];
    other: string;
  }>([
    {
      type: "EMAIL",
      forms: ["Essai@EXAMPLE.ORG", " essai@example.org "],
      other: "essai+autre@example.org",
    },
    {
      type: "IBAN",
      forms: ["CH93 0076 2011 6238 5295 7", "ch9300762011623852957"],
      other: "GB82 WEST 1234 5698 7654 32",
    },
    {
      type: "IP_ADDRESS",
      forms: ["2001:DB8::1", "2001:0db8:0:0:0:0:0:1", " 2001:db8::1 "],
      other: "2001:db8::2",
    },
    {
      type: "IP_ADDRESS",
      forms: ["192.0.2.1", " 192.0.2.1 "],
      other: "192.0.2.2",
    },
    {
      type: "USERNAME",
      forms: ["DOMAIN\\essai", " DOMAIN\\essai "],
      other: "DOMAIN\\ESSAI",
    },
    {
      type: "DATE",
      forms: ["2026-12-01  10:00:00", " 2026-12-01 10:00:00 "],
      other: "2026-12-01T10:00:00",
    },
  ])("préserve la normalisation actuelle de $type", ({ type, forms, other }) => {
    const session = createCleanSession();
    const first = session.resolve(forms[0]!, type);
    for (const form of forms) expect(session.resolve(form, type)).toEqual(first);
    expect(session.resolve(other, type).id).toBe(`${type}:2`);
    expect(session.resolve(forms[0]!, type)).toEqual(first);
  });

  it("garde la résolution des noms et les méthodes de session existantes", () => {
    const session = createCleanSession();
    const full = session.resolve("Claire Martin", "PERSON");
    expect(session.resolve("Mme Martin", "PERSON").id).toBe(full.id);
    expect(session.resolve("Claire", "PERSON").id).toBe(full.id);
    expect(session.resolve("Société Virelune", "ORGANIZATION").pseudonym).toBe("ORGANISATION_001");
    expect(session.resolve("Virelune", "LOCATION").pseudonym).toBe("LIEU_001");
    session.resolve("essai@example.org", "EMAIL");
    expect(session.entities()).toHaveLength(3);
    expect(session.byPseudonym(full.pseudonym)).toMatchObject({
      id: full.id,
      pseudonym: full.pseudonym,
      surfaceForms: ["Claire Martin", "Mme Martin", "Claire"],
    });
    expect(session.byPseudonym("EMAIL_001")).toBeUndefined();
    expect(() => session.merge("a", "b")).toThrow("Non pris en charge par le CLI.");
    expect(() => session.split("a", "forme synthétique")).toThrow("Non pris en charge par le CLI.");
  });

  it("sépare les sessions et ne renvoie aucune forme pour les types exacts", () => {
    const first = createCleanSession();
    first.resolve("2026-12-01", "DATE");
    expect(first.resolve("2026-12-02", "DATE").pseudonym).toBe("DATE_002");
    const second = createCleanSession();
    expect(second.id).not.toBe(first.id);
    expect(second.resolve("2026-12-02", "DATE")).toEqual({
      id: "DATE:1",
      entityType: "DATE",
      pseudonym: "DATE_001",
      surfaceForms: [],
      needsReview: false,
    });
    expect(second.entities()).toEqual([]);
  });
});

describe("repères déjà présents dans l'entrée (constat 2)", () => {
  const note = (canonical: string, underscore = true) => ({ canonical, underscore });

  it("réserve les numéros libres, pour les types exacts comme pour les noms", () => {
    const session = createCleanSession();
    session.noteOriginalPseudonyms([note("IP_001"), note("IP_003"), note("PERSONNE_001")]);
    expect(session.resolve("192.0.2.1", "IP_ADDRESS").pseudonym).toBe("IP_002");
    expect(session.resolve("192.0.2.2", "IP_ADDRESS").pseudonym).toBe("IP_004");
    expect(session.resolve("192.0.2.1", "IP_ADDRESS").pseudonym).toBe("IP_002");
    expect(session.resolve("Paul Favre", "PERSON").pseudonym).toBe("PERSONNE_002");
    // Autre type : numérotation inchangée.
    expect(session.resolve("a@example.org", "EMAIL").pseudonym).toBe("EMAIL_001");
    expect(session.isReservedPseudonym("IP_003")).toBe(true);
    expect(session.isReservedPseudonym("IP_002")).toBe(false);
  });

  it("un numéro déjà attribué plus haut garde sa valeur et n'est pas réservé", () => {
    const session = createCleanSession();
    session.resolve("192.0.2.1", "IP_ADDRESS");
    session.resolve("Paul Favre", "PERSON");
    session.noteOriginalPseudonyms([note("IP_001"), note("PERSONNE_001"), note("IP_002")]);
    expect(session.isReservedPseudonym("IP_001")).toBe(false);
    expect(session.isReservedPseudonym("PERSONNE_001")).toBe(false);
    expect(session.isReservedPseudonym("IP_002")).toBe(true);
    expect(session.resolve("192.0.2.1", "IP_ADDRESS").pseudonym).toBe("IP_001");
    expect(session.resolve("192.0.2.9", "IP_ADDRESS").pseudonym).toBe("IP_003");
  });
});
