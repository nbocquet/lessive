<!--
  Bilan des repères au retour (#96), au-dessus de la réponse réidentifiée. Une seule ligne quand rien
  ne manque. Les valeurs d'origine sont affichées en nœuds de texte, jamais copiées avec la réponse.
-->
<script lang="ts">
  import type { BalanceView } from "./ReidPreview.ts";

  let { balance }: { balance: BalanceView | null } = $props();
</script>

<div class="balance" class:empty={!balance}>
  <!-- Région toujours présente : son contenu est annoncé quand il change. -->
  <p class="hint summary" role="status">{balance?.summary ?? ""}</p>
  {#if balance && balance.missing.length > 0}
    <p class="hint" id="balance-missing">
      Ces repères envoyés n'apparaissent pas dans la réponse. L'assistant a pu les laisser de côté
      volontairement : à vérifier.
    </p>
    <!-- Liste défilante : le focus clavier permet de la parcourir. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="list" tabindex="0" role="group" aria-labelledby="balance-missing">
      <ul>
        {#each balance.missing as m (m.pseudonym)}
          <li>
            <code class="token">{m.pseudonym}</code>
            {#if m.value !== undefined}({m.value}){:else}(sans valeur unique au moment de l'envoi :
              voir les correspondances){/if}
          </li>
        {/each}
      </ul>
    </div>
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

  ul {
    margin: 0;
    padding: 0.4rem 0.7rem 0.4rem 1.7rem;
    font-size: var(--text-small);
  }
</style>
