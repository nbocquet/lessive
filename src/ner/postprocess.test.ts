import { afterEach, describe, expect, it, vi } from "vitest";
import { AbortError } from "../core/recognizers/index.ts";
import {
  anchorTokens,
  buildDetections,
  createProgressTracker,
  dedupeSpans,
  fitSegments,
  foldForSearch,
  groupRawTokens,
  locateGroups,
  mapLabel,
  recognizeSegments,
  segmentText,
  stripPrefix,
  yieldToEventLoop,
  type NerSpan,
  type RawToken,
  type TokenGroup,
} from "./postprocess.ts";
import { fakeClassifier } from "./test-helpers.ts";

const tok = (entity: string, word: string, index: number, score = 0.9): RawToken => ({
  entity,
  word,
  index,
  score,
});
const group = (label: string, word: string, score = 0.9): TokenGroup => ({ label, word, score });
const slices = (text: string, spans: readonly { start: number; end: number }[]) =>
  spans.map((s) => text.slice(s.start, s.end));

describe("étiquettes", () => {
  it("retire les préfixes BIOES", () => {
    expect(["B-PER", "I-PER", "E-LOC", "S-ORG", "PER", "O"].map(stripPrefix)).toEqual([
      "PER",
      "PER",
      "LOC",
      "ORG",
      "PER",
      "O",
    ]);
  });

  it("fait correspondre PER, ORG, LOC et ignore le reste", () => {
    expect(mapLabel("B-PER")).toBe("PERSON");
    expect(mapLabel("I-PER")).toBe("PERSON");
    expect(mapLabel("PER")).toBe("PERSON");
    expect(mapLabel("B-ORG")).toBe("ORGANIZATION");
    expect(mapLabel("E-LOC")).toBe("LOCATION");
    expect(mapLabel("S-LOC")).toBe("LOCATION");
    expect(mapLabel("loc")).toBe("LOCATION");
    expect(mapLabel("B-MISC")).toBeNull();
    expect(mapLabel("B-DATE")).toBeNull();
    expect(mapLabel("O")).toBeNull();
    expect(mapLabel(undefined)).toBeNull();
  });
});

describe("groupRawTokens", () => {
  it("IO sans B- : deux personnes séparées par des mots restent deux entités", () => {
    // « Claire Dubois a rencontré Jean Marc Favre » : modèle IO (CamemBERT), aucun B-.
    const groups = groupRawTokens([
      tok("I-PER", "Claire", 1),
      tok("I-PER", "Dubois", 2),
      tok("I-PER", "Jean", 5),
      tok("I-PER", "Marc", 6),
      tok("I-PER", "Favre", 7),
    ]);
    expect(groups.map((g) => g.word)).toEqual(["Claire Dubois", "Jean Marc Favre"]);
    expect(groups.every((g) => g.label === "PER")).toBe(true);
  });

  it("rattache les continuations WordPiece ##, même avec un B-", () => {
    const groups = groupRawTokens([
      tok("B-PER", "Du", 1),
      tok("I-PER", "##pont", 2),
      tok("B-PER", "Ka", 4),
      tok("B-PER", "##rim", 5),
    ]);
    expect(groups.map((g) => g.word)).toEqual(["Dupont", "Karim"]);
  });

  it("SentencePiece : jetons contigus de même type fusionnés, marqueur ▁ retiré", () => {
    const groups = groupRawTokens([
      tok("I-PER", "▁Du", 1),
      tok("I-PER", "pont", 2),
      tok("I-LOC", "▁Nyon", 3),
    ]);
    // Le premier groupe garde un espace interne : sans effet sur la recherche normalisée.
    expect(groups.map((g) => [g.label, foldForSearch(g.word).norm])).toEqual([
      ["PER", "dupont"],
      ["LOC", "nyon"],
    ]);
  });

  it("B- ouvre un nouveau groupe entre deux personnes contiguës", () => {
    const groups = groupRawTokens([
      tok("B-PER", "Marie", 1),
      tok("I-PER", "Curie", 2),
      tok("B-PER", "Pierre", 3),
      tok("I-PER", "Martin", 4),
    ]);
    expect(groups.map((g) => g.word)).toEqual(["Marie Curie", "Pierre Martin"]);
  });

  it("un changement de type sépare les groupes contigus", () => {
    const groups = groupRawTokens([tok("I-PER", "Anne", 1), tok("I-ORG", "Acme", 2)]);
    expect(groups.map((g) => g.label)).toEqual(["PER", "ORG"]);
  });

  it("le score d'un groupe est la moyenne des scores des jetons", () => {
    const [g] = groupRawTokens([tok("B-PER", "Du", 1, 0.9), tok("I-PER", "##pont", 2, 0.7)]);
    expect(g?.score).toBeCloseTo(0.8, 10);
  });

  it("ne renvoie rien pour une entrée vide", () => {
    expect(groupRawTokens([])).toEqual([]);
  });
});

describe("recognizeSegments : paragraphes", () => {
  it("deux personnes contiguës en indices mais séparées par une ligne vide restent deux entités", async () => {
    const text = "Responsable projet : Claire Martin\n\nSophie, merci de contacter Élodie";
    const classify = fakeClassifier({
      Claire: "I-PER",
      Martin: "I-PER",
      Sophie: "I-PER",
      Élodie: "I-PER",
    });
    const spans = await recognizeSegments(text, classify);
    expect(slices(text, spans)).toEqual(["Claire Martin", "Sophie", "Élodie"]);
  });

  it("un mot intramot reconnu par le modèle n'est pas appliqué", async () => {
    const text = "Objet : Réservation de salle";
    const classify = (): Promise<RawToken[]> => Promise.resolve([tok("I-LOC", "b", 2, 0.57)]);
    expect(await recognizeSegments(text, classify)).toEqual([]);
  });
});

