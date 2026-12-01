import type { AnalysisContext } from "../types/index.ts";
import { foldText, tokenizeWords, type FoldedText, type WordToken } from "./normalize.ts";

interface PreparedDictionaryInput {
  readonly folded: FoldedText;
  readonly tokens: readonly WordToken[];
}

/**
 * Vues de recherche paresseuses, propres à une analyse et à son texte exact.
 * Les dictionnaires compatibles partagent texte, positions UTF-16 et mots.
 * Aucun cache global : une analyse concurrente possède ses propres vues.
 */
export class DictionaryInput {
  readonly text: string;
  private readonly modes = new Map<boolean, PreparedDictionaryInput>();

  constructor(text: string) {
    this.text = text;
  }

  forCase(lowerCase: boolean): PreparedDictionaryInput {
    let prepared = this.modes.get(lowerCase);
    if (!prepared) {
      const folded = foldText(this.text, { lowerCase });
      prepared = { folded, tokens: tokenizeWords(folded.text) };
      this.modes.set(lowerCase, prepared);
    }
    return prepared;
  }
}

/** Clé interne : le contrat public AnalysisContext reste inchangé. */
export const DICTIONARY_INPUTS = Symbol("dictionary-inputs");

export interface DictionaryAnalysisContext extends AnalysisContext {
  [DICTIONARY_INPUTS]?: DictionaryInputs;
}

/** Une vue par texte exact (vue ordinaire et variante EMAIL décodée). */
export class DictionaryInputs {
  private readonly inputs = new Map<string, DictionaryInput>();

  forText(text: string): DictionaryInput {
    let input = this.inputs.get(text);
    if (!input) {
      input = new DictionaryInput(text);
      this.inputs.set(text, input);
    }
    return input;
  }
}
