/**
 * Résolution d'entités : décide si une forme de surface (« Mme Martin »)
 * désigne une entité déjà connue de la session ou une nouvelle.
 *
 * Fonctions pures, sans état : la session leur passe ses entités.
 *
 * PERSON
 * ------
 * La forme est normalisée (casse, accents, espaces, ponctuation, titres de
 * civilité) puis analysée en { prénoms, nom } :
 *  - les mots à partir de la première particule (de, du, des, d', la, le, les,
 *    l', van, von, der, den, di, da, del, della, dos, das, el, ter, ten)
 *    forment le nom (« Jean-Pierre de La Tour » : prénom « jean-pierre », nom
 *    « de la tour ») ; sans particule, le dernier mot est le nom ;
 *  - un nom précédé de particules a un « cœur » : « de La Tour », « La Tour »
 *    et « Tour » ont le même cœur « tour ».
 * Règles, dans l'ordre :
 *  1. forme normalisée identique à une forme connue : même entité ;
 *  2. mêmes mots complets dans un ordre différent, hors titres et particules
 *     (au moins deux mots) : rattachée à l'unique entité, needsReview.
 *     Plusieurs candidats : nouvelle entité, needsReview ;
 *  3. initiale + nom (« C. Martin ») : rattachée à l'unique entité dont un
 *     prénom commence par cette initiale et dont le nom a le même cœur ;
 *     needsReview. Plusieurs candidats : nouvelle entité, needsReview ;
 *  4. un seul mot, ou un nom seul avec particule (« La Tour »), égal au
 *     premier prénom ou au cœur du nom d'exactement une entité : rattachée,
 *     needsReview. Pour un mot unique, les identifiants dérivés d’un nom complet
 *     (CMARTIN, EMOREL, JPLAMBERT, claire.martin…) participent à la même recherche ;
 *     une initiale seule ne suffit pas. Plusieurs entités : nouvelle entité, needsReview ;
 *  5. sinon : nouvelle entité.
 *
 * Limites connues
 *  - Un prénom composé (« Jean-Pierre ») est un seul mot : « Jean » ne s'y
 *    rattache pas.
 *  - Prénoms multiples sans particule (« Jean Pierre Dupont ») : seul le
 *    dernier mot est le nom ; « Jean Dupont » reste une autre entité.
 *  - Noms composés sans particule ni trait d'union (« Dupont Martin ») : le
 *    dernier mot est pris pour le nom.
 *  - « Claire Martin » citée après « Claire » seule : nouvelle entité (le
 *    rattachement ne va que du connu vers le partiel) ; à fusionner à la main.
 *  - Surnoms et fautes de frappe : non gérés. Les initiales ne participent
 *    pas au rapprochement par ordre inversé.
 *  - « M. Dupont » et « Mme Dupont » reçoivent le même pseudonyme : les titres
 *    sont retirés à la normalisation et le pack exclut le titre de
 *    l'intervalle détecté, donc la civilité ne distingue pas deux personnes
 *    (deux membres d'une même famille, par exemple). C'est à l'utilisateur de
 *    scinder l'entité (`split`) quand ce sont deux personnes différentes.
 *  - « M. » est toujours un titre, jamais une initiale ; « Me » toujours un
 *    titre s'il est suivi d'un autre mot.
 *
 * ORGANIZATION et LOCATION : correspondance exacte après normalisation
 * (casse, accents, espaces, ponctuation finale), sans titres.
 *
 * Autres types : correspondance exacte après normalisation légère (voir
 * `normalizeForm`).
 */
import type { Entity, EntityType } from "../types/index.ts";
import {
  derivedPersonIdentifiers,
  familyNameVariants,
  isPersonNameParticle,
} from "./person-identifiers.ts";

const TITLES: ReadonlySet<string> = new Set([
  "m",
  "mr",
  "mme",
  "mlle",
  "mrs",
  "ms",
  "dr",
  "pr",
  "me",
  "monsieur",
  "madame",
  "mademoiselle",
  "maitre",
  "docteur",
  "professeur",
]);