describe("locateGroups", () => {
  it("retrouve les positions après un emoji (UTF-16) et avec des accents", () => {
    const text = "🎉 Bravo à Marc Rochat pour Zoé 🎉";
    const { spans, unlocated } = locateGroups(text, [
      group("PER", "Marc Rochat"),
      group("PER", "Zoé"),
    ]);
    expect(unlocated).toBe(0);
    expect(slices(text, spans)).toEqual(["Marc Rochat", "Zoé"]);
    expect(spans[0]?.entityType).toBe("PERSON");
    expect(spans[0]?.approximate).toBe(false);
  });

  it("retrouve un texte décodé en minuscules et sans accents", () => {
    const text = "Merci à Élodie Béguelin et à l'Électricité du Chablais SA.";
    const { spans } = locateGroups(text, [
      group("PER", "elodie beguelin"),
      group("ORG", "electricite du chablais sa"),
    ]);
    expect(slices(text, spans)).toEqual(["Élodie Béguelin", "Électricité du Chablais SA"]);
  });

  it("ignore les espaces ajoutés autour des tirets et apostrophes", () => {
    const text = "Merci à Jean-Pierre D'Épinay.";
    const { spans } = locateGroups(text, [group("PER", "jean - pierre d ' epinay")]);
    expect(slices(text, spans)).toEqual(["Jean-Pierre D'Épinay"]);
  });

  it("unifie apostrophe et tiret typographiques", () => {
    const text = "Chez L’Atelier – Marc";
    const { spans } = locateGroups(text, [group("ORG", "L'Atelier"), group("PER", "Marc")]);
    expect(slices(text, spans)).toEqual(["L’Atelier", "Marc"]);
  });

  it("avance dans l'ordre pour un même nom répété", () => {
    const text = "Marc a écrit à Marc.";
    const { spans } = locateGroups(text, [group("PER", "Marc"), group("PER", "Marc")]);
    expect(spans.map((s) => [s.start, s.end])).toEqual([
      [0, 4],
      [15, 19],
    ]);
  });

  it("un groupe d'un type ignoré fait quand même avancer le curseur", () => {
    const text = "Marc (MISC) puis Marc";
    const { spans } = locateGroups(text, [group("MISC", "Marc"), group("PER", "Marc")]);
    expect(spans).toHaveLength(1);
    expect(spans[0]?.start).toBe(17);
  });

  it("préfère une occurrence alignée sur des frontières de mots", () => {
    const text = "Pierrette et Pierre sont là";
    const { spans } = locateGroups(text, [group("PER", "Pierre")]);
    expect([spans[0]?.start, spans[0]?.end]).toEqual([13, 19]);
    expect(spans[0]?.approximate).toBe(false);
  });

  it("écarte une occurrence à l'intérieur d'un mot au lieu de la découper", () => {
    const text = "Mme Dupontel est là";
    const { spans, unlocated } = locateGroups(text, [group("PER", "Dupont")]);
    expect(spans).toEqual([]);
    expect(unlocated).toBe(1);
  });

  it("« b » dans « Objet » n'est pas une localisation", () => {
    const text = "Objet : Réservation de salle";
    const { spans, unlocated } = locateGroups(text, [group("LOC", "b")]);
    expect(spans).toEqual([]);
    expect(unlocated).toBe(1);
  });

  it("« BERT » dans « JPLAMBERT » n'est pas une personne", () => {
    const text = "`CMARTIN`, `EMOREL` et `JPLAMBERT`";
    const { spans } = locateGroups(text, [group("PER", "BERT")]);
    expect(spans).toEqual([]);
  });

  it("écarte un fragment collé à des lettres accentuées, des chiffres ou des marques combinantes", () => {
    const cases: [string, string][] = [
      ["Édouard est là", "douard"],
      ["Zoé2 est là", "Zoé"],
      ["Zoé2 est là", "Zo"],
      ["Le 🎉Marcel arrive", "Marc"],
      ["Cafe\u0301 ouvert", "Caf"],
    ];
    for (const [text, word] of cases) {
      expect(locateGroups(text, [group("PER", word)]).spans, `${word} dans ${text}`).toEqual([]);
    }
  });

  it("texte NFD : un nom accentué en fin de mot est localisé accent compris", () => {
    const text = "Bonjour Rene\u0301 Dupont.".normalize("NFD");
    const { spans, unlocated } = locateGroups(text, [group("PER", "René")]);
    expect(unlocated).toBe(0);
    expect(slices(text, spans)).toEqual(["Rene\u0301"]);
  });

  it("texte NFD : un nom accentué suivi de ponctuation ou de sous-tokens garde son accent", () => {
    const text = "Merci, Rene\u0301. Zoe\u0301 Dupont\nElodie".normalize("NFD");
    const { spans } = locateGroups(text, [group("PER", "René"), group("PER", "Zoé Dupont", 0.9)]);
    expect(slices(text, spans)).toEqual(["Rene\u0301", "Zoe\u0301 Dupont"]);
    const multi = "Rene\u0301 Martin\n\nSophie";
    const groups = groupRawTokens([
      tok("I-PER", "René", 1),
      tok("I-PER", "Martin", 2),
      tok("I-PER", "Sophie", 3),
    ]);
    expect(slices(multi, locateGroups(multi, groups).spans)).toEqual([
      "Rene\u0301 Martin",
      "Sophie",
    ]);
  });

  it("texte NFD : un fragment à l'intérieur d'un mot reste écarté", () => {
    const text = "Rene\u0301e et Ele\u0301onore";
    expect(locateGroups(text, [group("PER", "René")]).spans).toEqual([]);
    expect(locateGroups(text, [group("PER", "leonore")]).spans).toEqual([]);
  });

  it("garde le fragment entouré de ponctuation, d'apostrophes ou de traits d'union", () => {
    const text = "(Marc), l'Anne et Jean-Paul";
    const { spans } = locateGroups(text, [
      group("PER", "Marc"),
      group("PER", "Anne"),
      group("PER", "Paul"),
    ]);
    expect(slices(text, spans)).toEqual(["Marc", "Anne", "Paul"]);
    expect(spans.every((s) => !s.approximate)).toBe(true);
  });

  it("un fragment intramot n'avance pas le curseur et laisse la vraie occurrence suivante", () => {
    const text = "Objet : Marc voit Marc";
    const { spans } = locateGroups(text, [group("LOC", "b"), group("PER", "Marc")]);
    expect(spans.map((s) => [s.start, s.end])).toEqual([[8, 12]]);
  });

  it("préfère l'occurrence alignée même après une occurrence intramot (emoji, répétition)", () => {
    const text = "🎉 Marcel et 🎉 Marc, puis Marc";
    const { spans } = locateGroups(text, [group("PER", "Marc"), group("PER", "Marc")]);
    expect(slices(text, spans)).toEqual(["Marc", "Marc"]);
    expect(spans.map((s) => s.start)).toEqual([text.indexOf("Marc,"), text.lastIndexOf("Marc")]);
  });

  it("reconstruit un nom complet à partir de sous-tokens WordPiece, accents et emojis compris", () => {
    const text = "🎉 Bravo à Zoé Du Pont-Éluard 🎉";
    const groups = groupRawTokens([
      tok("I-PER", "Zo", 3),
      tok("I-PER", "##é", 4),
      tok("I-PER", "Du", 5),
      tok("I-PER", "##pont", 6),
    ]);
    const { spans } = locateGroups(text, groups);
    expect(slices(text, spans)).toEqual(["Zoé Du Pont"]);
  });

  it("coupe un groupe contigu en indices aux sauts de paragraphe", () => {
    const text = "Responsable : Claire Martin\n\nSophie, merci de contacter Élodie";
    const groups = groupRawTokens([
      tok("I-PER", "Claire", 3),
      tok("I-PER", "Martin", 4),
      tok("I-PER", "Sophie", 5),
      tok("I-PER", "Élodie", 10),
    ]);
    expect(groups).toHaveLength(2);
    const { spans } = locateGroups(text, groups);
    expect(slices(text, spans)).toEqual(["Claire Martin", "Sophie", "Élodie"]);
  });

  it("coupe aux sauts de ligne, de page et séparateurs Unicode, sans toucher les noms d'une ligne", () => {
    for (const sep of ["\n", "\r", "\r\n", "\f", "\v", "\u2028", "\u2029"]) {
      const text = `Anne Dupré${sep}Bob Léger`;
      const groups = groupRawTokens([
        tok("I-PER", "Anne", 1),
        tok("I-PER", "Dupré", 2),
        tok("I-PER", "Bob", 3),
        tok("I-PER", "Léger", 4),
      ]);
      expect(slices(text, locateGroups(text, groups).spans)).toEqual(["Anne Dupré", "Bob Léger"]);
    }
    const oneLine = "Anne Dupré Bob Léger";
    const groups = groupRawTokens([
      tok("I-PER", "Anne", 1),
      tok("I-PER", "Dupré", 2),
      tok("I-PER", "Bob", 3),
      tok("I-PER", "Léger", 4),
    ]);
    expect(slices(oneLine, locateGroups(oneLine, groups).spans)).toEqual([oneLine]);
  });

  it("ne coupe pas un nom à trait d'union renvoyé à la ligne", () => {
    const groups = groupRawTokens([
      tok("I-PER", "Jean", 1),
      tok("I-PER", "-", 2),
      tok("I-PER", "Pierre", 3),
      tok("I-PER", "Martin", 4),
    ]);
    for (const [text, expected] of [
      ["Signé Jean-\nPierre Martin.", ["Jean-\nPierre Martin"]],
      ["Signé Jean-\r\nPierre Martin.", ["Jean-\r\nPierre Martin"]],
      ["Signé Jean-\fPierre Martin.", ["Jean-\fPierre Martin"]],
      ["Signé Jean-\vPierre Martin.", ["Jean-\vPierre Martin"]],
      ["Signé Jean‐ \n Pierre Martin.", ["Jean‐ \n Pierre Martin"]],
      // Ligne vide ou séparateur de paragraphe : la coupure s'applique toujours.
      ["Signé Jean-\n\nPierre Martin.", ["Jean-", "Pierre Martin"]],
      ["Signé Jean-\f\vPierre Martin.", ["Jean-", "Pierre Martin"]],
      ["Signé Jean-\f\nPierre Martin.", ["Jean-", "Pierre Martin"]],
      ["Signé Jean- Pierre Martin.", ["Jean-", "Pierre Martin"]],
    ] as const) {
      const g = text.includes("‐")
        ? groupRawTokens([
            tok("I-PER", "Jean", 1),
            tok("I-PER", "‐", 2),
            tok("I-PER", "Pierre", 3),
            tok("I-PER", "Martin", 4),
          ])
        : groups;
      expect(slices(text, locateGroups(text, g).spans)).toEqual(expected);
    }
  });

  it("un saut de ligne coupe aussi les groupes SentencePiece et garde les mots coupés d'une ligne", () => {
    const text = "Mme Du pont\n\nSophie";
    const groups = groupRawTokens([
      tok("I-PER", "▁Du", 2),
      tok("I-PER", "pont", 3),
      tok("I-PER", "▁Sophie", 4),
    ]);
    const { spans } = locateGroups(text, groups);
    expect(slices(text, spans)).toEqual(["Du pont", "Sophie"]);
  });

  it("compte les entités non localisées et ignore les mots vides", () => {
    const { spans, unlocated } = locateGroups("Bonjour tout le monde", [
      group("PER", "Inconnu"),
      group("PER", ""),
      group("MISC", "Introuvable"),
      group("LOC", "monde"),
    ]);
    expect(unlocated).toBe(2);
    expect(spans).toHaveLength(1);
    expect(spans[0]?.entityType).toBe("LOCATION");
  });

  it("une entité non retrouvée n'avance pas le curseur", () => {
    const text = "Alice voit Bob";
    const { spans } = locateGroups(text, [
      group("PER", "Zorglub"),
      group("PER", "Alice"),
      group("PER", "Bob"),
    ]);
    expect(slices(text, spans)).toEqual(["Alice", "Bob"]);
  });

  it("gère les espaces insécables et les sauts de ligne dans le texte", () => {
    const text = "Bonjour,\n\nMarie Curie";
    const { spans } = locateGroups(text, [group("PER", "Marie Curie")]);
    expect(slices(text, spans)).toEqual(["Marie Curie"]);
  });
});

