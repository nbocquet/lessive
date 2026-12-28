<!--
  Aperçu de la réidentification (T5.6) : texte avec les noms remis en évidence, puis repères inconnus
  et ambigus. Le titre et le compteur sont dans ResponsePane, alignés sur la réponse collée (#38).
  Le texte est affiché en nœuds de texte, jamais en HTML.
-->
<script lang="ts">
  import { countLabel, type ReidPreview } from "./ReidPreview.ts";

  let { preview }: { preview: ReidPreview } = $props();
</script>

<!-- Région défilante : le focus clavier permet de la faire défiler. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="preview" tabindex="0" role="region" aria-labelledby="h-restored">
  {#each preview.segments as seg, i (i)}
    {#if seg.pseudonym !== undefined}
      <mark title={`Remplace ${seg.pseudonym}`}>{seg.text}</mark>
    {:else}
      {seg.text}
    {/if}
  {/each}
</div>

{#if preview.unknownCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.unknownCount,
          "repère inconnu laissé tel quel",
          "repères inconnus laissés tels quels",
        )}.</strong
      >
      Ces repères sont dans la réponse mais pas dans la session : l'assistant en a peut-être inventé ou
      modifié un.
    </p>
    <ul>
      {#each preview.unknown as g (g.pseudonym)}
        <li>
          <code class="token">{g.pseudonym}</code> ({countLabel(g.occurrences, "fois", "fois")})
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if preview.ambiguousCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.ambiguousCount,
          "repère ambigu laissé tel quel",
          "repères ambigus laissés tels quels",
        )}.</strong
      >
      Après un rattachement ou une séparation, ces repères ne désignent plus une seule personne ou chose
      : vérifiez-les à la main.
    </p>
    <ul>
      {#each preview.ambiguous as g (g.pseudonym)}
        <li>
          <code class="token">{g.pseudonym}</code> ({countLabel(g.occurrences, "fois", "fois")})
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if preview.originalCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.originalCount,
          "repère du texte d'origine laissé tel quel",
          "repères du texte d'origine laissés tels quels",
        )}.</strong
      >
      Ces repères figuraient déjà dans le texte avant son passage dans Lessive : ils ne sont jamais remplacés
      par une valeur.
    </p>
    <ul>
      {#each preview.original as g (g.pseudonym)}
        <li>
          <code class="token">{g.pseudonym}</code> ({countLabel(g.occurrences, "fois", "fois")})
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if preview.pastedCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.pastedCount,
          "repère remplacé, déjà présent dans un texte collé",
          "repères remplacés, déjà présents dans un texte collé",
        )}.</strong
      >
      Ces repères de Lessive figuraient aussi dans un texte collé ensuite (une réponse ou un texte déjà
      traité) : ils ont été remplacés par la même donnée. À vérifier.
    </p>
    <ul>
      {#each preview.pasted as g (g.pseudonym)}
        <li>
          <code class="token">{g.pseudonym}</code> ({countLabel(g.occurrences, "fois", "fois")})
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if preview.suspectCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.suspectCount,
          "repère possible non reconnu",
          "repères possibles non reconnus",
        )}.</strong
      >
      L'assistant a peut-être déformé ces repères : ils sont laissés tels quels, remplacez-les à la main
      si besoin.
    </p>
    <ul>
      {#each preview.suspect as g (g.pseudonym)}
        <li>
          ressemble à <code class="token">{g.pseudonym}</code> ({countLabel(
            g.occurrences,
            "fois",
            "fois",
          )})
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if preview.civilityCount > 0}
  <div class="notice" role="note">
    <p>
      <strong
        >{countLabel(
          preview.civilityCount,
          "repère laissé tel quel à cause de la civilité",
          "repères laissés tels quels à cause de la civilité",
        )}.</strong
      >
      La civilité écrite devant ces repères (« M. », « Mme »…) ne correspond pas à celle de la personne
      dans le texte d'origine, ou son nom de famille n'est pas certain : vérifiez de qui parle l'assistant
      et complétez à la main.
    </p>
    <ul>
      {#each preview.civility as g (g.pseudonym)}
        <li>
          <code class="token">{g.pseudonym}</code> ({countLabel(g.occurrences, "fois", "fois")})
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .preview {
    height: var(--response-height, 16rem);
    overflow: auto;
    padding: 0.85rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  mark {
    padding: 0 0.15rem;
    border-radius: 3px;
    background: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }

  ul {
    margin: 0.25rem 0 0;
  }

  .notice {
    margin-top: 0.75rem;
  }
</style>