/** Types dont la valeur est un identifiant : espaces, points et tirets sont sans signification. */
const SEPARATED_IDENTIFIERS: ReadonlySet<EntityType> = new Set([
  "PHONE",
  "CH_AVS",
  "CH_UID",
  "FR_NIR",
  "FR_SIREN",
  "FR_SIRET",
  "CREDIT_CARD",
]);

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "");
}

/** Mots minuscules, sans accents, sans ponctuation en bordure ; « d'Aubigné » → « d' », « aubigne ». */
function words(form: string): string[] {
  const base = stripAccents(form).toLowerCase().replace(/[’‘`]/gu, "'");
  const out: string[] = [];
  for (const raw of base.split(/\s+/u)) {
    const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!w) continue;
    const elision = /^([dl]')(.+)$/u.exec(w);
    if (elision) out.push(elision[1] as string, elision[2] as string);
    else out.push(w);
  }
  return out;
}

function join(ws: readonly string[]): string {
  let out = "";
  ws.forEach((w, i) => {
    out += i > 0 && !(ws[i - 1] as string).endsWith("'") ? ` ${w}` : w;
  });
  return out;
}

/** Retire les titres de civilité en tête, en gardant au moins un mot. */
function stripTitles(ws: string[]): string[] {
  let i = 0;
  while (i < ws.length - 1 && TITLES.has(ws[i] as string)) i++;
  return ws.slice(i);
}

/** Même ensemble de mots complets, doublons conservés ; jamais une simple initiale. */
function unorderedPersonKey(form: string): string | undefined {
  const tokens = stripTitles(words(form)).filter((word) => !isPersonNameParticle(word));
  if (
    tokens.length < 2 ||
    tokens.some(
      (word) =>
        !/^[\p{L}]+(?:[-'][\p{L}]+)*$/u.test(word) || (word.match(/\p{L}/gu)?.length ?? 0) < 2,
    )
  ) {
    return undefined;
  }
  return tokens.sort().join(" ");
}

const IDENTIFIER_GAPS = /[\s\u00ad\u200b-\u200d\u2060\ufeff]+/gu;
const IDENTIFIER_SEPARATORS =
  /[\s.\-\u2010-\u2015\u2212\ufe58\ufe63\uff0d\u00ad\u200b-\u200d\u2060\ufeff]+/gu;

/**
 * Forme normalisée servant de clé de comparaison exacte.
 *  - PERSON : sans titres ; ORGANIZATION, LOCATION : casse, accents, espaces,
 *    ponctuation en bordure ;
 *  - EMAIL : minuscules ; IBAN : sans espaces, majuscules ;
 *  - téléphone, AVS, IDE, NIR, SIREN, SIRET, carte : sans espaces, points ni tirets,
 *    majuscules ;
 *  - autres types : espaces normalisés, casse conservée (un secret est sensible à la casse).
 * Espaces, tirets Unicode et caractères invisibles d'un identifiant ne le distinguent pas.
 */
export function normalizeForm(form: string, entityType: EntityType): string {
  switch (entityType) {
    case "PERSON":
      return join(stripTitles(words(form)));
    case "ORGANIZATION":
    case "LOCATION":
      return join(words(form));
    case "EMAIL":
      return form.trim().toLowerCase();
    case "IBAN":
      return form.replace(IDENTIFIER_SEPARATORS, "").toUpperCase();
    default:
      return SEPARATED_IDENTIFIERS.has(entityType)
        ? form.replace(IDENTIFIER_SEPARATORS, "").toUpperCase()
        : form.trim().replace(/\s+/gu, " ");
  }
}

interface ParsedName {
  key: string;
  /** `single` : un mot ; `family` : nom seul commençant par une particule ; `full` : prénom(s) + nom. */
  kind: "single" | "family" | "full";
  /** Prénoms (vide sauf pour `full`). */
  given: string[];
  /** Nom sans les particules de tête (« tour » pour « de la tour »). */
  core: string;
  /** Mots du patronyme, particules comprises. */
  family: string[];
}

function parseName(form: string): ParsedName {
  const ws = stripTitles(words(form));
  const key = join(ws);
  const p = ws.findIndex(isPersonNameParticle);
  const coreOf = (family: string[]): string => {
    let i = 0;
    while (i < family.length - 1 && isPersonNameParticle(family[i] as string)) i++;
    return join(family.slice(i));
  };
  if (p === 0)
    return { key, kind: "family", given: [], core: coreOf(ws), family: join(ws).split(" ") };
  if (p > 0)
    return {
      key,
      kind: "full",
      given: ws.slice(0, p),
      core: coreOf(ws.slice(p)),
      family: join(ws.slice(p)).split(" "),
    };
  if (ws.length <= 1)
    return { key, kind: "single", given: [], core: key, family: join(ws).split(" ") };
  return {
    key,
    kind: "full",
    given: ws.slice(0, -1),
    core: ws[ws.length - 1] as string,
    family: ws.slice(-1),
  };
}

/** Résultat de la résolution d'une forme. */
export type ResolutionMatch =
  /** Forme déjà connue de cette entité (aucun changement de `needsReview`). */
  | { outcome: "exact"; entity: Entity }
  /** Forme partielle rattachée à une entité : `needsReview` doit passer à vrai. */
  | { outcome: "attached"; entity: Entity }
  /** Aucune entité ne convient : en créer une avec ce `needsReview`. */
  | { outcome: "new"; needsReview: boolean };

/**
 * Cherche l'entité de `entities` (de même type) désignée par `form`.
 * Ne modifie rien.
 */
export function matchSurfaceForm(
  form: string,
  entityType: EntityType,
  entities: readonly Entity[],
): ResolutionMatch {
  const key = normalizeForm(form, entityType);
  const candidates = entities.filter((e) => e.entityType === entityType);

  const exact = candidates.find((e) =>
    e.surfaceForms.some((f) => normalizeForm(f, entityType) === key),
  );
  if (exact) return { outcome: "exact", entity: exact };
  if (entityType !== "PERSON") return { outcome: "new", needsReview: false };

  const query = parseName(form);
  const pick = (matching: Entity[]): ResolutionMatch =>
    matching.length === 1
      ? { outcome: "attached", entity: matching[0] as Entity }
      : { outcome: "new", needsReview: matching.length > 1 };

  // Ordre administratif « DUPONT Jean ». La correspondance exacte ci-dessus
  // reste prioritaire pour respecter une séparation manuelle des deux formes.
  const unorderedKey = unorderedPersonKey(form);
  if (unorderedKey !== undefined) {
    const reordered = candidates.filter((e) =>
      e.surfaceForms.some((f) => unorderedPersonKey(f) === unorderedKey),
    );
    if (reordered.length > 0) return pick(reordered);
  }

  // Initiale + nom : « C. Martin ».
  const initial = query.given.length === 1 ? (query.given[0] as string) : "";
  if (query.kind === "full" && [...initial].length === 1) {
    return pick(
      candidates.filter((e) =>
        e.surfaceForms.some((f) => {
          const p = parseName(f);
          return (
            p.kind === "full" && p.core === query.core && (p.given[0] as string).startsWith(initial)
          );
        }),
      ),
    );
  }

  // Un mot, ou un nom seul : « Claire », « Martin », « La Tour ».
  if (query.kind === "single" || query.kind === "family") {
    return pick(
      candidates.filter((e) =>
        e.surfaceForms.some((f) => {
          const p = parseName(f);
          const asFamily = p.core === query.core;
          if (query.kind === "family") return asFamily;
          const asGiven = p.kind === "full" && p.given[0] === query.key;
          if (asFamily || asGiven) return true;
          // Même grammaire que la propagation ; une simple initiale connue ne suffit pas.
          return (
            p.kind === "full" &&
            p.key.length <= 80 &&
            p.given.length + p.family.length <= 6 &&
            /^[\p{L}][\p{L}' -]*$/u.test(p.key) &&
            (p.given[0]?.match(/\p{L}/gu)?.length ?? 0) >= 2 &&
            derivedPersonIdentifiers(p.given, familyNameVariants(p.family)).includes(query.key)
          );
        }),
      ),
    );
  }

  return { outcome: "new", needsReview: false };
}