describe("locateGroups : lettres inconnues du modèle (#98)", () => {
  const locate = (text: string, tokens: RawToken[]) => locateGroups(text, groupRawTokens(tokens));

  it("recompose un nom coupé par un jeton sauté (« Müller » → « M », « ller »)", () => {
    const text = "Rose Müller et Chinwe Müller.";
    const { spans, unlocated } = locate(text, [
      tok("I-PER", "Rose", 1, 0.8),
      tok("I-PER", "M", 2, 0.8),
      tok("I-PER", "ller", 4, 0.5),
      tok("I-PER", "Chin", 6),
      tok("I-PER", "we", 7),
      tok("I-PER", "M", 8),
      tok("I-PER", "ller", 10),
    ]);
    expect(slices(text, spans)).toEqual(["Rose Müller", "Chinwe Müller"]);
    // Moyenne sur les jetons des deux groupes.
    expect(spans[0]?.score).toBeCloseTo(0.7);
    expect(unlocated).toBe(0);
  });

  it("plusieurs lettres inconnues, en début, au milieu et en fin de mot", () => {
    const text = "Vu : Öztürk, Mehmet Kayaö.";
    const { spans } = locate(text, [
      tok("I-PER", "zt", 5),
      tok("I-PER", "rk", 7),
      tok("I-PER", "Mehmet", 9),
      tok("I-PER", "Kaya", 10),
    ]);
    expect(slices(text, spans)).toEqual(["Öztürk", "Mehmet Kayaö"]);
  });

  it("texte NFD : la lettre et ses marques sont reprises entières", () => {
    const text = "Rose Mu\u0308ller arrive.";
    const { spans } = locate(text, [
      tok("I-PER", "Rose", 1),
      tok("I-PER", "M", 2),
      tok("I-PER", "ller", 4),
    ]);
    expect(slices(text, spans)).toEqual(["Rose Mu\u0308ller"]);
  });

  it("coupe toujours aux sauts de ligne", () => {
    const text = "Rose Müller\n\nPaul";
    const { spans } = locate(text, [
      tok("I-PER", "Rose", 1),
      tok("I-PER", "M", 2),
      tok("I-PER", "ller", 4),
      tok("I-PER", "Paul", 5),
    ]);
    expect(slices(text, spans)).toEqual(["Rose Müller", "Paul"]);
  });

  it("ne réunit ni deux mots séparés, ni un mot coupé par des lettres ASCII", () => {
    const two = "Claire et Paul";
    expect(
      slices(two, locate(two, [tok("I-PER", "Claire", 1), tok("I-PER", "Paul", 3)]).spans),
    ).toEqual(["Claire", "Paul"]);
    const spaced = "Clair ü Paul";
    expect(
      slices(spaced, locate(spaced, [tok("I-PER", "Clair", 1), tok("I-PER", "Paul", 3)]).spans),
    ).toEqual(["Clair", "Paul"]);
    const ascii = "JPLAMBERT";
    expect(locate(ascii, [tok("I-PER", "JP", 1), tok("I-PER", "BERT", 3)]).spans).toEqual([]);
    expect(locate(ascii, [tok("I-PER", "BERT", 3)]).spans).toEqual([]);
  });

  it("ne réunit pas deux étiquettes différentes", () => {
    const text = "Müller";
    expect(locate(text, [tok("I-PER", "M", 1), tok("I-LOC", "ller", 3)]).spans).toEqual([]);
  });
});

