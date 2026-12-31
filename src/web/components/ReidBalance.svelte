<!--
  Bilan des repères au retour (#96), au-dessus de la réponse réidentifiée. Une seule ligne quand rien
  n'est à vérifier. Les personnes sont visibles d'abord, les autres types repliés. Les valeurs
  d'origine sont affichées en nœuds de texte, jamais copiées avec la réponse.
-->
<script lang="ts">
  import type { SentToken } from "../sent-tokens.ts";
  import type { BalanceView } from "./ReidPreview.ts";

  let { balance }: { balance: BalanceView | null } = $props();
</script>

{#snippet entry(t: SentToken)}
  <code class="token">{t.pseudonym}</code>
  {#if t.value !== undefined}({t.value}){:else}(sans valeur unique au moment de l'envoi : voir les
    correspondances){/if}
{/snippet}

{#snippet list(tokens: SentToken[])}
  <ul>
    {#each tokens as t (t.pseudonym)}
      <li>{@render entry(t)}</li>
    {/each}
  </ul>
{/snippet}

<div class="balance" class:empty={!balance}>
  <!-- Région toujours présente : son contenu est annoncé quand il change. -->
  <p class="hint summary" role="status">{balance?.summary ?? ""}</p>
  {#if balance && balance.persons.length + balance.others.length > 0}
    <p class="hint" id="balance-check">
      Ces repères n'apparaissent pas dans la réponse. L'assistant a pu les omettre, ou écrire « elle
      » ou « la cliente » à la place.
    </p>
    {#if balance.persons.length > 0}
      <!-- Liste défilante : le focus clavier permet de la parcourir. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="list persons" tabindex="0" role="group" aria-labelledby="balance-check">
        {@render list(balance.persons)}
      </div>
    {/if}
    {#if balance.others.length > 0}
      <details class="others">
        <summary>Autres repères à vérifier ({balance.others.length})</summary>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="list" tabindex="0" role="group" aria-label="Autres repères à vérifier">
          {@render list(balance.others)}
        </div>
      </details>
    {/if}
  {/if}
  {#if balance && balance.maybeSame.length > 0}
    <ul class="hint same" aria-label="Peut-être la même personne">
      {#each balance.maybeSame as m (m.token.pseudonym)}
        <li>
          {@render entry(m.token)} n'apparaît pas : peut-être la même personne que
          {#each m.candidates as c, i (c.pseudonym)}{i > 0 ? " ou " : ""}{@render entry(c)}{/each}.
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .balance {
    display: grid;
    gap: 0.4rem;
    min-width: 0;
  }

  /* Sans bilan : hors du flux (pas d'écart dans la colonne), mais toujours dans l'arbre. */
  .balance.empty {
    position: absolute;
  }

  p {
    margin: 0;
    font-size: var(--text-small);
  }

  .list {
    max-height: 9.5rem;
    overflow: auto;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
  }

  summary {
    cursor: pointer;
    font-size: var(--text-small);
  }

  details .list {
    margin-top: 0.4rem;
  }

  ul {
    margin: 0;
    padding: 0.4rem 0.7rem 0.4rem 1.7rem;
    font-size: var(--text-small);
  }

  .same {
    padding: 0 0 0 1.2rem;
    overflow-wrap: anywhere;
  }
</style>
