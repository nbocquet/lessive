/**
 * Accès au navigateur pour la sortie (T5.4, réutilisé par T5.5) : presse-papiers et
 * téléchargement local. Aucune requête réseau : `Blob` + `URL.createObjectURL` (R1).
 */

/** Copie dans le presse-papiers ; renvoie `false` si l'API est absente ou refuse (contexte non sécurisé, permission). */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refus du navigateur : l'appelant propose le repli par sélection.
  }
  return false;
}

/** Déclenche le téléchargement d'un fichier généré localement. */
export function downloadTextFile(
  fileName: string,
  content: string,
  mime = "text/plain;charset=utf-8",
): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Partie de `root` couverte par la sélection courante, en positions UTF-16 de `expected` (le texte
 * que `root` affiche). `null` si la sélection ne le touche pas ; `"unreadable"` si elle le touche
 * mais ne peut pas être située à coup sûr.
 */
export function selectedRange(
  root: Node,
  expected: string,
): { start: number; end: number } | "unreadable" | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  const range = ranges.find((r) => r.intersectsNode(root));
  if (!range) return null;
  if (ranges.length !== 1 || root.textContent !== expected) return "unreadable";
  const whole = document.createRange();
  whole.selectNodeContents(root);
  const clipped = range.cloneRange();
  if (clipped.compareBoundaryPoints(Range.START_TO_START, whole) < 0) {
    clipped.setStart(whole.startContainer, whole.startOffset);
  }
  if (clipped.compareBoundaryPoints(Range.END_TO_END, whole) > 0) {
    clipped.setEnd(whole.endContainer, whole.endOffset);
  }
  const before = whole.cloneRange();
  before.setEnd(clipped.startContainer, clipped.startOffset);
  const start = before.toString().length;
  const length = clipped.toString().length;
  return length === 0 ? null : { start, end: start + length };
}