describe("locateGroups : mot recomposé et mot entier dans le même texte (#98)", () => {
  /** Un groupe qui peut venir des deux mots : sans position sûre, les deux doivent être couverts. */
  const cases: [string, string, string, string[]][] = [
    ["PER", "Le code Ådelval est valide. Delval signe.", "Delval", ["Ådelval", "Delval"]],
    ["PER", "Delval signe. Le code Ådelval est valide.", "Delval", ["Delval"]],
    [
      "PER",
      "Le code Évandelbrouck est valide. Vandelbrouck signe.",
      "Vandelbrouck",
      ["Évandelbrouck", "Vandelbrouck"],
    ],
    ["PER", "Vandelbrouck signe. Le code Évandelbrouck.", "Vandelbrouck", ["Vandelbrouck"]],
    ["ORG", "Le code Orvalysé est faux. Orvalys a signé.", "Orvalys", ["Orvalysé", "Orvalys"]],
    ["ORG", "Orvalys a signé. Le code Orvalysé est faux.", "Orvalys", ["Orvalys"]],
  ];
  it.each(cases)("%s, position inconnue : %s", (label, text, word, expected) => {
    const { spans, unlocated } = locateGroups(text, [{ ...group(label, word), first: 4, last: 4 }]);
    expect(slices(text, spans)).toEqual(expected);
    expect(unlocated).toBe(0);
  });

  it.each(["PER", "ORG"])("%s : plusieurs répétitions, aucun mot entier perdu", (label) => {
    const text = "Ådelval, Delval, Ådelval, Delval, Delval.";
    for (const n of [1, 2, 3]) {
      const groups = Array.from({ length: n }, (_, i) => ({
        ...group(label, "Delval"),
        first: 3 * i + 1,
        last: 3 * i + 1,
      }));
      const whole = slices(text, locateGroups(text, groups).spans).filter((v) => v === "Delval");
      expect(whole, `${n} groupes`).toHaveLength(n);
    }
  });

  it("position connue : seul le mot visé par le modèle s'ajoute", () => {
    const text = "Le code Ådelval est valide. Delval signe.";
    const at = (start: number) =>
      slices(
        text,
        locateGroups(text, [{ ...group("PER", "Delval"), first: 1, last: 1, start }]).spans,
      );
    expect(at(text.lastIndexOf("Delval"))).toEqual(["Delval"]);
    // Le modèle visait le premier : le second, que la recherche ordinaire couvrait, le reste.
    expect(at(text.indexOf("delval"))).toEqual(["Ådelval", "Delval"]);
  });

  it("avec les positions, ne couvre jamais moins que la recherche de mots entiers", () => {
    const words = ["Delval", "Ådelval", "Müller", "ller", "Orvalysé", "Orvalys", "et", "Zoé", "M"];
    const pieces = ["Delval", "delval", "M", "ller", "Orvalys", "Zoé", "Delval et", "Zo"];
    let seed = 98;
    const pick = <T>(list: readonly T[]): T => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return list[Math.floor((seed / 2147483648) * list.length)] as T;
    };
    for (let round = 0; round < 3000; round++) {
      const text = Array.from({ length: 9 }, () => pick(words)).join(" ");
      let index = 0;
      const groups = Array.from({ length: 4 }, () => {
        const first = (index += pick([2, 3]));
        const start = pick([undefined, pick([...text].map((_, i) => i))]);
        return {
          ...group(pick(["PER", "ORG", "MISC"]), pick(pieces)),
          first,
          last: first,
          ...(start === undefined ? {} : { start }),
        };
      });
      // Sans `first` ni `last`, rien n'est recomposé : c'est la recherche d'avant #98.
      const before = locateGroups(
        text,
        groups.map((g) => group(g.label, g.word)),
      ).spans;
      const after = dedupeSpans(locateGroups(text, groups).spans);
      for (const b of dedupeSpans(before)) {
        for (let i = b.start; i < b.end; i++) {
          if (text[i] === " ") continue;
          expect(
            after.some((a) => a.start <= i && i < a.end),
            `« ${text} » : ${JSON.stringify(groups)}`,
          ).toBe(true);
        }
      }
    }
  });
});

