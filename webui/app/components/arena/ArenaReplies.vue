<template>
  <!-- Question et deux réponses côte à côte. Avant le vote, un duel n'a que les textes : ni nom, ni vitesse -->
  <div class="space-y-4">
    <section class="rounded-bc border-2 border-bc-border-strong bg-bc-surface p-4 shadow-bc-hard-sm">
      <h2 class="mb-2 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-bc-text-primary">
        {{ duel.source === 'question' ? 'Ta question' : duel.test.label }}
        <span v-if="duel.source !== 'question'" class="font-mono text-xs font-normal text-bc-text-secondary">{{ categoryLabels[duel.test.category] ?? duel.test.category }}</span>
      </h2>
      <div class="bc-markdown max-h-64 overflow-y-auto text-sm text-bc-text-secondary" @click="onCopy" v-html="renderMarkdown(duel.question)" />
    </section>

    <div class="grid items-start gap-4 lg:grid-cols-2">
      <article
        v-for="side in ['a', 'b']"
        :key="side"
        :aria-label="`Réponse ${side.toUpperCase()}`"
        class="min-w-0 rounded-bc border-2 bg-bc-surface p-4 shadow-bc-hard-sm"
        :class="duel.vote === side ? 'border-bc-green-dark' : 'border-bc-border-strong'"
      >
        <header class="mb-3 flex flex-wrap items-center gap-2 border-b border-bc-border pb-2">
          <h3 class="text-sm font-semibold text-bc-orange-light">{{ side.toUpperCase() }}</h3>
          <template v-if="duel.vote">
            <span class="min-w-0 break-all font-mono text-sm text-bc-text-primary">{{ arenaModelName(duel[side]) }}</span>
            <span class="rounded-md border border-bc-border bg-bc-surface-alt px-1.5 py-0.5 font-mono text-[10px] text-bc-text-secondary">{{ duel[side].provider }}</span>
            <span v-if="duel.vote === side" class="text-xs font-semibold text-bc-green">Ton choix</span>
          </template>
        </header>
        <div class="bc-markdown text-sm text-bc-text-secondary" @click="onCopy" v-html="renderMarkdown(duel[side].response)" />
        <p v-if="duel[side].cut" class="mt-3 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-1.5 text-xs text-bc-warning">Réponse coupée par la limite de tokens.</p>
        <details v-if="duel[side].thinking" class="mt-3 text-xs text-bc-text-secondary">
          <summary class="cursor-pointer rounded-md hover:text-bc-text-primary">Réflexion</summary>
          <div class="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-bc-border pl-3 leading-relaxed">{{ duel[side].thinking }}</div>
        </details>
        <p v-if="duel.vote" class="mt-3 flex flex-wrap gap-x-3 border-t border-bc-border pt-2 font-mono text-[11px] text-bc-text-secondary">
          <span>{{ duel[side].tokens }} tokens</span>
          <span>{{ duel[side].tokens_per_sec }} tok/s</span>
          <span>{{ formatDuration(duel[side].elapsed_sec) }}</span>
          <span v-if="duel[side].judge_score != null">note du juge {{ duel[side].judge_score }}/5</span>
        </p>
      </article>
    </div>
  </div>
</template>

<script setup>
defineProps({ duel: { type: Object, required: true } })
const { categoryLabels } = useTestCategories()
const { formatDuration } = useBenchmarkFormat()

// bouton « Copier » des blocs de code (écrit par renderMarkdown)
function onCopy(event) {
  const button = event.target.closest('[data-copy-code]')
  if (!button) return
  navigator.clipboard.writeText(button.closest('pre')?.querySelector('code')?.textContent ?? '').then(() => {
    button.textContent = 'Copié'
    setTimeout(() => { button.textContent = 'Copier' }, 1500)
  }).catch(() => {})
}
</script>
