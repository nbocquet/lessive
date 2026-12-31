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
 * Civilités : une forme précédée d'un titre (« Mme Martin », ou « Martin »
 * relu avec le titre qui le précède dans le texte, voir `transform`) a une
 * civilité. Les entités dont une forme porte la civilité opposée (« M. ») sont
 * écartées de toutes les règles ci-dessus, y compris la forme identique ;
 * si l'une d'elles aurait convenu, la nouvelle entité est marquée needsReview.
 * Sans civilité, une forme identique à celles de plusieurs entités (« Martin »
 * après « Mme Martin » et « M. Martin ») crée une entité needsReview.
 * Si le document porte un nom avec les deux civilités (`ResolutionContext`),
 * une forme titrée ne rejoint qu'une entité de même civilité, une forme sans
 * titre ne rejoint qu'une entité sans civilité, et toute nouvelle entité de ce
 * nom est needsReview : le résultat ne dépend pas de l'ordre. Hors de ce contexte,
 * une candidate sans civilité ne suffit pas si le filtre a écarté une autre candidate.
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
 *  - La civilité ne se lit que dans les titres : le genre d'un prénom n'est
 *    pas connu. « Claire Martin », puis « M. Martin » : rattachées (à vérifier).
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

/** Civilité portée par un titre : `f` (Mme, Madame, Mrs…) ou `m` (M., Monsieur, Mr). */
export type Civility = "f" | "m";