describe("anchorTokens (#98)", () => {
  const starts = (text: string, tokens: RawToken[], pieces: string[]) =>
    anchorTokens(text, tokens, pieces).map((t) => t.start);

  it("donne la position réelle, lettres inconnues et emoji compris", () => {
    const text = "🎉 Ådelval. Delval";
    //              <s>, 🎉, « ▁ », Å, del, val, ., Del, val, </s>
    const pieces = ["", "", "", "", "del", "val", ".", "Del", "val", ""];
    expect(starts(text, [tok("I-PER", "Del", 7), tok("I-PER", "val", 8)], pieces)).toEqual([
      12, 15,
    ]);
    expect(starts(text, [tok("I-PER", "del", 4)], pieces)).toEqual([4]);
  });

  it("au moindre doute, ne donne aucune position", () => {
    const token = tok("I-PER", "Paul", 2);
    // Texte ASCII sauté, jeton différent, texte restant : la lecture n'est pas sûre.
    expect(starts("Xavier Paul", [token], ["", "", "Paul"])).toEqual([undefined]);
    expect(starts("Paul Paul", [token], ["", "Paul", "Marc"])).toEqual([undefined]);
    expect(starts("é Paul dort", [token], ["", "é", "Paul", ""])).toEqual([undefined]);
    expect(starts("é Paul", [tok("I-PER", "Marc", 2)], ["", "é", "Paul"])).toEqual([undefined]);
  });

  it("recognizeSegments s'en sert, et couvre les deux occurrences sans lui", async () => {
    const text = "Le code Ådelval est valide. Delval signe.";
    const classify = () => Promise.resolve([tok("I-PER", "Delval", 9)]);
    const pieces = [
      "",
      "Le",
      "code",
      "",
      "",
      "delval",
      "est",
      "valide",
      ".",
      "Delval",
      "signe",
      ".",
    ];
    const values = async (tokenPieces?: () => string[]) =>
      slices(text, await recognizeSegments(text, classify, tokenPieces ? { tokenPieces } : {}));
    expect(await values(() => pieces)).toEqual(["Delval"]);
    expect(await values()).toEqual(["Ådelval", "Delval"]);
    expect(await values(() => ["illisible"])).toEqual(["Ådelval", "Delval"]);
  });
});

