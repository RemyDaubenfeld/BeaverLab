<template>
  <div>

    <!-- Comparatif -->
    <section>
      <div class="flex items-center gap-2 mb-3 flex-wrap">
        <h2 class="font-display text-sm font-semibold uppercase tracking-wide text-bc-text-secondary">Comparatif des modèles</h2>
        <button
          v-if="missingTotal"
          @click="completing = 'all'"
          :disabled="running"
          :title="running ? 'Un benchmark est déjà en cours' : 'Lancer, pour chaque modèle, les tests qu\'il peut passer mais qui manquent au comparatif'"
          class="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-bc border-2 border-bc-border-strong bg-bc-green text-xs font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
        >
          <PlusCircleIcon class="w-4 h-4" />
          Compléter {{ missingTotal }} test{{ missingTotal > 1 ? 's' : '' }} manquant{{ missingTotal > 1 ? 's' : '' }}
          ({{ missingModelCount }} modèle{{ missingModelCount > 1 ? 's' : '' }})
        </button>
        <div class="flex rounded-bc border-2 border-bc-border-strong overflow-hidden" :class="missingTotal ? '' : 'ml-auto'">
          <button
            @click="comparisonMode = 'global'"
            class="font-display px-3 py-1 text-xs cursor-pointer"
            :class="comparisonMode === 'global' ? 'bg-bc-orange text-bc-ink' : 'text-bc-text-secondary hover:bg-bc-surface-alt'"
          >
            Global
          </button>
          <button
            @click="comparisonMode = 'capability'"
            class="font-display px-3 py-1 text-xs cursor-pointer"
            :class="comparisonMode === 'capability' ? 'bg-bc-orange text-bc-ink' : 'text-bc-text-secondary hover:bg-bc-surface-alt'"
          >
            Par capacité
          </button>
        </div>
      </div>

      <!-- Confirmation avant de compléter : le plan peut représenter plusieurs heures -->
      <div v-if="(completing || repeating) && Object.keys(completionPlan).length" class="mb-3 rounded-bc border-2 border-bc-border-strong bg-bc-surface px-3 py-2.5 text-xs shadow-bc-hard">
        <p class="font-display mb-2 text-sm font-semibold text-bc-text-primary">
          <template v-if="repeating">Répéter : {{ completionCount }} passage{{ completionCount > 1 ? 's' : '' }} de plus ({{ REPEATS }} seeds par test)</template>
          <template v-else>Compléter {{ completionCount }} test{{ completionCount > 1 ? 's' : '' }}</template>
          <span class="font-normal text-bc-text-secondary">— durée estimée ≈ {{ formatDuration(completionEstimate.total) }}<template v-if="completionEstimate.unknown">, plus {{ completionEstimate.unknown }} test{{ completionEstimate.unknown > 1 ? 's' : '' }} sans référence</template></span>
        </p>
        <table class="mb-2 w-full font-mono">
          <tbody>
            <tr v-for="(ids, model) in completionPlan" :key="model" class="border-t border-bc-border">
              <td class="py-1 pr-3 text-bc-text-secondary">{{ model }}</td>
              <td class="py-1 pr-3 text-bc-text-secondary whitespace-nowrap">{{ ids.length }} {{ repeating ? 'passage' : 'test' }}{{ ids.length > 1 ? 's' : '' }}</td>
              <td class="py-1 pr-3 text-bc-text-secondary whitespace-nowrap">
                {{ completionEstimate.perModel[model] ? '≈ ' + formatDuration(completionEstimate.perModel[model]) : 'durée inconnue' }}
              </td>
              <td class="py-1 text-bc-text-secondary truncate max-w-md" :title="ids.join(', ')">{{ ids.join(', ') }}</td>
            </tr>
          </tbody>
        </table>
        <p class="mb-1 text-bc-text-secondary">
          Réglages par défaut (Paramétrage) : <span class="font-mono text-bc-text-secondary">{{ formatRunOptions(manifest?.default_options) }}</span>
          · juge : <span class="font-mono text-bc-text-secondary">{{ completionJudge ?? 'aucun (règles uniquement)' }}</span>
        </p>
        <p v-if="repeating" class="mb-1 text-bc-text-secondary">
          Chaque passage reprend le test avec une autre seed : la note du test devient la moyenne de ses passages, et la note
          du modèle s'affiche avec son écart-type une fois {{ REPEATS }} passages complets du socle.
          <template v-if="repeatOptionsMismatch"><br /><span class="text-bc-warning">Réglages par défaut différents de ceux des tests déjà passés : ces tests repartiront de zéro (les passages ne se moyennent qu'à réglages égaux).</span></template>
        </p>
        <p class="mb-2 text-bc-text-secondary">
          Estimation : durée moyenne des tests déjà passés par le modèle (même catégorie si possible), hors temps du juge.
          Les tests de réflexion imposent leurs propres limites (8192 tokens, contexte 9216, {{ thinkingLimitText }} par passage).
        </p>
        <BenchmarkPowerWarning class="mb-2" />
        <div class="flex justify-end gap-2">
          <button @click="completing = null; repeating = null" class="px-2.5 py-1 rounded-bc border-2 border-bc-border text-bc-text-secondary hover:bg-bc-surface-alt cursor-pointer">Annuler</button>
          <button
            @click="startCompletion"
            :disabled="running"
            class="px-2.5 py-1 rounded-bc border-2 border-bc-border-strong bg-bc-orange font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
          >
            {{ running ? 'Benchmark en cours…' : 'Lancer' }}
          </button>
        </div>
      </div>

      <!-- Records : meilleure note, plus rapide, meilleur compromis — parmi les modèles installés assez testés
           (voir highlights) ; même langage de carte que les suggestions -->
      <div v-if="highlights.length" class="mb-2 grid grid-cols-1 md:grid-cols-3 gap-2">
        <div
          v-for="h in highlights"
          :key="h.id"
          class="min-w-0 rounded-bc border-2 border-l-4 border-bc-border-strong bg-bc-surface px-3 py-2 shadow-bc-hard-sm"
          :class="h.accent"
          :title="h.title"
        >
          <div class="font-display flex items-center gap-1.5 text-sm font-semibold text-bc-orange-light mb-1">
            <component :is="h.icon" class="w-4 h-4 shrink-0 text-bc-orange" />
            {{ h.label }}
          </div>
          <span class="flex min-w-0 items-center gap-2 text-xs">
            <span class="truncate font-mono text-bc-text-primary" :title="h.model.model">{{ displayName(h.model.model) }}</span>
            <span class="shrink-0 rounded-bc border border-bc-border px-1.5 text-[11px] text-bc-text-secondary" :title="providerTitle(h.model)">{{ providerOf(h.model.model) }}</span>
          </span>
          <span class="mt-0.5 flex items-center gap-1.5 whitespace-nowrap font-mono text-xs text-bc-text-secondary">
            <ScoreSegments :score="socleOf(h.model).score" :color="scoreBarBg(socleOf(h.model).score)" size="sm" />
            <span :class="scoreColorClass(socleOf(h.model).score)" class="font-medium" :title="socleTitle(h.model)">{{ socleOf(h.model).score.toFixed(2) }}</span>
            · {{ h.model.avg_tokens_per_sec }} tok/s · {{ h.model.total_tests }} tests
          </span>
        </div>
      </div>

      <!-- Ce que mesure la note : catégories comptées, catégories classées à part (voir scoreCategories) -->
      <p v-if="scoreCategories.counted.length" class="mb-4 text-xs leading-relaxed text-bc-text-secondary">
        <span class="font-medium text-bc-text-primary">Note</span> = moyenne par catégorie sur les {{ socleRef.size }} tests communs :
        {{ scoreCategories.counted.map((c) => categoryLabels[c] ?? c).join(' · ') }}.
        <template v-if="scoreCategories.apart.length">
          <br />
          <span class="font-medium text-bc-text-primary">Hors note</span>, classées à part (seuls certains modèles en ont la capacité) :
          {{ scoreCategories.apart.map((c) => categoryLabels[c] ?? c).join(' · ') }} — voir la vue « Par capacité ».
        </template>
      </p>

      <!-- Suggestions par usage (voir useModelSuggestions.js) : modèles installés seulement -->
      <div v-if="comparison.length > 0 && modelList" class="mb-5">
        <h3 class="font-display text-xs font-medium uppercase tracking-wide text-bc-text-secondary mb-2">Suggestions par usage</h3>
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
          <!-- même langage que les cartes du comparatif, en plus petit : liseré + icône d'accent (orange, jamais
               vert/ambre/rouge, réservés à la qualité de la note), note en segments -->
          <div v-for="s in suggestions" :key="s.usage.id" class="rounded-bc border-2 border-l-4 border-bc-border-strong border-l-bc-orange bg-bc-surface px-3 py-2 shadow-bc-hard-sm">
            <div class="font-display flex items-center gap-1.5 text-sm font-semibold text-bc-orange-light mb-1.5">
              <component :is="s.usage.icon" class="w-4 h-4 shrink-0 text-bc-orange" />
              {{ s.usage.label }}
            </div>
            <p v-if="!s.picks.length" class="text-xs text-bc-text-secondary">
              Aucun modèle installé n'a été testé pour cet usage<template v-if="s.tooSlow"> ({{ s.tooSlow }} écarté{{ s.tooSlow > 1 ? 's' : '' }}, trop lent{{ s.tooSlow > 1 ? 's' : '' }})</template>.
            </p>
            <ul v-else class="space-y-1.5">
              <li v-for="p in s.picks" :key="p.model" class="text-xs">
                <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                  <span class="max-w-full truncate font-mono text-bc-text-primary" :title="p.model">{{ p.model }}</span>
                  <span v-if="p.reason" class="shrink-0 whitespace-nowrap text-[11px] text-bc-text-secondary">{{ p.reason === 'fastest' ? '· le plus rapide à note égale' : '· meilleure note, plus lent' }}</span>
                </span>
                <span class="flex items-center gap-1.5 whitespace-nowrap font-mono text-bc-text-secondary">
                  <template v-if="p.score != null">
                    <ScoreSegments :score="p.score" :color="scoreBarBg(p.score)" size="sm" />
                    <span :class="scoreColorClass(p.score)" class="font-medium">{{ p.score.toFixed(1) }}</span>
                  </template>
                  <span class="truncate"><template v-if="p.tps != null">{{ p.score != null ? '· ' : '' }}{{ p.tps }} tok/s</template>
                  <template v-if="p.size">{{ p.score != null || p.tps != null ? '· ' : '' }}{{ formatGo(p.size) }}</template></span>
                </span>
              </li>
            </ul>
            <p class="mt-1 text-[11px] leading-snug text-bc-text-secondary" :title="usageTitle(s)">
              {{ weightsText(s.usage, categoryLabels) }}<template v-if="s.picks.length > 1"> — notes à moins de {{ SUGGESTION_TIE.toString().replace('.', ',') }} point : à égalité</template>
            </p>
          </div>
        </div>
      </div>

      <div v-if="comparison.length > 0" class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div class="relative w-full max-w-xs">
          <MagnifyingGlassIcon class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-bc-text-muted" />
          <input
            v-model="modelSearch"
            type="text"
            placeholder="Rechercher un modèle…"
            class="w-full pl-8 pr-2 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-primary placeholder:text-bc-text-muted focus:outline-none focus:border-bc-orange"
          />
        </div>
        <div v-if="providers.length > 1" class="flex items-center gap-2">
          <span class="text-xs text-bc-text-secondary">Fournisseur</span>
          <div class="flex rounded-bc border-2 border-bc-border-strong overflow-hidden">
            <button
              @click="providerFilter = null"
              :aria-pressed="providerFilter === null"
              class="font-display px-3 py-1 text-xs cursor-pointer"
              :class="providerFilter === null ? 'bg-bc-orange text-bc-ink' : 'text-bc-text-secondary hover:bg-bc-surface-alt'"
            >
              Tous
            </button>
            <button
              v-for="p in providers"
              :key="p.name"
              @click="providerFilter = p.name"
              :aria-pressed="providerFilter === p.name"
              :title="`${p.count} modèle${p.count > 1 ? 's' : ''} testé${p.count > 1 ? 's' : ''} dans ${p.name}`"
              class="font-display px-3 py-1 text-xs cursor-pointer"
              :class="providerFilter === p.name ? 'bg-bc-orange text-bc-ink' : 'text-bc-text-secondary hover:bg-bc-surface-alt'"
            >
              {{ p.name }}
            </button>
          </div>
        </div>
        <label v-if="uninstalledCount" class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
          <input v-model="showUninstalled" type="checkbox" class="accent-bc-orange" />
          Afficher les modèles désinstallés ({{ uninstalledCount }})
        </label>
        <div v-if="comparisonMode === 'global'" class="ml-auto flex items-center gap-2">
          <span class="text-xs text-bc-text-secondary">Trier par</span>
          <div class="flex rounded-bc border-2 border-bc-border-strong overflow-hidden">
            <button
              v-for="o in sortOptions"
              :key="o.id"
              @click="sortBy = o.id"
              :title="o.title"
              :aria-pressed="sortBy === o.id"
              class="font-display px-3 py-1 text-xs cursor-pointer"
              :class="sortBy === o.id ? 'bg-bc-orange text-bc-ink' : 'text-bc-text-secondary hover:bg-bc-surface-alt'"
            >
              {{ o.label }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="comparisonMode === 'capability' && allCapabilityGroups.length > 1" class="flex items-center gap-1.5 flex-wrap mb-3">
        <button
          @click="capabilityFilter = null"
          class="font-display flex items-center gap-1 px-2.5 py-1 text-xs rounded-bc border-2 cursor-pointer"
          :class="capabilityFilter === null ? 'border-bc-border-strong bg-bc-orange text-bc-ink' : 'border-bc-border text-bc-text-secondary hover:bg-bc-surface-alt'"
        >
          Toutes
        </button>
        <button
          v-for="id in allCapabilityGroups"
          :key="id"
          @click="capabilityFilter = id"
          class="font-display flex items-center gap-1 px-2.5 py-1 text-xs rounded-bc border-2 cursor-pointer"
          :class="capabilityFilter === id ? 'border-bc-border-strong bg-bc-orange text-bc-ink' : 'border-bc-border text-bc-text-secondary hover:bg-bc-surface-alt'"
        >
          <component :is="capabilityGroupIcons[id] ?? defaultCategoryIcon" class="w-3.5 h-3.5 shrink-0" />
          {{ capabilityGroupLabels[id] ?? id }}
        </button>
      </div>

      <!-- Sous-catégories de la capacité choisie (ex. Completion → RAG, Résumé…) : sans elles, une catégorie de
           quelques tests est noyée dans la moyenne des autres -->
      <div v-if="comparisonMode === 'capability' && subcategories.length > 1" class="flex items-center gap-1.5 flex-wrap mb-3">
        <span class="text-xs text-bc-text-secondary mr-1">Sous-catégorie :</span>
        <button
          @click="subcategoryFilter = null"
          class="flex items-center gap-1 px-2 py-0.5 text-xs rounded-bc border-2 cursor-pointer"
          :class="subcategoryFilter === null ? 'border-bc-border-strong bg-bc-orange text-bc-ink' : 'border-bc-border text-bc-text-secondary hover:bg-bc-surface-alt'"
        >
          Toutes
        </button>
        <button
          v-for="id in subcategories"
          :key="id"
          @click="subcategoryFilter = id"
          class="flex items-center gap-1 px-2 py-0.5 text-xs rounded-bc border-2 cursor-pointer"
          :class="subcategoryFilter === id ? 'border-bc-border-strong bg-bc-orange text-bc-ink' : 'border-bc-border text-bc-text-secondary hover:bg-bc-surface-alt'"
        >
          <component :is="categoryIcons[id] ?? defaultCategoryIcon" class="w-3.5 h-3.5 shrink-0" />
          {{ categoryLabels[id] ?? id }}
        </button>
      </div>

      <p v-if="loadingComparison" class="text-sm text-bc-text-secondary">Chargement…</p>
      <p v-else-if="comparisonError" class="text-sm text-bc-danger">{{ comparisonError }}</p>
      <p v-else-if="comparison.length === 0" class="text-sm text-bc-text-secondary">Pas encore de modèle testé.</p>
      <p v-else-if="filteredComparison.length === 0" class="text-sm text-bc-text-secondary">
        Aucun modèle ne correspond<template v-if="modelSearch.trim()"> à « {{ modelSearch }} »</template><template v-if="providerFilter"> chez {{ providerFilter }}</template>.
      </p>

      <div v-else class="max-h-[60vh] overflow-y-auto pr-1 pb-1">
      <!-- Vue globale : une carte par modèle — en-tête (nom, fournisseur, note en segments), une phrase (verdict,
           vitesse, nombre de tests) et une étiquette par catégorie testée, pour voir forces et trous d'un coup d'œil -->
      <div v-if="comparisonMode === 'global'" class="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <article v-for="m in sortedComparison" :key="m.model" class="min-w-0 rounded-bc border-2 border-bc-border-strong bg-bc-surface px-3 py-2.5 shadow-bc-hard-sm">
          <div class="flex items-center gap-2">
            <span class="flex min-w-0 flex-1 items-center gap-2">
              <span class="truncate font-mono text-sm font-medium text-bc-text-primary" :title="m.model">{{ displayName(m.model) }}</span>
              <span class="shrink-0 rounded-md border border-bc-border bg-bc-surface-alt px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="providerTitle(m)">{{ providerOf(m.model) }}</span>
              <span v-if="!isInstalled(m.model)" class="shrink-0 rounded-md border border-bc-border px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="UNINSTALLED_TITLE">désinstallé</span>
              <span v-if="!socleOf(m).complete" class="shrink-0 rounded-md border border-dashed border-bc-text-muted px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="socleTitle(m)">socle {{ socleOf(m).n }}/{{ socleOf(m).total }}</span>
            </span>
            <span class="flex shrink-0 items-center gap-1.5" :title="socleTitle(m)">
              <ScoreSegments :score="socleOf(m).score" :color="scoreBarBg(socleOf(m).score)" />
              <span class="font-mono text-sm font-semibold" :class="scoreColorClass(socleOf(m).score)">{{ socleOf(m).score.toFixed(2) }}<span v-if="spreadOf(m)" class="text-xs font-normal text-bc-text-secondary" :title="spreadTitle(m)"> ± {{ spreadOf(m).sd.toFixed(2) }}</span><span class="text-xs font-normal text-bc-text-secondary">/5</span></span>
            </span>
            <span class="flex shrink-0 items-center">
              <button
                v-if="missingByModel[m.model]"
                @click="completing = m.model"
                :disabled="running"
                :title="`Compléter ${missingByModel[m.model].length} test${missingByModel[m.model].length > 1 ? 's' : ''} manquant${missingByModel[m.model].length > 1 ? 's' : ''}`"
                class="flex items-center gap-0.5 p-1 rounded-md text-bc-green hover:text-bc-text-primary hover:bg-bc-surface-alt disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <PlusCircleIcon class="w-4 h-4" />
                <span class="font-mono text-xs">{{ missingByModel[m.model].length }}</span>
              </button>
              <button
                v-if="canRepeat(m)"
                @click="repeating = m.model"
                :disabled="running"
                :title="repeatTitle(m)"
                class="p-1 rounded-md text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface-alt disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowPathIcon class="w-4 h-4" />
              </button>
              <button @click="viewingTestsModel = m.model" title="Voir le détail des tests" class="p-1 rounded-md text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface-alt cursor-pointer">
                <ListBulletIcon class="w-4 h-4" />
              </button>
              <button @click="removeModelFromComparison(m.model)" :disabled="deletingModel === m.model" title="Retirer du comparatif" class="p-1 rounded-md text-bc-danger/80 hover:text-bc-danger hover:bg-bc-surface-alt disabled:opacity-40 cursor-pointer">
                <TrashIcon class="w-4 h-4" />
              </button>
            </span>
          </div>

          <!-- la « phrase » de la carte : verdict, vitesse (avec sa barre relative au plus rapide), volume de tests -->
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span class="font-medium" :class="scoreColorClass(socleOf(m).score)">{{ verdictOf(socleOf(m).score) }}</span>
            <span class="text-bc-text-muted" aria-hidden="true">·</span>
            <span class="flex items-center gap-1.5" :title="`Vitesse moyenne, relative au modèle le plus rapide du comparatif (${maxTokensPerSec} tok/s)`">
              <span class="h-1.5 w-16 overflow-hidden rounded-full border border-bc-border bg-bc-surface-alt">
                <span class="block h-full rounded-full bg-bc-info" :style="{ width: tokensBarWidth(m.avg_tokens_per_sec) + '%' }" />
              </span>
              <span class="font-mono text-bc-text-secondary">{{ m.avg_tokens_per_sec }} tok/s</span>
            </span>
            <span class="text-bc-text-muted" aria-hidden="true">·</span>
            <span class="font-mono text-bc-text-secondary">{{ m.total_tests }} test{{ m.total_tests > 1 ? 's' : '' }}</span>
          </div>

          <div v-if="categoryChips[m.model]?.length" class="mt-2 flex flex-wrap gap-1.5">
            <span
              v-for="c in categoryChips[m.model]"
              :key="c.id"
              class="inline-flex items-center gap-1 rounded-md border bg-bc-surface-alt px-1.5 py-0.5 text-[11px]"
              :class="c.apart ? 'border-dashed border-bc-text-muted' : 'border-bc-border'"
              :title="`${c.label} : ${c.count} test${c.count > 1 ? 's' : ''}, moyenne ${c.score.toFixed(1)}/5${c.apart ? ' — classé à part (capacité que seuls certains modèles ont), hors de la note' : ''}`"
            >
              <component :is="categoryIcons[c.id] ?? defaultCategoryIcon" class="w-3 h-3 shrink-0 text-bc-text-muted" />
              <span class="text-bc-text-secondary">{{ c.label }}</span>
              <span class="font-mono font-medium" :class="scoreColorClass(c.score)">{{ c.score.toFixed(1) }}</span>
            </span>
          </div>
        </article>
      </div>

      <!-- Vue par capacité : une carte par capacité (filtrable via capabilityFilter / subcategoryFilter) — en-tête
           à l'accent de la capacité, une phrase sur ce qu'elle mesure, le podium des 3 premiers en nœuds reliés,
           et le reste du classement replié -->
      <div v-else class="space-y-4">
        <p v-if="filteredCapabilityBreakdown.length === 0" class="text-sm text-bc-text-secondary">Pas de résultat pour cette capacité.</p>
        <article
          v-for="group in filteredCapabilityBreakdown"
          :key="groupKey(group)"
          class="rounded-bc border-2 border-l-4 border-bc-border-strong bg-bc-surface px-3 py-3 shadow-bc-hard-sm"
          :class="accentOf(group.id).border"
        >
          <div class="flex flex-wrap items-center gap-2">
            <component :is="capabilityGroupIcons[group.id] ?? defaultCategoryIcon" class="w-5 h-5 shrink-0" :class="accentOf(group.id).icon" />
            <h3 class="font-display text-base font-semibold" :class="accentOf(group.id).title">
              {{ capabilityGroupLabels[group.id] ?? group.id }}
              <template v-if="group.subcategory"><span class="text-bc-text-secondary">·</span> {{ categoryLabels[group.subcategory] ?? group.subcategory }}</template>
            </h3>
            <span class="rounded-md border border-bc-border bg-bc-surface-alt px-1.5 font-mono text-[11px] text-bc-text-secondary">
              {{ group.entries.length }} modèle{{ group.entries.length > 1 ? 's' : '' }} · {{ group.refCount }} test{{ group.refCount > 1 ? 's' : '' }} commun{{ group.refCount > 1 ? 's' : '' }}
            </span>
            <span class="ml-auto flex shrink-0 items-center gap-1.5" :title="`Meilleure note : ${displayName(group.entries[0].model)}`">
              <ScoreSegments :score="group.entries[0].avgScore" :color="scoreBarBg(group.entries[0].avgScore)" />
              <span class="font-mono text-sm font-semibold" :class="scoreColorClass(group.entries[0].avgScore)">{{ group.entries[0].avgScore.toFixed(1) }}<span class="text-xs font-normal text-bc-text-secondary">/5</span></span>
            </span>
          </div>
          <p class="mt-1 text-xs text-bc-text-secondary">
            {{ group.subcategory ? `Tests de la sous-catégorie ${categoryLabels[group.subcategory] ?? group.subcategory} uniquement.` : capabilityDescriptions[group.id] }}
          </p>

          <!-- podium : les 3 premiers en nœuds reliés par un trait (côte à côte sur grand écran, empilés sinon) -->
          <div class="mt-3 flex flex-col gap-2 md:flex-row md:items-stretch md:gap-0">
            <template v-for="(entry, i) in group.entries.slice(0, 3)" :key="entry.model">
              <span v-if="i > 0" class="hidden md:block w-5 shrink-0 self-center h-0.5 bg-bc-border" aria-hidden="true" />
              <div
                class="flex min-w-0 flex-1 flex-col gap-1 rounded-bc border-2 bg-bc-surface-alt px-2.5 py-2"
                :class="entry.rank === 1 ? 'border-bc-orange shadow-bc-hard-sm' : 'border-bc-border'"
              >
                <div class="flex min-w-0 items-center gap-1.5 text-xs">
                  <span
                    class="shrink-0 font-mono"
                    :class="entry.rank === 1 ? 'font-semibold text-bc-orange-light' : 'text-bc-text-secondary'"
                    :title="entry.rank === 1 ? `Meilleur modèle en ${group.label}` : `${entry.rank}e en ${group.label}`"
                  >#{{ entry.rank }}</span>
                  <span class="truncate font-mono text-bc-text-primary" :title="entry.model">{{ displayName(entry.model) }}</span>
                  <span class="ml-auto flex shrink-0 items-center">
                    <button @click="viewingTestsModel = entry.model" title="Voir le détail des tests" class="p-0.5 rounded-md text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface cursor-pointer">
                      <ListBulletIcon class="w-3.5 h-3.5" />
                    </button>
                    <button @click="removeModelFromComparison(entry.model)" :disabled="deletingModel === entry.model" title="Retirer du comparatif" class="p-0.5 rounded-md text-bc-danger/80 hover:text-bc-danger hover:bg-bc-surface disabled:opacity-40 cursor-pointer">
                      <TrashIcon class="w-3.5 h-3.5" />
                    </button>
                  </span>
                </div>
                <div class="flex flex-wrap items-center gap-1">
                  <span class="rounded-md border border-bc-border px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="providerTitle(comparisonByName[entry.model])">{{ providerOf(entry.model) }}</span>
                  <span v-if="!isInstalled(entry.model)" class="rounded-md border border-bc-border px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="UNINSTALLED_TITLE">désinstallé</span>
                </div>
                <div class="mt-auto flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-xs">
                  <ScoreSegments :score="entry.avgScore" :color="scoreBarBg(entry.avgScore)" size="sm" />
                  <span class="font-semibold" :class="scoreColorClass(entry.avgScore)">{{ entry.avgScore.toFixed(1) }}/5</span>
                  <span class="text-bc-text-secondary">· {{ entry.avgTokensPerSec.toFixed(1) }} tok/s</span>
                  <span class="text-bc-text-secondary" :title="testCountTitle(entry, group)">· {{ entry.testCount }}/{{ group.refCount }} tests</span>
                </div>
                <!-- groupe Réflexion : ce que la réflexion apporte (justes sans elle) et ce qu'elle coûte (temps) -->
                <p v-if="group.id === 'thinking' && thinkStats[entry.model]" class="text-[11px] leading-snug text-bc-text-secondary" :title="thinkTitle(entry.model)">
                  {{ thinkText(entry.model) }}
                </p>
              </div>
            </template>
          </div>

          <!-- rang 4 et suivants : repliés, le podium suffit le plus souvent ; liste compacte une fois dépliés -->
          <template v-if="group.entries.length > 3">
            <button
              @click="toggleGroup(group)"
              :aria-expanded="expandedGroups.has(groupKey(group))"
              class="mt-2.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface-alt cursor-pointer"
            >
              <ChevronDownIcon class="w-3.5 h-3.5 transition-transform" :class="expandedGroups.has(groupKey(group)) ? 'rotate-180' : ''" />
              {{ expandedGroups.has(groupKey(group)) ? 'Masquer' : 'Voir' }} les {{ group.entries.length - 3 }} autre{{ group.entries.length - 3 > 1 ? 's' : '' }}
            </button>
            <div v-if="expandedGroups.has(groupKey(group))" class="mt-1.5 space-y-1">
              <div v-for="entry in group.entries.slice(3)" :key="entry.model" class="flex items-center justify-between gap-2 rounded-md border border-bc-border bg-bc-surface-alt px-2.5 py-1 text-xs">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="shrink-0 w-6 text-right font-mono text-bc-text-secondary" :title="`${entry.rank}e en ${group.label}`">#{{ entry.rank }}</span>
                  <span class="truncate font-mono text-bc-text-secondary" :title="entry.model">{{ displayName(entry.model) }}</span>
                  <span class="shrink-0 rounded-md border border-bc-border px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="providerTitle(comparisonByName[entry.model])">{{ providerOf(entry.model) }}</span>
                  <span v-if="!isInstalled(entry.model)" class="shrink-0 rounded-md border border-bc-border px-1.5 font-mono text-[11px] text-bc-text-secondary" :title="UNINSTALLED_TITLE">désinstallé</span>
                  <span v-if="group.id === 'thinking' && thinkStats[entry.model]" class="truncate text-[11px] text-bc-text-secondary" :title="thinkTitle(entry.model)">{{ thinkText(entry.model) }}</span>
                </span>
                <span class="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                  <ScoreSegments :score="entry.avgScore" :color="scoreBarBg(entry.avgScore)" size="sm" />
                  <span :class="scoreColorClass(entry.avgScore)" class="font-mono font-medium">{{ entry.avgScore.toFixed(1) }}/5</span>
                  <span class="font-mono text-bc-text-secondary">
                    — {{ entry.avgTokensPerSec.toFixed(1) }} tok/s (<span :title="testCountTitle(entry, group)">{{ entry.testCount }}/{{ group.refCount }} tests</span>)
                  </span>
                  <button @click="viewingTestsModel = entry.model" title="Voir le détail des tests" class="p-1 rounded-md text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface cursor-pointer">
                    <ListBulletIcon class="w-3.5 h-3.5" />
                  </button>
                  <button @click="removeModelFromComparison(entry.model)" :disabled="deletingModel === entry.model" title="Retirer du comparatif" class="p-1 rounded-md text-bc-danger/80 hover:text-bc-danger hover:bg-bc-surface disabled:opacity-40 cursor-pointer">
                    <TrashIcon class="w-3.5 h-3.5" />
                  </button>
                </span>
              </div>
            </div>
          </template>
        </article>
      </div>
      </div>
    </section>

    <BenchmarkModelTestsModal
      v-if="viewingTestsData"
      :model="viewingTestsData.model"
      :tests="viewingTestsData.tests"
      :avg-score="viewingTestsData.avg_score"
      :avg-tokens-per-sec="viewingTestsData.avg_tokens_per_sec"
      :verdict="viewingTestsData.verdict"
      @close="viewingTestsModel = null"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { TrashIcon, ListBulletIcon, MagnifyingGlassIcon, PlusCircleIcon, ChevronDownIcon, TrophyIcon, BoltIcon, ScaleIcon, ArrowPathIcon } from '@heroicons/vue/24/outline'
import BenchmarkModelTestsModal from './BenchmarkModelTestsModal.vue'
import ScoreSegments from './ScoreSegments.vue'
import BenchmarkPowerWarning from './BenchmarkPowerWarning.vue'
import { computeSuggestions, weightsText, SUGGESTION_TIE } from '~/composables/useModelSuggestions'

const { scoreColorClass, formatDuration, formatRunOptions } = useBenchmarkFormat()
const { categoryCapability, categoryLabels, categoryIcons, knownCategories, capabilityGroupLabels, capabilityOrder, capabilityGroupIcons, defaultCategoryIcon, requiredCapabilities } = useTestCategories()
const { modelList } = useModels()
const { running, runBenchmark } = useBenchmarkRun()

const viewingTestsModel = ref(null)
const viewingTestsData = computed(() => comparison.value.find((m) => m.model === viewingTestsModel.value) ?? null)

const comparison = ref([])
const loadingComparison = ref(true)
const comparisonError = ref('')
const comparisonMode = ref('global')
const capabilityFilter = ref(null)
const subcategoryFilter = ref(null)
// une sous-catégorie n'a de sens que dans sa capacité : on la remet à zéro quand la capacité change
watch(capabilityFilter, () => { subcategoryFilter.value = null })
const modelSearch = ref('')
// modèles supprimés d'Ollama : gardés au comparatif pour l'historique, masqués par défaut
const showUninstalled = ref(false)
// Fournisseur d'un résultat : les modèles testés hors d'Ollama portent `backend` (benchmark.py) et un nom préfixé —
// « llama.cpp/<preset> », ou « <id du fournisseur>/<modèle> » pour un serveur compatible OpenAI (Strata…). Le nom
// est affiché sans ce préfixe, le badge (backend.name : « llama.cpp », « StrataLLM »…) le remplace.
const LLAMACPP_PREFIX = 'llama.cpp/'
const comparisonByName = computed(() => Object.fromEntries(comparison.value.map((m) => [m.model, m])))
// anciens résultats llama.cpp sans `backend` (tests d'avant son enregistrement) : reconnus à leur préfixe
const backendOf = (name) => comparisonByName.value[name]?.backend ?? (name.startsWith(LLAMACPP_PREFIX) ? { name: 'llama.cpp' } : null)
const providerOf = (name) => backendOf(name)?.name ?? 'Ollama'
const displayName = (name) => (backendOf(name) && name.includes('/') ? name.slice(name.indexOf('/') + 1) : name)
function providerTitle(m) {
  const backend = m && backendOf(m.model)
  if (!backend) return 'Testé dans Ollama'
  const preset = backend.preset ?? {}
  const parts = [`Testé dans ${backend.name}${backend.version ? ` ${backend.version}` : ''}${backend.cloud ? ' (service en ligne : vitesses dépendantes du réseau, pas comparables)' : ''}`]
  if (preset['n-cpu-moe']) parts.push(`n-cpu-moe ${preset['n-cpu-moe']}`)
  if (preset['ctx-size']) parts.push(`contexte ${preset['ctx-size']}`)
  if (m.ollama_model) parts.push(`même modèle dans Ollama : ${m.ollama_model}`)
  return parts.join(' · ')
}
// Modèle hors d'Ollama : désinstallé si son fournisseur n'est plus déclaré (retiré de Paramétrage), s'il a répondu
// sans le proposer (preset retiré, GGUF supprimé, modèle retiré des modèles déclarés d'un service en ligne), ou si
// son jumeau d'Ollama (ollama_model : un preset llama.cpp lit le fichier d'un modèle d'Ollama) a été supprimé.
// Fournisseur injoignable ou liste pas encore chargée : on ne peut pas savoir, considéré installé.
const isInstalled = (name) => {
  if (backendOf(name)) {
    const twin = comparisonByName.value[name]?.ollama_model
    if (twin && modelList.value && !modelList.value.some((m) => m.name === twin)) return false
    if (!configuredPrefixes.value) return true // liste des fournisseurs pas (encore) chargée
    if (![...configuredPrefixes.value].some((p) => name.startsWith(p))) return false // fournisseur retiré
    const prefix = [...answeredPrefixes.value].find((p) => name.startsWith(p))
    return !prefix || providerModels.value.has(name)
  }
  if (!modelList.value) return true
  return modelList.value.some((m) => m.name === name)
}
const UNINSTALLED_TITLE = 'Plus disponible chez son fournisseur (supprimé, preset retiré) : résultats gardés pour l\'historique, plus de tests possibles'

const uninstalledCount = computed(() => comparison.value.filter((m) => !isInstalled(m.model)).length)

// Suggestions parmi les modèles relançables de TOUS les fournisseurs (Ollama, presets llama.cpp, serveurs compatibles
// OpenAI), sauf les services en ligne : vitesse dépendante du réseau, et l'usage visé est celui de cette machine
// (comme pour les records « Le plus rapide » / « Compromis »).
const runnableModels = computed(() => {
  const list = (modelList.value ?? []).map((m) => ({ name: m.name, size: m.size, capabilities: m.capabilities ?? [] }))
  for (const [name, p] of providerModels.value) {
    if (comparisonByName.value[name]?.backend?.cloud) continue
    const twin = p.ollamaModel && modelList.value?.find((m) => m.name === p.ollamaModel)
    list.push({ name, size: twin?.size ?? p.localSize ?? null, capabilities: p.capabilities })
  }
  return list
})
const suggestions = computed(() => computeSuggestions(comparison.value, modelList.value ? runnableModels.value : null))
const formatGo = (bytes) => `${(bytes / 1e9).toFixed(1)} Go`
function usageTitle(s) {
  const parts = [`${s.candidates} modèle${s.candidates > 1 ? 's' : ''} installé${s.candidates > 1 ? 's' : ''} classé${s.candidates > 1 ? 's' : ''}`]
  if (s.usage.minTps) parts.push(`vitesse minimale ${s.usage.minTps} tok/s${s.tooSlow ? ` (${s.tooSlow} trop lent${s.tooSlow > 1 ? 's' : ''})` : ''}`)
  if (s.picks.some((p) => p.partial)) parts.push('certaines catégories de cet usage manquent à un modèle proposé')
  return parts.join(' · ')
}
const deletingModel = ref(null)


async function loadComparison() {
  loadingComparison.value = true
  comparisonError.value = ''
  try {
    comparison.value = await $fetch('/api/benchmark/comparison')
  } catch (e) {
    comparisonError.value = e.data?.statusMessage ?? 'Erreur lors du chargement du comparatif'
  } finally {
    loadingComparison.value = false
  }
}

onMounted(() => {
  loadComparison()
  loadManifest()
  loadProviderModels()
})

// fin d'un benchmark (lancé d'ici ou de l'onglet Tests) : le comparatif a changé
watch(running, (now, before) => {
  if (before && !now) {
    loadComparison()
    loadProviderModels() // un preset a pu être ajouté ou retiré entre-temps
  }
})

// --- Compléter les tests manquants
// Pour chaque modèle du comparatif encore relançable : les tests de la banque qu'il PEUT passer (capacités réelles
// chez son fournisseur, même règle que l'onglet Tests) mais qui n'y figurent pas. Les tests en erreur, exclus du comparatif,
// en font donc partie, comme les tests ajoutés à la banque depuis son dernier run.
const manifest = ref(null)
// plafond de durée d'un passage de test « thinking » (THINKING_TIME_LIMIT_SEC, lib/config.py)
const thinkingLimitText = computed(() => {
  const s = manifest.value?.thinking_time_limit_sec
  return s ? `${Math.round(s / 60)} min` : '5 min'
})

async function loadManifest() {
  try {
    manifest.value = await $fetch('/api/benchmark/manifest')
  } catch {
    manifest.value = null // pas de manifest : pas de bouton, le reste du comparatif reste utilisable
  }
}

// Modèles relançables chez les fournisseurs ajoutés (presets llama.cpp, serveurs compatibles OpenAI, services en
// ligne) : nom tel qu'au comparatif (« llama.cpp/<preset> », « <id>/<modèle> ») → capacités. Même liste que l'onglet
// Modèles (GET /api/model/providers) ; un GGUF dont llama-server n'a pas encore le preset (in_server: false) ne se
// lance pas, un fournisseur injoignable ne donne rien. Ollama : modelList (useModels).
const providerModels = ref(new Map())
// préfixes de nom (« llama.cpp/ », « <id>/ ») des fournisseurs qui ont RÉPONDU : un modèle absent de leur liste
// n'y est plus (voir isInstalled) ; ceux d'un fournisseur injoignable restent dans le doute
const answeredPrefixes = ref(new Set())
// préfixes de TOUS les fournisseurs déclarés, joignables ou non ; null = liste pas chargée (on ne sait rien)
const configuredPrefixes = ref(null)
const prefixOf = (g) => (g.type === 'llamacpp' ? LLAMACPP_PREFIX : `${g.provider}/`)
async function loadProviderModels() {
  try {
    const { groups } = await $fetch('/api/model/providers')
    configuredPrefixes.value = new Set(groups.map(prefixOf))
    // taille : celle du jumeau d'Ollama (preset qui lit son fichier), sinon du GGUF local ; inconnue ailleurs
    providerModels.value = new Map(groups.flatMap((g) =>
      g.models.filter((m) => m.in_server !== false).map((m) => [m.name, {
        capabilities: m.capabilities ?? [],
        ollamaModel: m.ollama_model ?? null,
        localSize: m.local?.size ?? null,
      }])))
    answeredPrefixes.value = new Set(groups.filter((g) => !g.error).map(prefixOf))
  } catch {
    providerModels.value = new Map()
    answeredPrefixes.value = new Set()
    configuredPrefixes.value = null
  }
}
// capacités d'un modèle qu'on peut relancer maintenant, quel que soit son fournisseur ; null = pas relançable
// (supprimé, preset disparu, fournisseur injoignable)
function runnableCapabilities(name) {
  if (backendOf(name)) return providerModels.value.get(name)?.capabilities ?? null
  return modelList.value?.find((x) => x.name === name)?.capabilities ?? null
}

const testCategoryById = computed(() => {
  const map = {}
  for (const c of manifest.value?.categories ?? []) for (const t of c.tests) map[t.id] = c.id
  return map
})

const missingByModel = computed(() => {
  const out = {}
  if (!manifest.value) return out
  for (const m of comparison.value) {
    const caps = runnableCapabilities(m.model)
    if (!caps) continue // supprimé depuis, ou fournisseur injoignable : impossible à relancer
    const done = new Set(m.tests.map((t) => t.test_id))
    const ids = manifest.value.categories
      .filter((c) => requiredCapabilities(c.id).every((cap) => caps.includes(cap)))
      .flatMap((c) => c.tests.map((t) => t.id))
      .filter((id) => !done.has(id))
    if (ids.length) out[m.model] = ids
  }
  return out
})

const missingTotal = computed(() => Object.values(missingByModel.value).reduce((n, ids) => n + ids.length, 0))
const missingModelCount = computed(() => Object.keys(missingByModel.value).length)

const completing = ref(null) // null | 'all' | nom d'un modèle
// « Répéter » : nom du modèle dont on complète les passages (même panneau de confirmation que « Compléter »)
const repeating = ref(null)
watch(completing, (v) => { if (v) repeating.value = null })
watch(repeating, (v) => { if (v) completing.value = null })

// --- Répétitions (variance)
// Une seed fixe donne toujours la même réponse : répéter un test = le repasser avec une autre seed. Le comparatif
// garde un passage par seed (samples, voir mergeTest() dans results.service.ts). « Répéter » complète chaque test
// du modèle encore dans la banque jusqu'à REPEATS seeds : celle(s) déjà passée(s), puis seed par défaut, +1, +2…
// Plan rangé passage par passage (« id@43 » pour tous les tests, puis « id@44 »…) : un passage complet est
// enregistré avant d'entamer le suivant, une pause n'en laisse qu'un à moitié fait.
const REPEATS = 3
const defaultSeed = computed(() => {
  const seed = manifest.value?.default_options?.seed
  return seed === undefined ? 42 : seed // null = aléatoire : pas de répétition possible
})
const seedsOf = (t) => (t.samples ? t.samples.map((x) => x.seed) : [t.options?.seed ?? null])
function repeatPlanFor(m) {
  const base = defaultSeed.value
  if (base == null || !manifest.value) return []
  const bySeed = new Map()
  for (const t of m.tests) {
    if (t.error || !inBank(t)) continue
    const have = new Set(seedsOf(t).filter((x) => x != null))
    for (let seed = base; have.size < REPEATS; seed++) {
      if (have.has(seed)) continue
      have.add(seed)
      if (!bySeed.has(seed)) bySeed.set(seed, [])
      bySeed.get(seed).push(`${t.test_id}@${seed}`)
    }
  }
  return [...bySeed.keys()].sort((a, b) => a - b).flatMap((seed) => bySeed.get(seed))
}
// modèle relançable (encore installé) avec des passages à faire
const canRepeat = (m) => runnableCapabilities(m.model) != null && repeatPlanFor(m).length > 0
function repeatTitle(m) {
  if (defaultSeed.value == null) return 'Répétitions impossibles avec une seed aléatoire (Paramétrage → Benchmark)'
  return `Repasser ses tests avec d'autres seeds jusqu'à ${REPEATS} passages chacun (${repeatPlanFor(m).length} de plus) : note moyenne et écart-type`
}
// réglages par défaut différents de ceux d'un test déjà passé (hors seed, hors tests de réflexion qui imposent les
// leurs) : les nouveaux passages ne se moyenneraient pas avec les anciens
const repeatOptionsMismatch = computed(() => {
  const m = comparisonByName.value[repeating.value]
  const d = manifest.value?.default_options
  if (!m || !d) return false
  return m.tests.some((t) => t.category !== 'thinking' && t.options
    && ['temperature', 'num_ctx', 'num_predict'].some((k) => (t.options[k] ?? null) !== (d[k] ?? null)))
})

const completionPlan = computed(() => {
  if (repeating.value) {
    const m = comparisonByName.value[repeating.value]
    const ids = m ? repeatPlanFor(m) : []
    return ids.length ? { [repeating.value]: ids } : {}
  }
  if (completing.value === 'all') return missingByModel.value
  const ids = missingByModel.value[completing.value]
  return ids ? { [completing.value]: ids } : {}
})
const completionCount = computed(() => Object.values(completionPlan.value).reduce((n, ids) => n + ids.length, 0))

// Durée estimée d'un test manquant : moyenne des tests de la même catégorie déjà passés par ce modèle, sinon
// moyenne de tous ses tests. Une catégorie jamais passée (ex. les tests de réflexion, passés deux fois)
// peut donc être sous-estimée : l'ordre de grandeur compte plus que la précision.
const completionEstimate = computed(() => {
  const perModel = {}
  let total = 0
  let unknown = 0
  const avg = (tests) => tests.reduce((s, t) => s + (t.elapsed_sec ?? 0), 0) / tests.length
  for (const [model, ids] of Object.entries(completionPlan.value)) {
    const tests = comparison.value.find((m) => m.model === model)?.tests ?? []
    let sec = 0
    for (const id of ids) {
      const sameCategory = tests.filter((t) => t.category === testCategoryById.value[id.split('@')[0]])
      if (sameCategory.length) sec += avg(sameCategory)
      else if (tests.length) sec += avg(tests)
      else unknown++
    }
    perModel[model] = sec
    total += sec
  }
  return { perModel, total, unknown }
})

// juge par défaut (Paramétrage), s'il est installé ; sinon notation par règles seule
const completionJudge = computed(() => {
  const judge = manifest.value?.default_judge
  return judge && modelList.value?.some((m) => m.name === judge) ? judge : null
})

function startCompletion() {
  runBenchmark({
    plan: completionPlan.value,
    judgeModel: completionJudge.value,
    options: manifest.value?.default_options,
  })
  completing.value = null // la progression s'affiche dans la fenêtre du run en cours
  repeating.value = null
}

// le modèle visé a disparu du plan (tests complétés, modèle supprimé) : on referme la confirmation
watch(completionPlan, (plan) => {
  if ((completing.value || repeating.value) && !Object.keys(plan).length) {
    completing.value = null
    repeating.value = null
  }
})

// --- Filtre par fournisseur (null = tous) : Ollama d'abord, puis les autres par nom
const providerFilter = ref(null)
const providers = computed(() => {
  const counts = {}
  for (const m of comparison.value) counts[providerOf(m.model)] = (counts[providerOf(m.model)] ?? 0) + 1
  return Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (b.name === 'Ollama') - (a.name === 'Ollama') || a.name.localeCompare(b.name))
})
// fournisseur disparu du comparatif (son dernier modèle retiré) : retour à « Tous »
watch(providers, (list) => {
  if (providerFilter.value && !list.some((p) => p.name === providerFilter.value)) providerFilter.value = null
})
const matchesProvider = (m) => !providerFilter.value || providerOf(m.model) === providerFilter.value

