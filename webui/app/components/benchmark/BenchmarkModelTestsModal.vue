<template>
  <Modal size="xl" @close="emit('close')">
    <template #header>{{ model }} — détail des tests</template>

    <div class="flex items-center gap-2 mb-3 text-sm">
      <span :class="scoreColorClass(avgScore)" class="font-medium">{{ avgScore }}/5 — {{ verdict }}</span>
      <span class="text-bc-text-secondary font-mono">(<template v-if="formatLatency(tests)"><span title="TTFT : temps avant le premier token, hors chargement (test qui a chargé le modèle écarté, médiane des autres). Chargement : temps de mise en mémoire du modèle, payé au premier test.">{{ formatLatency(tests) }}</span> · </template>{{ avgTokensPerSec }} tok/s, {{ tests.length }} test{{ tests.length > 1 ? 's' : '' }})</span>
    </div>

    <div class="max-h-[70vh] overflow-y-auto">
      <table class="w-full text-xs text-bc-text-secondary border-collapse">
        <tbody>
          <tr v-for="test in tests" :key="test.test_id" class="border-t border-bc-border/60">
            <td class="py-1.5 pr-3 text-bc-text-secondary whitespace-nowrap">{{ test.label }}</td>
            <td class="py-1.5 pr-3 whitespace-nowrap font-mono" :class="scoreColorClass(test.score)" :title="samplesTitle(test)">
              {{ '★'.repeat(Math.round(test.score)) }}{{ '☆'.repeat(5 - Math.round(test.score)) }}
              <span v-if="test.samples" class="ml-1 text-bc-text-secondary">{{ test.samples.map((s) => s.score).join(' · ') }}</span>
            </td>
            <td class="py-1.5 pr-3 font-mono whitespace-nowrap" :class="slowPower(test.power) ? 'text-bc-warning' : 'text-bc-text-secondary'" :title="speedTooltip(test)">{{ test.tokens_per_sec }} tok/s</td>
            <td class="py-1.5 pr-3 text-bc-text-secondary font-mono whitespace-nowrap" :title="ttftTooltip(test)">TTFT {{ formatSeconds(test.ttft_sec) }}</td>
            <td class="py-1.5 pr-3 text-bc-text-secondary font-mono whitespace-nowrap">{{ formatDuration(test.elapsed_sec) }}</td>
            <td class="py-1.5 text-bc-text-secondary max-w-md truncate" :title="test.weaknesses">{{ test.weaknesses }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </Modal>
</template>

<script setup>
import Modal from '~/components/Modal.vue'

defineProps({
  model: { type: String, required: true },
  tests: { type: Array, required: true },
  avgScore: { type: Number, required: true },
  avgTokensPerSec: { type: Number, required: true },
  verdict: { type: String, required: true },
})
const emit = defineEmits(['close'])

const { scoreColorClass, formatDuration, formatRunOptions, formatSeconds, ttftTooltip, formatLatency, slowPower, speedTooltip, samplesTitle } = useBenchmarkFormat()
</script>