describe("segmentText", () => {
  it("renvoie un seul segment identique au texte quand il est court", () => {
    expect(segmentText("Bonjour Marie.")).toEqual([{ offset: 0, text: "Bonjour Marie." }]);
    expect(segmentText("")).toEqual([]);
  });

  it("borne les segments, couvre tout le texte et recouvre d'environ 100 unités", () => {
    const sentence = "Marie Curie habite à Nyon depuis longtemps. ";
    const text = sentence.repeat(120).trim();
    const segments = segmentText(text, 1000, 100);
    expect(segments.length).toBeGreaterThan(4);
    let covered = 0;
    segments.forEach((s, i) => {
      expect(s.text.length).toBeLessThanOrEqual(1000);
      expect(text.slice(s.offset, s.offset + s.text.length)).toBe(s.text);
      expect(s.offset).toBeLessThanOrEqual(covered); // pas de trou
      covered = Math.max(covered, s.offset + s.text.length);
      if (i > 0) {
        const prev = segments[i - 1]!;
        const lap = prev.offset + prev.text.length - s.offset;
        expect(lap).toBeGreaterThan(40);
        expect(lap).toBeLessThanOrEqual(100);
      }
    });
    expect(covered).toBe(text.length);
  });

  it("coupe de préférence après une fin de phrase", () => {
    const text = `${"mot ".repeat(60)}Fin de phrase. ${"autre ".repeat(60)}`.trim();
    const [first] = segmentText(text, 300, 50);
    expect(first?.text.endsWith("Fin de phrase. ")).toBe(true);
  });

  it("coupe après un espace à défaut de fin de phrase, et ne coupe pas les paires de substitution", () => {
    const text = "mot 😊 ".repeat(400).trim();
    for (const s of segmentText(text, 100, 20)) {
      const first = s.text.charCodeAt(0);
      const last = s.text.charCodeAt(s.text.length - 1);
      expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
    const noSpace = "😊".repeat(300);
    const segments = segmentText(noSpace, 51, 10);
    expect(segments.length).toBeGreaterThan(5);
    for (const s of segments) {
      expect(s.text.charCodeAt(s.text.length - 1) & 0xfc00).not.toBe(0xd800);
      expect(s.text.charCodeAt(0) & 0xfc00).not.toBe(0xdc00);
    }
  });

  it("progresse toujours, même sans espace", () => {
    const segments = segmentText("x".repeat(5000), 100, 30);
    expect(segments[segments.length - 1]!.offset + segments[segments.length - 1]!.text.length).toBe(
      5000,
    );
    expect(segments.length).toBeLessThan(200);
  });

  it("refuse une taille invalide", () => {
    expect(() => segmentText("abc", 5)).toThrow(RangeError);
  });
});

describe("dedupeSpans", () => {
  const span = (start: number, end: number, score = 0.9): NerSpan => ({
    start,
    end,
    score,
    entityType: "PERSON",
    approximate: false,
  });

  it("garde la plus longue en cas de chevauchement", () => {
    expect(
      dedupeSpans([span(10, 15), span(10, 25), span(20, 30)]).map((s) => [s.start, s.end]),
    ).toEqual([[10, 25]]);
  });

  it("garde le meilleur score à longueur égale, et un seul de deux doublons identiques", () => {
    const kept = dedupeSpans([span(0, 5, 0.6), span(0, 5, 0.95), span(0, 5, 0.95)]);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.score).toBe(0.95);
  });

  it("conserve les entités adjacentes ou disjointes, triées", () => {
    const kept = dedupeSpans([span(20, 25), span(0, 5), span(5, 10)]);
    expect(kept.map((s) => s.start)).toEqual([0, 5, 20]);
  });
});

