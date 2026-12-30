<template>
  <Modal size="xl" @close="showResultsModal = false">
    <template #header>Résultats du benchmark</template>

    <div class="flex items-center gap-3 mb-3 flex-wrap">
      <button
        v-if="running"
        @click="pauseBenchmark"
        :disabled="pausing"
        title="Arrête le run en notant les tests restants, à reprendre plus tard (même après un redémarrage). Le test en cours est perdu et sera repassé."
        class="px-3 py-1.5 text-sm rounded-bc bg-bc-surface-alt text-bc-text-primary border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 disabled:shadow-none disabled:text-bc-text-muted disabled:cursor-not-allowed cursor-pointer"
      >
        {{ pausing ? 'Mise en pause…' : modelOrder.length > 1 ? 'Tout mettre en pause' : 'Mettre en pause' }}
      </button>
      <button
        v-if="running"
        :disabled="pausing"
        @click="cancelBenchmark"
        class="px-3 py-1.5 text-sm rounded-bc bg-bc-danger text-bc-paper border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 cursor-pointer"
      >
        {{ modelOrder.length > 1 ? 'Tout annuler' : 'Annuler' }}
      </button>
      <span v-if="running" class="text-sm text-bc-text-secondary">
        <template v-if="judgeOnly">Notation des réponses enregistrées…</template>
        <template v-else>Benchmark en cours… ({{ globalProgressPercent }}% — {{ modelsDoneCount }}/{{ modelOrder.length }} modèles)</template>
        <template v-if="runWallSec != null">
          — depuis <span class="font-mono text-bc-text-primary" :title="wallTitle">{{ formatClock(runWallSec) }}</span>
        </template>
        <span v-if="remainingSec != null" :title="estimateTitle">
          — <template v-if="remainingSec < 60">bientôt fini</template>
          <template v-else>reste <span class="font-mono text-bc-text-primary">{{ formatRemaining(remainingSec) }}</span> (fin vers {{ formatTimeOfDay(expectedEndAt) }})</template>
        </span>
      </span>
      <span v-else-if="pausedRun" class="text-sm text-bc-text-secondary">
        <span class="font-semibold text-bc-warning">En pause</span> —
        {{ formatPausedLeft(pausedRun) }}.
        Les tests déjà passés sont enregistrés.
      </span>
      <span v-else-if="modelOrder.length" class="text-sm text-bc-text-secondary">
        <template v-if="runWallSec != null">
          Terminé en <span class="font-mono" :title="wallTitle">{{ formatClock(runWallSec) }}</span>
          (dont {{ formatDuration(totalElapsedSec) }} de génération)
        </template>
        <template v-else>Terminé en {{ formatDuration(totalElapsedSec) }}</template>
      </span>
      <button
        v-if="!running && pausedRun"
        @click="resumeBenchmark"
        class="ml-auto px-3 py-1.5 text-sm rounded-bc bg-bc-green text-bc-ink border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 cursor-pointer"
      >
        Reprendre
      </button>
      <button
        v-if="!running && (modelOrder.length || judgeOnly)"
        @click="resetRun"
        :class="pausedRun ? '' : 'ml-auto'"
        class="px-3 py-1.5 text-sm rounded-bc bg-bc-orange text-bc-ink border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 cursor-pointer"
      >
        OK
      </button>
    </div>

    <div v-if="errorMessage" class="mb-3 flex flex-wrap items-center gap-2 rounded-bc border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">
      <p class="flex-1">{{ errorMessage }}</p>
      <button
        v-if="blockedByOtherRun"
        @click="stopBenchmark"
        class="shrink-0 px-3 py-1.5 text-sm rounded-bc bg-bc-danger text-bc-paper border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 cursor-pointer"
      >
        Arrêter le benchmark en cours
      </button>
    </div>

    <!-- Le juge note les réponses d'un modèle après tous ses tests -->
    <p v-if="judging" class="mb-3 flex flex-wrap items-center gap-x-2 rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2 text-sm text-bc-text-secondary" role="status">
      <ScaleIcon class="h-4 w-4 shrink-0 text-bc-orange-light" />
      <span>Notation{{ judging.model ? '' : ' de réponses enregistrées' }} : <span class="font-mono text-bc-text-primary">{{ judging.done }} / {{ judging.count }}</span></span>
      <span class="min-w-0 break-all font-mono text-xs">{{ judging.judge }}</span>
    </p>

    <p v-if="modelOrder.length === 0 && !judgeOnly" class="text-sm text-bc-text-secondary">En attente des premiers résultats…</p>
    <p v-else-if="modelOrder.length === 0" class="text-sm text-bc-text-secondary">{{ running ? 'Les notes arrivent dans le run enregistré, une par une.' : judgeFinished ? 'Notation terminée : le run et le comparatif sont à jour.' : 'Notation interrompue : les notes déjà données sont enregistrées, les autres restent à faire (onglet Runs).' }}</p>

    <div v-else class="max-h-[65vh] overflow-y-auto space-y-2 pr-1">
      <details
        v-for="model in modelOrder"
        :key="model"
        class="group rounded-bc border-2 border-bc-border-strong bg-bc-surface"
        :open="expandedModels.has(model)"
        @toggle="onToggleModel(model, $event)"
      >
        <summary class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 cursor-pointer select-none">
          <span class="flex min-w-0 items-center gap-1.5">
            <ChevronDownIcon class="w-4 h-4 text-bc-text-muted shrink-0 transition-transform group-open:rotate-180" />
            <span class="min-w-0 break-all font-mono font-medium text-bc-text-primary">{{ model }}</span>
          </span>
          <span v-if="results[model].status === 'running'" class="text-xs font-mono text-bc-orange">
            {{ results[model].tests.length }} / {{ results[model].testCount }} tests… ({{ modelProgressPercent(model) }}%)
            · <span :title="wallTitle">{{ formatClock(modelWallSec(model)) }}</span>
            <span class="text-bc-text-secondary" title="Le juge passe une fois tous les tests du modèle terminés">
              <template v-if="judging?.model === model">&nbsp;(notation)</template>
              <template v-else-if="running">&nbsp;(test en cours : {{ formatClock(currentTestSec(model)) }})</template>
            </span>
            <span v-if="remaining?.perModel[model] != null" class="text-bc-text-secondary" :title="estimateTitle">
              · reste {{ formatRemaining(remaining.perModel[model]) }}
            </span>
          </span>
          <span v-else-if="results[model].status === 'done'" class="text-sm">
            <span :class="scoreColorClass(results[model].avgScore)" class="font-mono font-medium">
              {{ results[model].avgScore }}/5 — {{ results[model].verdict }}
            </span>
            <span class="text-bc-text-secondary font-mono">
              (<template v-if="formatLatency(results[model].tests)"><span title="TTFT : temps avant le premier token, hors chargement (test qui a chargé le modèle écarté, médiane des autres). Chargement : temps de mise en mémoire du modèle, payé au premier test.">{{ formatLatency(results[model].tests) }}</span> · </template>{{ results[model].avgTokensPerSec }} tok/s, <span :title="modelWallSec(model) != null ? `${formatDuration(modelElapsedSec(model))} de génération, le reste : chargement du modèle et juge` : 'Somme des durées de génération'">{{ modelWallSec(model) != null ? formatClock(modelWallSec(model)) : formatDuration(modelElapsedSec(model)) }}</span><template v-if="results[model].skipped?.length">, {{ results[model].skipped.length }} ignoré{{ results[model].skipped.length > 1 ? 's' : '' }} : capacité absente</template>)
            </span>
          </span>
          <span v-else-if="results[model].status === 'stopped'" class="text-sm text-bc-text-secondary">
            <span :class="results[model].stopAction === 'error' ? 'text-bc-danger' : results[model].stopAction === 'pause' ? 'text-bc-warning' : ''" class="font-semibold">{{ stoppedLabel(results[model]) }}</span>
            <span class="font-mono text-xs"> · {{ results[model].tests.length }} / {{ results[model].testCount }} tests passés</span>
            <span v-if="results[model].avgScore != null" :class="scoreColorClass(results[model].avgScore)" class="font-mono font-medium">
              · {{ results[model].avgScore }}/5 — {{ results[model].verdict }}
            </span>
          </span>
          <span v-else class="text-xs text-bc-text-secondary">
            en attente<span v-if="remaining?.perModel[model] != null" class="font-mono" :title="estimateTitle"> · {{ formatRemaining(remaining.perModel[model]) }}</span>
          </span>
          <!-- Arrêter ce modèle seul. Le clic est arrêté sur le groupe : il ne doit pas plier / déplier la ligne -->
          <span v-if="running && modelOrder.length > 1 && ['pending', 'running'].includes(results[model].status)" class="ml-auto flex shrink-0 items-center gap-2" @click.prevent.stop>
            <button
              v-if="results[model].status === 'running'"
              type="button"
              :disabled="pausing || !!results[model].stopping"
              :aria-label="`${results[model].stopping === 'pause' ? 'Mise en pause…' : 'Pause'} : ${model}`"
              title="Note les tests restants de ce modèle, à reprendre plus tard ; le benchmark passe au modèle suivant. Le test en cours sera repassé."
              class="px-2.5 py-1 text-xs rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer bg-bc-surface-alt text-bc-text-primary"
              @click="stopModel(model, 'pause')"
            >
              {{ results[model].stopping === 'pause' ? 'Mise en pause…' : 'Pause' }}
            </button>
            <button
              type="button"
              :disabled="pausing || !!results[model].stopping"
              :aria-label="`${cancelLabel(results[model])} : ${model}`"
              :title="results[model].status === 'running'
                ? 'Passe au modèle suivant : les tests déjà passés sont gardés, les tests restants abandonnés.'
                : 'Retire ce modèle du benchmark : il ne sera pas testé, les autres continuent.'"
              class="px-2.5 py-1 text-xs rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-transform duration-75 disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
              :class="results[model].status === 'running' ? 'bg-bc-danger text-bc-paper' : 'bg-bc-surface-alt text-bc-text-primary'"
              @click="stopModel(model, 'cancel')"
            >
              {{ cancelLabel(results[model]) }}
            </button>
          </span>
        </summary>
        <div class="border-t border-bc-border px-3 pb-3">
          <div v-if="results[model].status === 'running'" class="h-1.5 w-full rounded-full bg-bc-surface-alt border border-bc-border overflow-hidden my-2">
            <div
              class="h-full rounded-full bg-bc-orange transition-all duration-300 ease-out"
              :style="{ width: modelProgressPercent(model) + '%' }"
            />
          </div>
          <table class="w-full text-xs text-bc-text-secondary border-collapse mt-2">
            <tbody>
              <tr v-for="test in results[model].tests" :key="`${test.test_id}@${test.options?.seed}`" class="border-t border-bc-border/60">
                <td class="py-1 pr-3 text-bc-text-secondary whitespace-nowrap">{{ test.label }}<span v-if="repeated(results[model].tests, test)" class="ml-1 font-mono text-bc-text-secondary">· seed {{ test.options?.seed }}</span></td>
                <td v-if="test.judge_pending" class="py-1 pr-3 whitespace-nowrap font-mono text-bc-text-secondary">à noter</td>
                <td v-else class="py-1 pr-3 whitespace-nowrap font-mono" :class="scoreColorClass(test.score)">
                  {{ '★'.repeat(test.score) }}{{ '☆'.repeat(5 - test.score) }}
                </td>
                <td class="py-1 pr-3 text-bc-text-secondary font-mono whitespace-nowrap">{{ test.tokens_per_sec }} tok/s</td>
                <td class="py-1 pr-3 text-bc-text-secondary font-mono whitespace-nowrap" :title="ttftTooltip(test)">TTFT {{ formatSeconds(test.ttft_sec) }}</td>
                <td class="py-1 pr-3 text-bc-text-secondary font-mono whitespace-nowrap">{{ formatDuration(test.elapsed_sec) }}</td>
                <td class="py-1 text-bc-text-secondary max-w-md truncate" :title="test.weaknesses">{{ test.weaknesses }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </div>
  </Modal>
</template>

<script setup>
import { ChevronDownIcon, ScaleIcon } from '@heroicons/vue/24/outline'
import Modal from '~/components/Modal.vue'

const {
  running,
  errorMessage,
  results,
  modelOrder,
  expandedModels,
  judging,
  judgeOnly,
  judgeFinished,
  showResultsModal,
  onToggleModel,
  modelProgressPercent,
  modelElapsedSec,
  totalElapsedSec,
  runWallSec,
  remaining,
  remainingSec,
  expectedEndAt,
  stopModel,
  modelWallSec,
  currentTestSec,
  modelsDoneCount,
  globalProgressPercent,
  cancelBenchmark,
  stopBenchmark,
  blockedByOtherRun,
  resetRun,
  pausedRun,
  pausing,
  pauseBenchmark,
  resumeBenchmark,
} = useBenchmarkRun()

const { scoreColorClass, formatDuration, formatRemaining, formatTimeOfDay, formatSeconds, ttftTooltip, formatLatency, formatClock, repeated, formatPausedLeft } = useBenchmarkFormat()

const wallTitle = 'Temps réel écoulé : génération, chargement du modèle et passages du juge compris'

const estimateTitle = computed(() => remaining.value?.approx
  ? "Estimation grossière : certains modèles n'ont jamais été testés, leur durée est celle des autres modèles sur les mêmes tests"
  : "Estimation d'après les durées du comparatif, corrigée par la vitesse réelle de ce run")

const cancelLabel = (entry) => entry.stopping === 'cancel' ? 'Arrêt…' : entry.status === 'running' ? 'Annuler' : 'Retirer'

function stoppedLabel(entry) {
  if (entry.stopAction === 'error') return 'introuvable'
  if (entry.stopAction === 'pause') return 'en pause'
  return entry.tests.length ? 'annulé' : 'retiré'
}
</script>