const filteredComparison = computed(() => {
  const q = modelSearch.value.trim().toLowerCase()
  return comparison.value.filter((m) =>
    (showUninstalled.value || isInstalled(m.model)) && matchesProvider(m) && (!q || m.model.toLowerCase().includes(q)))
})

// --- Classement sur les tests communs
// La moyenne de tous les tests d'un modèle ne se compare pas d'un modèle à l'autre : l'un a passé 57 tests, l'autre
// 31 ou 3, et pas les mêmes. On classe donc sur des TESTS DE RÉFÉRENCE, identiques pour tous :
// - le socle : tests des catégories que tout modèle qui génère du texte peut passer — Outils, Réflexion et Vision
//   (capacités que seuls certains modèles ont) sont classées à part, dans leur propre groupe de la vue Par capacité ;
// - parmi eux, ceux passés par au moins la moitié des modèles concernés : un test qu'on vient d'ajouter à la banque
//   n'y entre qu'une fois passé par assez de modèles — sinon il rendrait d'un coup tout le comparatif « incomplet » ;
// - et seulement ceux encore dans la banque (manifest), qu'un modèle peut encore passer.
// Un modèle qui les a tous passés est « complet » et classé sur exactement les mêmes tests que les autres complets ;
// sinon sa note ne porte que sur ceux qu'il a passés, il est signalé (n/total) et classé après les complets.
// Pas de manifest : pas de filtre sur la banque, le reste est identique.
const bankTestIds = computed(() =>
  manifest.value ? new Set(manifest.value.categories.flatMap((c) => c.tests.map((t) => t.id))) : null)