describe("recognizeSegments (textes longs)", () => {
  const lexicon = {
    Marie: "B-PER",
    Curie: "I-PER",
    Claire: "B-PER",
    Dubois: "I-PER",
    Nyon: "B-LOC",
    Acme: "B-ORG",
  };
  const filler = (n: number) => "lorem ".repeat(n);

  it("une entité à cheval sur la frontière de segment est trouvée entière, une seule fois", async () => {
    // « Marie » finit le premier segment, « Curie » commence l'espace suivant.
    const prefix = filler(165).slice(0, 990); // 990 unités
    const text = `${prefix}Marie Curie${" ipsum".repeat(200)}`;
    const classify = fakeClassifier(lexicon);
    const spans = await recognizeSegments(text, classify, { maxChars: 1000, overlap: 100 });
    expect(classify.calls.length).toBeGreaterThanOrEqual(2);
    // Le premier segment ne contient que « Marie » : sans recouvrement, « Curie » serait perdu.
    expect(classify.calls[0]).toContain("Marie");
    expect(classify.calls[0]).not.toContain("Curie");
    expect(slices(text, spans)).toEqual(["Marie Curie"]);
  });

  it("donne les mêmes positions qu'une analyse d'un seul tenant", async () => {
    const sentences = [
      "Claire Dubois travaille chez Acme à Nyon.",
      "Le lundi, Marie Curie répond au courriel de Claire Dubois.",
      "Rien à signaler ici, tout est calme.",
      "Acme et Nyon sont cités sans personne.",
    ];
    const text = Array.from({ length: 60 }, (_, i) => sentences[i % sentences.length]).join(" ");
    const whole = await recognizeSegments(text, fakeClassifier(lexicon, { fold: true }), {
      maxChars: 1_000_000,
    });
    const chunked = await recognizeSegments(text, fakeClassifier(lexicon, { fold: true }), {
      maxChars: 200,
      overlap: 60,
    });
    expect(chunked.length).toBeGreaterThan(60);
    expect(chunked.map((s) => [s.start, s.end, s.entityType])).toEqual(
      whole.map((s) => [s.start, s.end, s.entityType]),
    );
  });

  it("texte court : un seul appel, positions exactes", async () => {
    const text = "Bonjour Marie Curie, de Nyon.";
    const classify = fakeClassifier(lexicon);
    const spans = await recognizeSegments(text, classify);
    expect(classify.calls).toEqual([text]);
    expect(slices(text, spans)).toEqual(["Marie Curie", "Nyon"]);
  });

  it("traite 20 000 caractères avec des positions exactes et sans doublon", async () => {
    const sentence = "Claire Dubois a écrit à Acme depuis Nyon, merci de répondre vite. ";
    const text = sentence.repeat(Math.ceil(20_000 / sentence.length)).slice(0, 20_000);
    const spans = await recognizeSegments(text, fakeClassifier(lexicon), { minScore: 0.5 });
    const values = slices(text, spans);
    expect(values.every((v) => ["Claire Dubois", "Acme", "Nyon"].includes(v))).toBe(true);
    // Une dernière phrase tronquée peut perdre une entité : on compte avec la tolérance d'une phrase.
    const expected = Math.floor(20_000 / sentence.length) * 3;
    expect(values.length).toBeGreaterThanOrEqual(expected);
    expect(values.length).toBeLessThanOrEqual(expected + 3);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i]!.start).toBeGreaterThanOrEqual(spans[i - 1]!.end);
    }
  });

  it("écarte les entités sous le seuil de score", async () => {
    const text = "Marie Curie et Nyon";
    const low = await recognizeSegments(text, fakeClassifier(lexicon, { score: 0.4 }), {
      minScore: 0.5,
    });
    expect(low).toEqual([]);
    const ok = await recognizeSegments(text, fakeClassifier(lexicon, { score: 0.6 }), {
      minScore: 0.5,
    });
    expect(ok).toHaveLength(2);
  });

  it("lève AbortError quand le signal est déjà annulé et entre deux segments", async () => {
    const text = `${filler(400)}Marie Curie`;
    const controller = new AbortController();
    controller.abort();
    await expect(
      recognizeSegments(text, fakeClassifier(lexicon), { signal: controller.signal }),
    ).rejects.toBeInstanceOf(AbortError);

    const later = new AbortController();
    const classify = fakeClassifier(lexicon);
    const wrapped: typeof classify = Object.assign(
      (t: string) => {
        later.abort(); // annulation pendant le premier segment
        return classify(t);
      },
      { calls: classify.calls },
    );
    await expect(
      recognizeSegments(text, wrapped, { maxChars: 500, signal: later.signal }),
    ).rejects.toBeInstanceOf(AbortError);
    expect(classify.calls).toHaveLength(1);
  });

  it("ignore un segment qui ne contient que des espaces", async () => {
    const classify = fakeClassifier(lexicon);
    await recognizeSegments("   \n  ", classify);
    expect(classify.calls).toEqual([]);
  });
});

describe("yieldToEventLoop", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("utilise setImmediate quand il existe (Node), sans passer par setTimeout", async () => {
    const immediate = vi.spyOn(globalThis, "setImmediate");
    const timeout = vi.spyOn(globalThis, "setTimeout");
    await yieldToEventLoop();
    expect(immediate).toHaveBeenCalledTimes(1);
    expect(timeout).not.toHaveBeenCalled();
  });

  it("garde setTimeout(0) quand setImmediate est absent (navigateur, worker)", async () => {
    vi.stubGlobal("setImmediate", undefined);
    const timeout = vi.spyOn(globalThis, "setTimeout");
    await yieldToEventLoop();
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 0);
  });
});

