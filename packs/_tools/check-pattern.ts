/** Contrôle ReDoS isolé pour libérer toute la mémoire du vérificateur entre deux motifs. */
import { isSafePattern } from "redos-detector";
import { readGuidedPattern } from "../../src/core/registry/guided-pattern.ts";

const { pattern, ...options } = JSON.parse(process.argv[2] ?? "{}") as {
  pattern: string;
  timeout: number;
  caseInsensitive: boolean;
  unicode: boolean;
  dotAll: boolean;
  multiLine: boolean;
};
// Le même garde-fou structurel est disponible sans dépendance dans le navigateur.
// Les autres motifs de packs gardent l'analyse statique générale isolée.
const source = pattern.startsWith("^(?:") && pattern.endsWith(")") ? pattern.slice(4, -1) : pattern;
const guided =
  options.unicode &&
  !options.caseInsensitive &&
  !options.dotAll &&
  !options.multiLine &&
  readGuidedPattern(source) !== null;
process.stdout.write(String(guided || isSafePattern(pattern, options).safe));
