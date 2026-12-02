/** Même algorithme que src/lib.rs ; le texte reste dans sa représentation UTF-16 native. */
export type Span = [number, number];

// Ce motif est verrouillé au sous-ensemble déclaré. Le harness vérifie l'égalité avec le pack.
export const EXPECTED_PATTERN = String.raw`(?<![\w./:-])(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?=[01][0-9]|2[0-3])[0-9]{2}:[0-5][0-9]:[0-5][0-9]\.[0-9]{1,9}Z(?![\w:+-]|\.[0-9])`;

const digit = (c: number) => c >= 48 && c <= 57;
const word = (c: number) =>
  digit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const pair = (text: string, at: number, max: number) => {
  const a = text.charCodeAt(at);
  const b = text.charCodeAt(at + 1);
  return digit(a) && digit(b) && (a - 48) * 10 + b - 48 <= max;
};

function endAt(text: string, at: number): number | undefined {
  const previous = text.charCodeAt(at - 1);
  if (
    at + 22 > text.length ||
    word(previous) ||
    previous === 46 ||
    previous === 47 ||
    previous === 58 ||
    previous === 45
  ) {
    return undefined;
  }
  const c = (offset: number) => text.charCodeAt(at + offset);
  if (
    !((c(0) === 49 && c(1) === 57) || (c(0) === 50 && c(1) === 48)) ||
    !digit(c(2)) ||
    !digit(c(3)) ||
    c(4) !== 45 ||
    !pair(text, at + 5, 12) ||
    (c(5) === 48 && c(6) === 48) ||
    c(7) !== 45 ||
    !pair(text, at + 8, 31) ||
    (c(8) === 48 && c(9) === 48) ||
    (c(10) !== 84 && c(10) !== 116) ||
    !pair(text, at + 11, 23) ||
    c(13) !== 58 ||
    !pair(text, at + 14, 59) ||
    c(16) !== 58 ||
    !pair(text, at + 17, 59) ||
    c(19) !== 46
  ) {
    return undefined;
  }
  let end = at + 20;
  while (end < at + 29 && digit(text.charCodeAt(end))) end++;
  if (end === at + 20 || (text.charCodeAt(end) !== 90 && text.charCodeAt(end) !== 122)) {
    return undefined;
  }
  end++;
  const next = text.charCodeAt(end);
  if (
    word(next) ||
    next === 58 ||
    next === 43 ||
    next === 45 ||
    (next === 46 && digit(text.charCodeAt(end + 1)))
  ) {
    return undefined;
  }
  return end;
}

export function scannerIntervals(text: string): Span[] {
  const result: Span[] = [];
  let at = 0;
  while (at < text.length) {
    const c = text.charCodeAt(at);
    if (c === 49 || c === 50) {
      const end = endAt(text, at);
      if (end !== undefined) {
        result.push([at, end]);
        at = end;
        continue;
      }
    }
    // Les indices JavaScript sont déjà des unités UTF-16, y compris les paires de substitution.
    at++;
  }
  return result;
}

export function regexIntervals(text: string, regex: RegExp): Span[] {
  regex.lastIndex = 0;
  const result: Span[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) result.push([match.index, match.index + match[0].length]);
  return result;
}

export function checksum(spans: Span[]): number {
  let sum = 0;
  for (const [start, end] of spans) sum = (sum + start * 31 + end) >>> 0;
  return sum;
}