describe("buildDetections", () => {
  it("construit des détections conformes au contrat, sans valeur dans l'explication", () => {
    const text = "Écrire à Camille Rochat demain";
    const spans: NerSpan[] = [
      { start: 9, end: 23, entityType: "PERSON", score: 0.934, approximate: false },
    ];
    let n = 0;
    const [d] = buildDetections(spans, "org/modele", () => `d${++n}`);
    expect(d).toMatchObject({
      id: "d1",
      start: 9,
      end: 23,
      entityType: "PERSON",
      score: 0.934,
      recognizerId: "ner/org/modele",
      packId: "ner",
      source: "ner",
    });
    expect(text.slice(d!.start, d!.end)).toBe("Camille Rochat");
    expect(d!.explanation.join(" ")).not.toContain("Camille");
    expect(d!.explanation.join(" ")).toContain("0,93");
  });
});

describe("createProgressTracker", () => {
  it("agrège les fichiers, ne recule jamais et plafonne à 0,99", () => {
    const track = createProgressTracker();
    expect(track({ status: "initiate", file: "a" })).toBeNull();
    expect(track({ status: "progress", file: "tokenizer.json", loaded: 50, total: 100 })).toBe(0.5);
    expect(track({ status: "progress", file: "model.onnx", loaded: 0, total: 900 })).toBe(0.5);
    expect(track({ status: "progress", file: "model.onnx", loaded: 450, total: 900 })).toBe(0.5);
    expect(track({ status: "progress", file: "model.onnx", loaded: 900, total: 900 })).toBeCloseTo(
      0.95,
    );
    expect(track({ status: "done", file: "tokenizer.json" })).toBe(0.99);
    expect(track({ status: "ready" })).toBeNull();
  });
});

describe("recognizeSegments : fenêtre du modèle en jetons (audit, constat 1)", () => {
  const lexicon = { Chinwe: "B-PER", Adeyemi: "I-PER" };
  // Jetons imités : un mot ou un signe = un jeton, plus les deux jetons spéciaux du modèle.
  const pieces = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)];
  const countTokens = (text: string) => pieces(text).length + 2;
  /** Comme le pipeline Transformers.js : tout ce qui dépasse la fenêtre est ignoré, sans erreur. */
  function truncating(maxTokens: number) {
    const inner = fakeClassifier(lexicon);
    const classify = (text: string) => {
      const kept = pieces(text)[maxTokens - 3];
      return inner(kept ? text.slice(0, kept.index + kept[0].length) : text);
    };
    return Object.assign(classify, { calls: inner.calls });
  }
  // 600 jetons de références techniques avant le nom, dans un seul segment de 1000 caractères.
  const dense = "a1-b2-c3-d4 ".repeat(80).slice(0, 900);
  const text = `${dense}\nChinwe Adeyemi a signé.`;

  it("perdrait le nom en fin de segment sans compter les jetons (comportement d'avant)", async () => {
    expect(countTokens(text)).toBeGreaterThan(512);
    expect(await recognizeSegments(text, truncating(512))).toEqual([]);
  });

  it("redécoupe le segment trop dense et trouve le nom, positions exactes", async () => {
    const classify = truncating(512);
    const spans = await recognizeSegments(text, classify, { countTokens, maxTokens: 512 });
    expect(slices(text, spans)).toEqual(["Chinwe Adeyemi"]);
    expect(classify.calls.length).toBeGreaterThan(1);
    expect(classify.calls.every((call) => countTokens(call) <= 512)).toBe(true);
  });

  it("ne change rien à un segment qui tient dans la fenêtre", async () => {
    const short = "Rapport de Chinwe Adeyemi, rien d'autre.";
    const classify = truncating(512);
    const spans = await recognizeSegments(short, classify, { countTokens, maxTokens: 512 });
    expect(classify.calls).toEqual([short]);
    expect(slices(short, spans)).toEqual(["Chinwe Adeyemi"]);
  });

  it("fitSegments couvre tout le segment, sans trou, chaque partie dans la fenêtre", () => {
    const parts = fitSegments({ offset: 40, text }, countTokens, 64, 30);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts[0]!.offset).toBe(40);
    expect(parts.at(-1)!.offset + parts.at(-1)!.text.length).toBe(40 + text.length);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      expect(text.slice(p.offset - 40, p.offset - 40 + p.text.length)).toBe(p.text);
      expect(countTokens(p.text)).toBeLessThanOrEqual(64);
      if (i > 0)
        expect(p.offset).toBeLessThanOrEqual(parts[i - 1]!.offset + parts[i - 1]!.text.length);
    }
  });

  it("refuse plutôt que de tronquer un segment minimal qui dépasse encore", () => {
    expect(() => fitSegments({ offset: 0, text: "x".repeat(20) }, () => 99, 10)).toThrow(/dense/);
  });
});

it("présente un nom entier au classifieur dense sans dépasser son budget", async () => {
  const name = "Ana Maria de la Fontaine y Jean-Baptiste de Montclar Pereira";
  const text = "a".repeat(92) + " " + name + " " + "b".repeat(510);
  const classify = async (part: string) => {
    expect(3 * part.length + 2).toBeLessThanOrEqual(512);
    const visible = part.slice(0, 170);
    return visible.includes(name) ? [{ entity: "B-PER", word: name, index: 1, score: 0.99 }] : [];
  };
  const spans = await recognizeSegments(text, classify, {
    countTokens: (s) => 3 * s.length + 2,
    maxTokens: 512,
  });
  expect(spans.some((s) => s.start === 93 && s.end === 93 + name.length)).toBe(true);
});
