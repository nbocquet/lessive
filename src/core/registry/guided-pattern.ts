/**
 * Sous-ensemble guidé partagé par le navigateur et le contrôle ReDoS des packs.
 * Aucun motif reçu n'est compilé ici. Les littéraux sont codés en unités UTF-16,
 * sans métacaractère libre : ni répétition imbriquée, ni référence arrière.
 * Les seules répétitions sont bornées (18 chiffres, 3 séparateurs) et les
 * alternatives de contexte sont bornées à cinq littéraux de 40 unités.
 */
export const MAX_LITERAL_LENGTH = 40;
export const MAX_CONTEXTS = 5;
export const MAX_DIGITS = 18;
const LEFT = String.raw`(?<![\p{L}\p{N}_])`;
const RIGHT = String.raw`(?![\p{L}\p{N}_])`;
const SEPARATOR = String.raw`[ \t\u00a0:=-]{1,3}`;

export interface GuidedPattern {
  prefix: string;
  digits: number;
  contexts: string[];
}

export function validLiteral(value: string): boolean {
  return (
    value.trim().length > 0 && value.length <= MAX_LITERAL_LENGTH && !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

function encode(value: string): string {
  return value
    .split("")
    .map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");
}

export function guidedPatternSource(input: GuidedPattern): string {
  const context = input.contexts.length
    ? `(?<=${LEFT}(?:${input.contexts.map(encode).join("|")})${SEPARATOR})`
    : "";
  return `${context}${LEFT}${encode(input.prefix)}[0-9]{${input.digits}}${RIGHT}`;
}

/** Reconnaît la forme canonique sûre, avant toute compilation. */
export function readGuidedPattern(pattern: string): GuidedPattern | null {
  if (pattern.length > 2000) return null;
  let rest = pattern;
  const contexts: string[] = [];
  function decode(value: string): string | null {
    if (!/^(?:\\u[0-9a-f]{4})+$/.test(value) || value.length > MAX_LITERAL_LENGTH * 6) return null;
    const literal = value.replace(/\\u([0-9a-f]{4})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    return validLiteral(literal) ? literal : null;
  }
  const start = `(?<=${LEFT}(?:`;
  const end = `)${SEPARATOR})`;
  if (rest.startsWith(start)) {
    const index = rest.indexOf(end, start.length);
    if (index < 0) return null;
    const parts = rest.slice(start.length, index).split("|");
    if (parts.length > MAX_CONTEXTS) return null;
    for (const part of parts) {
      const literal = decode(part);
      if (literal === null) return null;
      contexts.push(literal);
    }
    rest = rest.slice(index + end.length);
  }
  if (!rest.startsWith(LEFT) || !rest.endsWith(RIGHT)) return null;
  rest = rest.slice(LEFT.length, -RIGHT.length);
  const match = /^(.*)\[0-9\]\{([1-9][0-9]?)\}$/.exec(rest);
  if (!match) return null;
  const prefix = decode(match[1]!);
  const digits = Number(match[2]);
  if (prefix === null || digits > MAX_DIGITS) return null;
  const result = { prefix, digits, contexts };
  return guidedPatternSource(result) === pattern ? result : null;
}