const CIVILITY_OF_TITLE: ReadonlyMap<string, Civility> = new Map([
  ["m", "m"],
  ["mr", "m"],
  ["monsieur", "m"],
  ["mme", "f"],
  ["mlle", "f"],
  ["mrs", "f"],
  ["ms", "f"],
  ["madame", "f"],
  ["mademoiselle", "f"],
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

/** Civilité des titres en tête de `form` (« Mme Martin » → `f`) ; undefined sans titre ou si contradictoire. */
export function civilityOf(form: string): Civility | undefined {
  const ws = words(form);
  let found: Civility | undefined;
  for (let i = 0; i < ws.length - 1 && TITLES.has(ws[i] as string); i++) {
    const c = CIVILITY_OF_TITLE.get(ws[i] as string);
    if (c && found && c !== found) return undefined;
    found ??= c;
  }
  return found;
}

/** Civilités relevées dans les formes d'une entité. */
export function entityCivilities(entity: Entity): Set<Civility> {
  const out = new Set<Civility>();
  for (const f of entity.surfaceForms) {
    const c = civilityOf(f);
    if (c) out.add(c);
  }
  return out;
}

/**
 * Titre de civilité écrit juste avant `index` dans `text` (« Mme », « M. »,
 * « Madame », « mr »…), ou undefined. Toutes les casses, comme la
 * normalisation des titres. Entre le titre et `index` : espaces avec au plus
 * un saut de ligne, et habillage Markdown ou typographique (`**`, `_`, `` ` ``,
 * `[`, guillemets) ; rien du tout après un titre abrégé par un point
 * (« M.Martin »). Sert à relire la civilité qu'un pack laisse hors de
 * l'intervalle détecté, et celle qu'un assistant écrit devant un repère.
 */
export function titleBefore(text: string, index: number): string | undefined {
  const before = text.slice(Math.max(0, index - 40), index);
  const decoration = DECORATION_RE.exec(before)?.[0] ?? "";
  if ((decoration.match(/\n/gu)?.length ?? 0) > 1) return undefined;
  const m = TITLE_AT_END_RE.exec(before.slice(0, before.length - decoration.length));
  const title = m?.[1];
  if (title === undefined) return undefined;
  // Collé au nom : seulement après un point (« M.Martin », pas « MmeMartin »).
  if (decoration === "" && !title.endsWith(".")) return undefined;
  // « M » sans point n'est pas lu comme un titre (« le film M », « 5 m »).
  if (title.toLowerCase() === "m") return undefined;
  return title;
}

/** Espaces (un saut de ligne au plus, vérifié à part) et habillage entre un titre et un nom. */
const DECORATION_RE = /[\s*_`~[(«»“”„"'‘’‹›]*$/u;

/** Titres de `TITLES`, sauf « Me » (aussi un mot anglais), en fin de chaîne, toutes casses. */
const TITLE_AT_END_RE =
  /(?:^|[^\p{L}\p{N}.])(m\.?|mr\.?|mrs\.?|ms\.?|mme\.?|mlle\.?|monsieur|madame|mademoiselle|dr\.?|pr\.?|docteur|professeur|ma[iî]tre)$/iu;

/** Forme sans ses titres de tête, dans son écriture d'origine : « Mme Claire Martin » → « Claire Martin ». */
export function withoutTitles(form: string): string {
  const raw = form.trim().split(/\s+/u);
  let i = 0;
  while (i < raw.length - 1 && TITLES.has(words(raw[i] as string).join(""))) i++;
  return raw.slice(i).join(" ");
}

/**
 * Nom de famille d'une forme, dans son écriture d'origine, sans titre ni
 * prénom, seulement s'il est certain : un mot (« Martin »), ou deux mots sans
 * particule (« Claire Martin » → « Martin »). Sinon undefined : dans « Claire
 * García López » ou « Claire de La Tour », la limite entre prénoms et nom ne se
 * devine pas.
 */
export function familyNameOf(form: string): string | undefined {
  const rest = withoutTitles(form).split(" ");
  if (rest.length === 1) return rest[0];
  if (rest.length === 2 && !rest.some((w) => isPersonNameParticle(words(w)[0] ?? ""))) {
    return rest[1];
  }
  return undefined;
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

/** Mot tout en capitales, comme le nom de famille dans « MARTIN Claire ». */
const isCapitals = (word: string): boolean =>
  /\p{Lu}{2}/u.test(word) && word === word.toUpperCase();

/**
 * Prénoms et nom d'une forme de personne, sans titre, en mots normalisés : pour comparer deux
 * personnes sans les regrouper. Des capitales désignent le nom quand le reste n'en est pas.
 */
export function nameParts(form: string): { given: string[]; family: string } {
  const raw = withoutTitles(form).split(/\s+/u);
  const capitals = raw.filter(isCapitals);
  if (capitals.length > 0 && capitals.length < raw.length) {
    return {
      given: words(raw.filter((w) => !isCapitals(w)).join(" ")),
      family: parseName(capitals.join(" ")).core,
    };
  }
  const { given, core } = parseName(form);
  return { given, family: core };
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
  context: ResolutionContext = {},
): ResolutionMatch {
  const candidates = entities.filter((e) => e.entityType === entityType);
  if (entityType !== "PERSON") {
    const key = normalizeForm(form, entityType);
    const exact = candidates.find((e) =>
      e.surfaceForms.some((f) => normalizeForm(f, entityType) === key),
    );
    return exact ? { outcome: "exact", entity: exact } : { outcome: "new", needsReview: false };
  }
  // Civilités incompatibles (« Mme » contre « M. ») : jamais le même repère sans vérification.
  // Nom porté avec les deux civilités dans le document : une forme titrée ne rejoint qu'une
  // entité de même civilité, quel que soit l'ordre des mentions.
  const contested = context.contestedCores?.has(personCore(form)) ?? false;
  const civility = civilityOf(form);
  const opposite: Civility | undefined =
    civility === undefined ? undefined : civility === "f" ? "m" : "f";
  const conflicting = (e: Entity) => {
    const known = entityCivilities(e);
    if (contested && civility === undefined) return known.size > 0;
    if (opposite === undefined) return false;
    return known.has(opposite) || (contested && known.size === 0);
  };
  const match = matchPerson(
    form,
    candidates.filter((e) => !conflicting(e)),
  );
  const other = matchPerson(form, candidates.filter(conflicting));
  const rejectedCandidate = other.outcome !== "new" || other.needsReview;
  // Écarter une civilité opposée ne prouve pas celle de la candidate restante.
  // Sans autre candidate, le cas « Claire Marchiset », puis « Mme Marchiset » reste admis.
  if (
    match.outcome !== "new" &&
    civility !== undefined &&
    entityCivilities(match.entity).size === 0 &&
    rejectedCandidate
  ) {
    return { outcome: "new", needsReview: true };
  }
  if (match.outcome === "new" && !match.needsReview) {
    if (contested) return { outcome: "new", needsReview: true };
    if (rejectedCandidate) return { outcome: "new", needsReview: true };
  }
  return match;
}

/** Ce que le document entier dit des personnes, lu par `transform` avant la résolution. */
export interface ResolutionContext {
  /**
   * Cœurs de nom de famille (voir `personCore`) portés dans le document avec
   * les deux civilités (« M. Marchiset » et « Mme Marchiset »).
   */
  contestedCores?: ReadonlySet<string>;
}

/** Cœur du nom de famille d'une forme de personne (« Mme Claire de La Tour » → « tour »). */
export function personCore(form: string): string {
  return parseName(form).core;
}

function matchPerson(form: string, candidates: readonly Entity[]): ResolutionMatch {
  const key = normalizeForm(form, "PERSON");
  const pick = (matching: Entity[]): ResolutionMatch =>
    matching.length === 1
      ? { outcome: "attached", entity: matching[0] as Entity }
      : { outcome: "new", needsReview: matching.length > 1 };

  const exact = candidates.filter((e) =>
    e.surfaceForms.some((f) => normalizeForm(f, "PERSON") === key),
  );
  if (exact.length === 1) return { outcome: "exact", entity: exact[0] as Entity };
  if (exact.length > 1) {
    // Même forme dans plusieurs entités (« Martin » de Mme et de M. Martin) : celle qui a la
    // forme avec la même civilité (ou sans), sinon une entité à vérifier.
    const civility = civilityOf(form);
    const same = exact.filter((e) =>
      e.surfaceForms.some((f) => normalizeForm(f, "PERSON") === key && civilityOf(f) === civility),
    );
    return same.length === 1
      ? { outcome: "exact", entity: same[0] as Entity }
      : { outcome: "new", needsReview: true };
  }

  const query = parseName(form);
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
