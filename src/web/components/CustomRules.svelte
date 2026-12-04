<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { ENTITY_TYPES, createSession, transform, type PatternRule } from "../../core/index.ts";
  import { readGuidedPattern } from "../../core/registry/guided-pattern.ts";
  import { app } from "../state.svelte.ts";
  import type { AnalysisJob } from "../analysis-client.ts";
  import { selectCleaningDetections } from "../cleaning-categories.ts";
  import {
    makeCustomRule,
    importCustomRules,
    exportCustomRules,
    validateCustomRules,
    MAX_RULE_FILE_BYTES,
    MAX_CUSTOM_RULES,
  } from "../custom-rules.ts";
  import { typeNameWithTag } from "./review-labels.ts";

  let drafts = $state.raw<readonly PatternRule[]>([...app.customRules]);
  let name = $state("Référence client");
  let entityType = $state<(typeof ENTITY_TYPES)[number]>("USERNAME");
  let prefix = $state("CLT-");
  let digits = $state(6);
  let contexts = $state("");
  let editing = $state<string | null>(null);
  let example = $state("réf. client CLT-004271, puis CLT-004271.");
  let error = $state("");
  let notice = $state("");
  let busy = $state(false);
  let preview = $state<{
    output: string;
    rows: { value: string; count: number; marker: string }[];
    discarded: number;
  } | null>(null);
  let job: AnalysisJob | undefined;
  let revision = 0;

  function invalidate(): void {
    revision++;
    job?.cancel();
    job = undefined;
    busy = false;
    preview = null;
  }
  // Un aperçu devient caduc dès que le texte, la liste ou les réglages changent.
  $effect(() => {
    void example;
    void drafts;
    void app.activeRuleIds;
    void app.minScore;
    void app.language;
    void app.ner;
    void app.modelRevision;
    void app.session;
    void app.cleaningCategories;
    invalidate();
  });
  onDestroy(invalidate);

  function saveRule(event: SubmitEvent): void {
    event.preventDefault();
    error = "";
    notice = "";
    try {
      let id = editing;
      if (!id) {
        let n = 1;
        while (drafts.some((r) => r.id === `reference-${n}`)) n++;
        id = `reference-${n}`;
      }
      const rule = makeCustomRule(
        { name, entityType, prefix, digits, contexts: contexts.trim() ? contexts.split("\n") : [] },
        id,
      );
      const next = editing ? drafts.map((r) => (r.id === editing ? rule : r)) : [...drafts, rule];
      drafts = validateCustomRules({ rules: next });
      editing = null;
    } catch (e) {
      error = e instanceof Error ? e.message : "Règle invalide.";
    }
  }

  function edit(rule: PatternRule): void {
    const form = readGuidedPattern(rule.pattern)!;
    name = rule.description!;
    entityType = rule.entityType;
    prefix = form.prefix;
    digits = form.digits;
    contexts = form.contexts.join("\n");
    editing = rule.id;
  }

  async function importFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    error = "";
    notice = "";
    try {
      if (file.size > MAX_RULE_FILE_BYTES)
        throw new Error("Fichier trop volumineux (64 Kio maximum).");
      const next = importCustomRules(await file.text());
      drafts = next;
      editing = null;
      notice = "Fichier ouvert. Testez puis activez cette liste pour l’appliquer.";
    } catch (e) {
      error = e instanceof Error ? e.message : "Import impossible.";
    } finally {
      input.value = "";
    }
  }

  function download(): void {
    error = "";
    try {
      const url = URL.createObjectURL(
        new Blob([exportCustomRules(drafts)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "lessive-regles.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      error = e instanceof Error ? e.message : "Export impossible.";
    }
  }

  function activate(): void {
    error = "";
    try {
      app.setCustomRules({ rules: drafts });
      notice = "Liste activée pour cette page. La nouvelle analyse suit le parcours habituel.";
    } catch (e) {
      error = e instanceof Error ? e.message : "Activation impossible.";
    }
  }

  async function test(): Promise<void> {
    invalidate();
    error = "";
    const current = revision;
    const modelRevision = app.modelRevision;
    // La réponse peut arriver avant que l'effet d'invalidation ait eu le temps de s'exécuter.
    const isCurrent = () => current === revision && modelRevision === app.modelRevision;
    try {
      job = app.previewCustomRules(example, { rules: drafts });
      busy = true;
      const result = await job.result;
      if (!isCurrent()) return;
      const detections = selectCleaningDetections(
        result.detections,
        result.discarded,
        app.cleaningCategories,
        [],
      );
      const output = transform(
        example,
        detections,
        {
          mode: "pseudonymization",
          defaultOperator: "pseudonymize",
        },
        createSession(),
      );
      const rows = new SvelteMap<string, { value: string; count: number; marker: string }>();
      detections.forEach((d, i) => {
        const value = example.slice(d.start, d.end);
        const marker = output.applied[i]!.replacement;
        const key = `${d.entityType}/${value}`;
        const existing = rows.get(key);
        if (existing) existing.count++;
        else rows.set(key, { value, count: 1, marker });
      });
      preview = {
        output: output.text,
        rows: [...rows.values()],
        discarded: result.discarded.length,
      };
    } catch (e) {
      if (isCurrent()) error = e instanceof Error ? e.message : "Aperçu impossible.";
    } finally {
      if (isCurrent()) {
        busy = false;
        job = undefined;
      }
    }
  }
</script>

<details class="custom-rules">
  <summary
    >Règles personnalisées <span class="hint">{app.customRules.length} actives pour cette page</span
    ></summary
  >
  <p>
    Créez des références composées d’un préfixe et de chiffres. Rien n’est enregistré : téléchargez
    vos règles puis réimportez-les à la prochaine visite.
  </p>
  <form onsubmit={saveRule}>
    <label
      >Nom de la règle <input id="custom-name" bind:value={name} maxlength="80" required /></label
    >
    <label
      >Catégorie <select id="custom-category" bind:value={entityType}>
        {#each ENTITY_TYPES as type (type)}<option value={type}>{typeNameWithTag(type)}</option
          >{/each}
      </select></label
    >
    <label
      >Préfixe littéral <input
        id="custom-prefix"
        bind:value={prefix}
        maxlength="40"
        required
      /></label
    >
    <label
      >Nombre de chiffres <input
        id="custom-digits"
        type="number"
        min="1"
        max="18"
        step="1"
        bind:value={digits}
        required
      /></label
    >
    <label
      >Libellés de contexte facultatifs (un par ligne, cinq maximum)
      <textarea id="custom-contexts" bind:value={contexts} maxlength="204" rows="3"></textarea>
    </label>
    <p class="hint">
      Chaque libellé (40 caractères maximum) doit précéder directement la référence, séparé par un à
      trois espaces, tabulations, espaces insécables ou signes : = -. La casse et les accents
      doivent correspondre. Seule la référence est remplacée.
    </p>
    <button id="custom-save" type="submit" disabled={!editing && drafts.length >= MAX_CUSTOM_RULES}
      >{editing ? "Enregistrer la modification" : "Ajouter à la liste"}</button
    >
    {#if editing}<button type="button" onclick={() => (editing = null)}
        >Annuler la modification</button
      >{/if}
  </form>
  <p>
    Liste à tester : {drafts.length} / {MAX_CUSTOM_RULES} règles. L’import remplace cette liste après
    validation ; il ne change pas les règles actives.
  </p>
  <ul>
    {#each drafts as rule (rule.id)}
      <li>
        {rule.description} — {typeNameWithTag(rule.entityType)}
        <button type="button" onclick={() => edit(rule)}>Modifier {rule.description}</button>
        <button
          type="button"
          onclick={() => {
            drafts = drafts.filter((r) => r.id !== rule.id);
            if (editing === rule.id) editing = null;
          }}>Retirer {rule.description}</button
        >
      </li>
    {/each}
  </ul>
  <label
    >Ouvrir un fichier de règles JSON (64 Kio maximum)
    <input id="custom-import" type="file" accept=".json,application/json" onchange={importFile} />
  </label>
  <div class="actions">
    <button id="custom-export" type="button" onclick={download}>Télécharger le JSON</button>
    <button id="custom-activate" type="button" onclick={activate}
      >Activer cette liste pour la page</button
    >
  </div>
  <label
    >Texte d’exemple (reste en mémoire)
    <textarea id="custom-example" bind:value={example} maxlength="10000" rows="4"></textarea>
  </label>
  <button id="custom-test" type="button" disabled={busy || !example.trim()} onclick={test}
    >{busy ? "Test en cours…" : "Tester la liste"}</button
  >
  <p class="hint">
    L’aperçu applique les packs actifs, la langue, le seuil, le modèle et les catégories à nettoyer
    actuels, avec le même arbitrage que l’analyse finale. Il montre les détections retenues en
    pseudonymisation. Les repères utilisent une session d’exemple indépendante ; les corrections
    manuelles du texte traité ne s’appliquent pas à cet exemple.
  </p>
  {#if error}<p role="alert">{error} Les règles actives restent utilisables.</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if preview}
    <div id="custom-preview" aria-live="polite">
      <p>
        {preview.rows.reduce((sum, r) => sum + r.count, 0)} occurrences retenues ; {preview.discarded}
        détections écartées par le moteur.
      </p>
      <ul>
        {#each preview.rows as row (`${row.marker}/${row.value}`)}<li>
            <code>{row.value}</code> : {row.count} occurrence(s) → <code>{row.marker}</code>
          </li>{/each}
      </ul>
      <pre>{preview.output}</pre>
    </div>
  {/if}
</details>

<style>
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  form,
  label {
    display: grid;
    gap: 0.4rem;
  }
  form {
    gap: 0.75rem;
  }
  input,
  select,
  textarea {
    max-width: 100%;
    min-width: 0;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0.75rem 0;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  li {
    overflow-wrap: anywhere;
    margin: 0.4rem 0;
  }
</style>
