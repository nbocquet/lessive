/**
 * Un préfiltre ne prouve que l'absence d'une correspondance. On retient une
 * disjonction de fragments littéraux nécessaires : une concaténation en exige
 * au moins un, une alternative doit en fournir pour chacune de ses branches.
 * Les assertions et classes sont ignorées ; une syntaxe inconnue désactive le
 * filtre entier. Ce n'est pas un second moteur d'expressions régulières.
 */
interface Fragment {
  /** Toute correspondance exige au moins une de ces sous-chaînes dans l'entrée. */
  alternatives: string[];
  /** Défini uniquement si le fragment consomme exactement ce littéral. */
  fixed?: string;
}

const UNKNOWN: Fragment = { alternatives: [] };
const MAX_ALTERNATIVES = 32;
const quality = (fragment: Fragment): number =>
  fragment.alternatives.length === 0 ? 0 : Math.min(...fragment.alternatives.map((s) => s.length));

function best(a: Fragment, b: Fragment): Fragment {
  const qa = quality(a);
  const qb = quality(b);
  return qb > qa || (qb === qa && b.alternatives.length < a.alternatives.length) ? b : a;
}

/** Compile seulement une condition nécessaire, avec les mêmes règles de casse. */
export function patternPrefilter(source: string, flags: string): RegExp | undefined {
  // Les paires de substitution peuvent être assemblées par la grammaire de
  // RegExp avec des échappements : on laisse ces motifs au moteur natif.
  if (source.length > 16_384 || /[\uD800-\uDFFF]/.test(source)) return undefined;
  let depth = 0;
  let pos = 0;
  let supported = true;

  const expression = (): Fragment => {
    const branches: Fragment[] = [sequence()];
    while (source[pos] === "|") {
      pos++;
      branches.push(sequence());
    }
    if (branches.length === 1) return branches[0]!;
    if (branches.some((b) => b.alternatives.length === 0)) return UNKNOWN;
    const alternatives = [...new Set(branches.flatMap((b) => b.alternatives))];
    return alternatives.length <= MAX_ALTERNATIVES ? { alternatives } : UNKNOWN;
  };

  const sequence = (): Fragment => {
    let candidate = UNKNOWN;
    let run = "";
    let fixed = "";
    let allFixed = true;
    while (pos < source.length && source[pos] !== ")" && source[pos] !== "|") {
      let fragment = atom();
      // Un minimum nul supprime toute nécessité ; un minimum positif conserve
      // la condition du premier exemplaire mais pas sa longueur consommée.
      const quantifier = /^(?:[?*+]|\{(\d+)(?:,\d*)?\})/.exec(source.slice(pos));
      if (quantifier) {
        pos += quantifier[0].length;
        if (source[pos] === "?") pos++;
        const optional =
          quantifier[0] === "?" ||
          quantifier[0] === "*" ||
          (quantifier[1] !== undefined && Number(quantifier[1]) === 0);
        fragment = optional ? UNKNOWN : { alternatives: fragment.alternatives };
      }
      if (fragment.fixed !== undefined) {
        run += fragment.fixed;
        fixed += fragment.fixed;
        if (run) candidate = best(candidate, { alternatives: [run] });
      } else {
        run = "";
        allFixed = false;
      }
      candidate = best(candidate, fragment);
    }
    return allFixed ? { ...candidate, fixed } : candidate;
  };

  const atom = (): Fragment => {
    const c = source[pos++]!;
    if (c === "(") {
      if (++depth > 32) {
        supported = false;
        pos = source.length;
        return UNKNOWN;
      }
      let assertion = false;
      if (source[pos] === "?") {
        pos++;
        if (source[pos] === ":") pos++;
        else if (source[pos] === "=" || source[pos] === "!") {
          assertion = true;
          pos++;
        } else if (source[pos] === "<" && /[=!]/.test(source[pos + 1] ?? "")) {
          assertion = true;
          pos += 2;
        } else if (source[pos] === "<") {
          const end = source.indexOf(">", pos + 1);
          if (end < 0) supported = false;
          pos = end < 0 ? source.length : end + 1;
        } else {
          supported = false;
        }
      }
      const result = expression();
      depth--;
      if (source[pos++] !== ")") supported = false;
      return assertion ? UNKNOWN : result;
    }
    if (c === "[") {
      while (pos < source.length && source[pos] !== "]") {
        if (source[pos++] === "\\") pos++;
      }
      if (source[pos++] !== "]") supported = false;
      return UNKNOWN;
    }
    if (c === "\\") {
      const escaped = source[pos++];
      if (escaped === undefined) {
        supported = false;
        return UNKNOWN;
      }
      if (/^[^A-Za-z0-9]$/.test(escaped)) {
        return { alternatives: [escaped], fixed: escaped };
      }
      // Ne pas confondre la fin d'un échappement avec un littéral obligatoire.
      if (escaped === "x") {
        const width = 2;
        if (!new RegExp(`^[0-9a-f]{${width}}$`, "i").test(source.slice(pos, pos + width))) {
          supported = false;
        }
        pos += width;
      } else if (escaped === "c") {
        if (!/^[a-z]$/i.test(source[pos] ?? "")) supported = false;
        pos++;
      } else if (
        (escaped === "p" || escaped === "P") &&
        source[pos] === "{" &&
        flags.includes("u")
      ) {
        const end = source.indexOf("}", pos + 1);
        if (end < 0) supported = false;
        pos = end < 0 ? source.length : end + 1;
      } else if (escaped === "u" || escaped === "k") {
        // Les échappements Unicode peuvent assembler une paire de substitution.
        // En mode historique, une référence nommée mal formée peut être littérale.
        supported = false;
      } else if (/[0-9]/.test(escaped)) {
        while (/[0-9]/.test(source[pos] ?? "")) pos++;
      }
      return UNKNOWN;
    }
    if (c === "." || c === "^" || c === "$") return UNKNOWN;
    if (c === "{" || c === "}" || c === "*" || c === "+" || c === "?") {
      supported = false;
      return UNKNOWN;
    }
    return { alternatives: [c], fixed: c };
  };

  const required = expression();
  if (!supported || pos !== source.length || required.alternatives.length === 0) return undefined;
  const escaped = required.alternatives.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // m et s n'affectent pas des fragments littéraux ; i et u doivent être conservés.
  return new RegExp(escaped.join("|"), flags.replace(/[^iu]/g, ""));
}