const inBank = (t) => !bankTestIds.value || bankTestIds.value.has(t.test_id)
const isSocleTest = (t) => requiredCapabilities(t.category).every((cap) => cap === 'completion')

// tests de référence d'un ensemble de modèles, parmi ceux que `keep` retient
function referenceTests(models, keep) {
  const counts = new Map()
  let concerned = 0
  for (const m of models) {
    const ids = new Set(m.tests.filter((t) => !t.error && inBank(t) && keep(t)).map((t) => t.test_id))
    if (!ids.size) continue
    concerned++
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return new Set([...counts].filter(([, n]) => n >= concerned / 2).map(([id]) => id))
}

// note, vitesse et couverture d'un modèle sur un jeu de tests de référence.
// Note = moyenne des moyennes PAR CATÉGORIE : chaque catégorie pèse autant, quel que soit son nombre de tests —
// en moyenne par test, les 16 tests RAG faisaient un tiers de la note du socle, les 2 de traduction presque rien.
// La vitesse reste une moyenne par test (elle ne dépend pas de la catégorie).
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
function statsOn(m, ref) {
  const tests = m.tests.filter((t) => !t.error && ref.has(t.test_id))
  const byCategory = {}
  for (const t of tests) (byCategory[t.category] ??= []).push(t.score)
  return {
    score: mean(Object.values(byCategory).map(mean)),
    tps: mean(tests.map((t) => t.tokens_per_sec)),
    n: tests.length,
    total: ref.size,
    complete: tests.length > 0 && tests.length === ref.size,
  }
}

// référence calculée sur TOUT le comparatif (pas sur les modèles filtrés) : la note d'un modèle ne change pas
// quand on filtre par fournisseur ou qu'on cherche un nom
const socleRef = computed(() => referenceTests(comparison.value, isSocleTest))
const socle = computed(() => Object.fromEntries(comparison.value.map((m) => [m.model, statsOn(m, socleRef.value)])))
const socleOf = (m) => socle.value[m.model]

// Catégories comptées dans la note (celles des tests de référence) et classées à part (présentes au comparatif,
// hors socle) : affichées sous les records, pour savoir ce que la note mesure. Ordre de la banque.
const categoryOrder = (ids) => [...knownCategories.filter((c) => ids.has(c)), ...[...ids].filter((c) => !knownCategories.includes(c))]
const scoreCategories = computed(() => {
  const counted = new Set()
  const apart = new Set()
  for (const m of comparison.value) {
    for (const t of m.tests) {
      if (t.error) continue
      if (socleRef.value.has(t.test_id)) counted.add(t.category)
      else if (!isSocleTest(t)) apart.add(t.category)
    }
  }
  return { counted: categoryOrder(counted), apart: categoryOrder(apart) }
})

// Écart-type de la note entre passages : un passage = les tests de référence du socle passés avec une même seed
// (samples d'un test répété, sinon son unique résultat). Seuls les passages COMPLETS comptent (sinon une seed
// passée sur 3 tests faciles ferait l'écart) ; il en faut au moins 2. Note de chaque passage calculée comme la
// note officielle (moyenne par catégorie) ; écart-type corrigé (n − 1), de petits échantillons.
function passSpread(m) {
  const ref = socleRef.value
  const bySeed = new Map() // seed → { catégorie → [notes] }
  for (const t of m.tests) {
    if (t.error || !ref.has(t.test_id)) continue
    for (const x of t.samples ?? [{ seed: t.options?.seed ?? null, score: t.score }]) {
      if (x.seed == null) continue
      const cats = bySeed.get(x.seed) ?? bySeed.set(x.seed, {}).get(x.seed)
      ;(cats[t.category] ??= []).push(x.score)
    }
  }
  const passes = [...bySeed]
    .filter(([, cats]) => Object.values(cats).reduce((n, xs) => n + xs.length, 0) === ref.size)
    .map(([seed, cats]) => ({ seed, score: mean(Object.values(cats).map(mean)) }))
  if (passes.length < 2) return null
  const avg = mean(passes.map((p) => p.score))
  const sd = Math.sqrt(passes.reduce((s, p) => s + (p.score - avg) ** 2, 0) / (passes.length - 1))
  return { sd, passes }
}
const spreads = computed(() => Object.fromEntries(comparison.value.map((m) => [m.model, passSpread(m)])))
const spreadOf = (m) => spreads.value[m.model]
function spreadTitle(m) {
  const s = spreadOf(m)
  return `Écart-type entre ${s.passes.length} passages complets du socle : ${s.passes.map((p) => `seed ${p.seed} → ${p.score.toFixed(2)}`).join(', ')}`
}

const VERDICT_BY_SCORE = { 5: 'Excellent', 4: 'Bon', 3: 'Passable', 2: 'Insuffisant', 1: 'Inutilisable' }
const verdictOf = (score) => VERDICT_BY_SCORE[Math.round(score)] ?? 'Passable'
function socleTitle(m) {
  const s = socleOf(m)
  const base = `Note sur les tests communs (moyenne par catégorie) : ${s.n} test${s.n > 1 ? 's' : ''} du socle sur ${s.total} (hors outils, réflexion, vision, classés à part)`
  return s.complete ? base : `${base} — socle incomplet, classé après les modèles complets. Moyenne sur tous ses tests : ${m.avg_score}/5`
}

// --- Tri de la vue Global et records
// « Compromis » = meilleur classement moyen entre note et vitesse (rang en note + rang en vitesse). Un rapport
// note / tok/s ne marcherait pas : les notes tiennent dans un mouchoir (≈ 4,0 à 4,5) alors que les vitesses vont
// de 1 à 5 fois — la vitesse écraserait tout. Les rangs mettent les deux critères à égalité, quelle que soit
// leur échelle. À égalité de rang moyen, la meilleure note passe devant.
// Note = note sur les tests communs (socle) ; un modèle au socle complet passe toujours devant un incomplet
const byScore = (a, b) =>
  socleOf(b).complete - socleOf(a).complete || socleOf(b).score - socleOf(a).score || b.avg_tokens_per_sec - a.avg_tokens_per_sec
const bySpeed = (a, b) => b.avg_tokens_per_sec - a.avg_tokens_per_sec || socleOf(b).score - socleOf(a).score
function byCompromise(models) {
  const rank = (cmp) => new Map([...models].sort(cmp).map((m, i) => [m.model, i + 1]))
  const rs = rank(byScore)
  const rv = rank(bySpeed)
  const avg = (m) => (rs.get(m.model) + rv.get(m.model)) / 2
  return [...models].sort((a, b) => avg(a) - avg(b) || byScore(a, b))
}

const sortOptions = [
  { id: 'score', label: 'Note', title: 'Meilleure note moyenne en premier (à égalité : le plus rapide)' },
  { id: 'speed', label: 'Vitesse', title: 'Plus rapide en premier (tok/s moyen ; à égalité : la meilleure note)' },
  { id: 'compromise', label: 'Compromis', title: 'Meilleur classement moyen entre note et vitesse' },
]
const sortBy = ref('score')
const sortedComparison = computed(() => {
  const list = filteredComparison.value
  if (sortBy.value === 'compromise') return byCompromise(list)
  return [...list].sort(sortBy.value === 'speed' ? bySpeed : byScore)
})

// Records : parmi les modèles INSTALLÉS (comme les suggestions) du fournisseur choisi, au socle complet — sinon un
// modèle noté sur 3 tests faciles, ou un petit modèle spécialisé (autocomplétion…), raflerait la meilleure note ou
// la vitesse sans être comparable aux autres.
const highlightPool = computed(() =>
  comparison.value.filter((m) => isInstalled(m.model) && matchesProvider(m) && socleOf(m).complete))
// Service en ligne (backend.cloud) : sa vitesse dépend du réseau et de la charge du service, pas de cette machine —
// il concourt pour la note, pas pour la vitesse ni le compromis.
const isCloud = (m) => !!m.backend?.cloud
const highlights = computed(() => {
  const pool = highlightPool.value
  const local = pool.filter((m) => !isCloud(m))
  if (pool.length < 2) return []
  const scope = (n) => `parmi ${n} modèles installés${providerFilter.value ? ` (${providerFilter.value})` : ''} ayant passé tous les tests communs`
  const localScope = `${scope(local.length)}${local.length < pool.length ? ', services en ligne exclus' : ''}`
  return [
    { id: 'score', label: 'Meilleure note', icon: TrophyIcon, accent: 'border-l-bc-orange', model: [...pool].sort(byScore)[0], title: `Meilleure note moyenne, ${scope(pool.length)}` },
    ...(local.length ? [
      { id: 'speed', label: 'Le plus rapide', icon: BoltIcon, accent: 'border-l-bc-info', model: [...local].sort(bySpeed)[0], title: `Plus de tok/s en moyenne, ${localScope}` },
      { id: 'compromise', label: 'Meilleur compromis note / vitesse', icon: ScaleIcon, accent: 'border-l-bc-orange-light', model: byCompromise(local)[0], title: `Meilleur classement moyen entre note et vitesse, ${localScope}` },
    ] : []),
  ]
})

async function removeModelFromComparison(model) {
  if (!confirm(`Retirer « ${model} » du comparatif ?`)) return
  deletingModel.value = model
  comparisonError.value = ''
  try {
    await $fetch(`/api/benchmark/comparison/${encodeURIComponent(model)}`, { method: 'DELETE' })
    if (viewingTestsModel.value === model) viewingTestsModel.value = null
    await loadComparison()
  } catch (e) {
    comparisonError.value = e.data?.statusMessage ?? 'Erreur lors de la suppression du modèle'
  } finally {
    deletingModel.value = null
  }
}



function scoreBarBg(score) {
  const map = { 1: 'bg-bc-danger', 2: 'bg-bc-orange', 3: 'bg-bc-warning', 4: 'bg-bc-green', 5: 'bg-bc-green-dark' }
  return map[Math.round(score)] ?? 'bg-bc-border'
}

const maxTokensPerSec = computed(() => Math.max(1, ...comparison.value.map((m) => m.avg_tokens_per_sec)))
function tokensBarWidth(tps) {
  return Math.min(100, (tps / maxTokensPerSec.value) * 100)
}

// Pour chaque modèle du comparatif, regroupe ses tests par capacité (via
// categoryCapability) et calcule le score/tok-s moyen par groupe — même
// principe que le regroupement de sélection des tests dans BenchmarkRunner,
// mais appliqué aux résultats plutôt qu'au manifest.
// `subcategory` : ne garder que les tests de cette catégorie (ex. « rag ») dans sa capacité.
// Tests en erreur exclus, comme dans la note globale du modèle (mesures manquantes, pas des 0/5).
// Même règle des tests communs que la note globale, groupe par groupe : tests de référence du groupe (calculés sur
// tout le comparatif), modèles au groupe complet classés devant les incomplets.
function breakdown(subcategory = null) {
  const inGroup = (id) => (t) => (categoryCapability[t.category] ?? 'other') === id && (!subcategory || t.category === subcategory)
  return [...capabilityOrder, 'other']
    .map((id) => {
      const ref = referenceTests(comparison.value, inGroup(id))
      const entries = filteredComparison.value
        .map((m) => ({ model: m.model, ...statsOn(m, ref) }))
        .filter((e) => e.n > 0)
        .map((e) => ({ model: e.model, avgScore: e.score, avgTokensPerSec: e.tps, testCount: e.n, complete: e.complete }))
      return { id, ref, entries }
    })
    .filter((g) => g.entries.length)
    .map(({ id, ref, entries }) => ({
      id,
      subcategory,
      label: subcategory ? categoryLabels[subcategory] ?? subcategory : capabilityGroupLabels[id] ?? id,
      refCount: ref.size,
      entries: [...entries].sort(byGroupRank).map((e, i) => ({ ...e, rank: i + 1 })),
    }))
}
// Classement PROPRE à chaque capacité : par note dans cette capacité (et non par note globale, qui plaçait par
// ex. un modèle à 3,7/5 en raisonnement devant un autre à 4,0/5), puis à égalité par vitesse. Les notes sont
// comparées arrondies au dixième, comme elles sont affichées : deux modèles affichés « 4.0/5 » sont départagés
// par leur vitesse, pas par une différence invisible. Groupe complet d'abord.
const byGroupRank = (a, b) =>
  b.complete - a.complete || Math.round(b.avgScore * 10) - Math.round(a.avgScore * 10) || b.avgTokensPerSec - a.avgTokensPerSec

const capabilityBreakdown = computed(() => breakdown())

const allCapabilityGroups = computed(() => capabilityBreakdown.value.map((g) => g.id))

// sous-catégories présentes dans les résultats pour la capacité choisie, dans l'ordre de la banque de tests
const subcategories = computed(() => {
  if (!capabilityFilter.value) return []
  const present = new Set(
    filteredComparison.value.flatMap((m) => m.tests)
      .filter((t) => !t.error && (categoryCapability[t.category] ?? 'other') === capabilityFilter.value)
      .map((t) => t.category),
  )
  return [...knownCategories.filter((c) => present.has(c)), ...[...present].filter((c) => !knownCategories.includes(c))]
})

const filteredCapabilityBreakdown = computed(() => {
  if (!capabilityFilter.value) return capabilityBreakdown.value
  const groups = subcategoryFilter.value ? breakdown(subcategoryFilter.value) : capabilityBreakdown.value
  return groups.filter((g) => g.id === capabilityFilter.value)
})

// --- Présentation des cartes (aucune donnée nouvelle : tout est tiré de comparison / breakdown)

// Étiquettes de la carte d'un modèle (vue Globale) : une par catégorie de test passée, avec sa note moyenne —
// les forces et les trous se voient sans ouvrir le détail. Tests en erreur exclus, comme dans la note globale.
// Ordre de la banque de tests, catégories inconnues à la fin.
const categoryChips = computed(() => {
  const out = {}
  for (const m of filteredComparison.value) {
    const byCat = {}
    for (const t of m.tests) {
      if (t.error) continue
      ;(byCat[t.category] ??= []).push(t.score)
    }
    const present = Object.keys(byCat)
    const ordered = [...knownCategories.filter((c) => present.includes(c)), ...present.filter((c) => !knownCategories.includes(c))]
    out[m.model] = ordered.map((id) => ({
      id,
      // catégorie hors socle (outils, réflexion, vision) : affichée à part, ne compte pas dans la note
      apart: !requiredCapabilities(id).every((cap) => cap === 'completion'),
      label: categoryLabels[id] ?? id,
      count: byCat[id].length,
      score: byCat[id].reduce((a, b) => a + b, 0) / byCat[id].length,
    })).sort((a, b) => a.apart - b.apart) // tri stable : socle d'abord, dans l'ordre de la banque
  }
  return out
})

// --- Tests de réflexion : les deux passages (think_compare, run_thinking_test() dans benchmark.py)
// La note vient du passage AVEC réflexion ; le passage SANS dit ce qu'elle apporte (réponses justes sans elle) et
// ce qu'elle coûte (temps). Deux cas que la note ne montre pas : le modèle ne réfléchit pas vraiment (aucun
// caractère de réflexion avec `think: true`), ou ne sait pas couper sa réflexion (il réfléchit avec `think: false`
// — vu sur qwen3:4b) : le passage « sans » ne compare alors rien.
const thinkStats = computed(() => {
  const out = {}
  for (const m of filteredComparison.value) {
    const tc = m.tests.filter((t) => !t.error && t.category === 'thinking' && t.think_compare).map((t) => t.think_compare)
    if (!tc.length) continue
    const both = tc.filter((c) => !c.without?.error && c.with?.elapsed_sec && c.without?.elapsed_sec)
    const sum = (xs, f) => xs.reduce((s, c) => s + f(c), 0)
    out[m.model] = {
      total: tc.length,
      withOk: tc.filter((c) => c.with?.correct).length,
      withoutOk: tc.filter((c) => c.without?.correct).length,
      withoutErr: tc.filter((c) => c.without?.error).length,
      // durée totale avec / sans, sur les tests où les deux passages ont abouti
      timeRatio: both.length ? sum(both, (c) => c.with.elapsed_sec) / sum(both, (c) => c.without.elapsed_sec) : null,
      noThinking: tc.every((c) => !c.with?.thinking_chars),
      cannotStop: tc.filter((c) => c.without?.thinking_chars > 0).length,
      // passage avec réflexion sans réponse : coupé par le plafond de durée, ou limite de tokens atteinte en réfléchissant
      cutOff: tc.filter((c) => !c.with?.correct && (c.with?.timed_out || c.with?.endless)).length,
      limitSec: tc.find((c) => c.time_limit_sec)?.time_limit_sec ?? null,
    }
  }
  return out
})
const fmtRatio = (r) => (r >= 1 ? `×${r.toFixed(1)}` : `÷${(1 / r).toFixed(1)}`)
function thinkText(model) {
  const s = thinkStats.value[model]
  if (s.noThinking) return 'ne réfléchit pas vraiment (aucune réflexion émise)'
  if (s.cannotStop > s.total / 2) return `ne sait pas couper sa réflexion · ${s.withOk}/${s.total} justes`
  const time = s.timeRatio ? ` · temps ${fmtRatio(s.timeRatio)} avec` : ''
  const cut = s.cutOff ? ` · ${s.cutOff} sans réponse (trop long)` : ''
  return `${s.withOk}/${s.total} justes avec réflexion, ${s.withoutOk}/${s.total} sans${time}${cut}`
}
function thinkTitle(model) {
  const s = thinkStats.value[model]
  const parts = [`Avec réflexion : ${s.withOk}/${s.total} justes`, `sans : ${s.withoutOk}/${s.total}${s.withoutErr ? ` (${s.withoutErr} en erreur)` : ''}`]
  if (s.timeRatio) parts.push(`durée totale avec / sans : ${fmtRatio(s.timeRatio)}`)
  if (s.cutOff) {
    const limit = s.limitSec ? `${Math.round(s.limitSec / 60)} min` : 'durée'
    parts.push(`${s.cutOff} passage${s.cutOff > 1 ? 's' : ''} avec réflexion sans réponse : plafond de ${limit} ou limite de tokens atteint en réfléchissant — un échec sur cette machine, pas forcément une erreur de raisonnement`)
  }
  if (s.cannotStop) parts.push(`réfléchit encore sans réflexion sur ${s.cannotStop} test${s.cannotStop > 1 ? 's' : ''} (ne coupe pas sa réflexion)`)
  if (s.noThinking) parts.push('aucun caractère de réflexion même avec la réflexion activée')
  return parts.join(' · ')
}

// Ce que mesure chaque capacité : la « phrase » de sa carte
const capabilityDescriptions = {
  completion: 'Répond, code et raisonne en texte simple.',
  tools: 'Choisit le bon outil et remplit ses arguments.',
  thinking: 'Réfléchit avant de répondre : réponse vérifiée exactement.',
  vision: 'Lit des images : captures, formulaires, factures.',
  embedding: 'Transforme un texte en vecteur pour la recherche.',
  insert: 'Complète du code au milieu d\'un fichier (FIM).',
  other: '',
}

// Accent d'identité de chaque capacité (liseré gauche, icône, titre) : orange, orange clair ou teal seulement —
// vert, ambre et rouge codent la qualité d'une note (scoreColorClass / scoreBarBg), une carte verte passerait
// pour « bonne ». Les titres prennent la teinte claire (orange-light) : l'orange plein manque de contraste en
// texte sur fond sombre. Classes écrites en entier pour que Tailwind les trouve.
const ACCENTS = {
  orange: { border: 'border-l-bc-orange', icon: 'text-bc-orange', title: 'text-bc-orange-light' },
  light: { border: 'border-l-bc-orange-light', icon: 'text-bc-orange-light', title: 'text-bc-orange-light' },
  info: { border: 'border-l-bc-info', icon: 'text-bc-info', title: 'text-bc-info' },
  neutral: { border: 'border-l-bc-border', icon: 'text-bc-text-secondary', title: 'text-bc-text-primary' },
}
const capabilityAccents = {
  completion: ACCENTS.orange,
  tools: ACCENTS.info,
  thinking: ACCENTS.light,
  vision: ACCENTS.info,
  embedding: ACCENTS.light,
  insert: ACCENTS.orange,
}
const accentOf = (id) => capabilityAccents[id] ?? ACCENTS.neutral

function testCountTitle(entry, group) {
  const base = `${entry.testCount} des ${group.refCount} tests communs du groupe`
  return entry.complete ? base : `${base} — incomplet : classé après les modèles qui les ont tous passés`
}

// Groupes dont la suite du classement (rang 4+) est dépliée. Clé = capacité + sous-catégorie : déplier
// « Completion » ne déplie pas « Completion · RAG ».
const groupKey = (group) => `${group.id}:${group.subcategory ?? ''}`
const expandedGroups = ref(new Set())
function toggleGroup(group) {
  const key = groupKey(group)
  // ref() rend le Set réactif : add/delete sur place suffisent à relancer le rendu
  if (expandedGroups.value.has(key)) expandedGroups.value.delete(key)
  else expandedGroups.value.add(key)
}
</script>
