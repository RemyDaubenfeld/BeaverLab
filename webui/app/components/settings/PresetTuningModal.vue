<template>
  <!-- Réglage automatique d'un preset MoE : l'état est dans usePresetTuning.js, cette fenêtre ne fait que l'afficher
       (la fermer n'arrête rien) -->
  <Modal size="lg" @close="close">
    <template #header>Réglage automatique — <span class="font-mono normal-case tracking-normal">{{ preset }}</span></template>

    <!-- avant le lancement (ou réglage d'un autre preset gardé en mémoire) -->
    <template v-if="!mine">
      <div class="space-y-2 text-sm text-bc-text-primary">
        <p>
          Cherche par des essais réels le couple <span class="font-mono">n-cpu-moe</span> / <span class="font-mono">ubatch-size</span>
          le plus rapide qui tient dans la carte graphique, en laissant un peu de VRAM libre. « Rapide » = durée d'une requête type : 2 000 tokens lus, 500 générés.
        </p>
        <p>Durée : 10 à 30 minutes. Pendant ce temps, le chat et le benchmark sont indisponibles et les modèles chargés sont déchargés.</p>
        <p>Rien n'est écrit dans <span class="font-mono">models.ini</span> avant « Appliquer au preset ».</p>
      </div>
      <button type="button" class="mt-4" :class="primaryButton" :disabled="running" @click="launch">Lancer</button>
    </template>

    <template v-else>
      <!-- pendant -->
      <div v-if="running" class="mb-3 rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 text-sm">
            <p v-if="currentTrial">
              {{ currentTrial.full ? 'Vérification finale' : 'Essai en cours' }} :
              <span class="font-mono">n-cpu-moe {{ currentTrial.cpuMoe }} · ubatch-size {{ currentTrial.ubatch }}</span>
              <span class="ml-2 font-mono text-bc-text-secondary">{{ formatClock(trialSec) }}</span>
            </p>
            <p v-else class="text-bc-text-secondary">Préparation…</p>
            <p v-if="currentTrial?.full" class="text-xs text-bc-text-secondary">Avec un contexte plein : peut durer plusieurs minutes.</p>
            <p class="text-xs text-bc-text-secondary">Durée totale : <span class="font-mono">{{ formatClock(elapsedSec) }}</span></p>
          </div>
          <button type="button" :class="dangerButton" @click="stop">Arrêter</button>
        </div>
        <p class="mt-2 text-xs text-bc-text-secondary">
          Fermer cette fenêtre ou changer de page n'arrête pas le réglage. Recharger la page l'arrête.
        </p>
      </div>

      <!-- à la fin -->
      <div v-else class="mb-3 space-y-2 text-sm" role="status">
        <p v-if="error" class="text-bc-danger">{{ error }}</p>
        <p v-else-if="stopped">Réglage arrêté après {{ formatClock(elapsedSec) }}. Rien n'a été écrit.</p>
        <p v-else-if="!best">Aucun essai ne tient avec {{ marginMib }} Mio de VRAM libres. Le preset n'est pas modifié.</p>
        <p v-else-if="result.keepCurrent">
          Les réglages actuels sont déjà bons : l'écart avec le meilleur essai est dans le bruit de mesure. Rien à changer.
        </p>
        <template v-else>
          <p>
            Meilleur essai : <span class="font-mono">n-cpu-moe {{ best.cpuMoe }} · ubatch-size {{ best.ubatch }}</span>
          </p>
          <!-- même couple que le preset : seuls batch-size et parallel, fixés pendant les essais, seraient ajoutés -->
          <p v-if="sameTrial(best, info?.current)" class="text-xs text-bc-text-secondary">
            Mêmes valeurs qu'actuellement. « Appliquer » ajoute les réglages utilisés pendant les essais
            (<span class="font-mono">parallel = 1</span>, <span class="font-mono">batch-size</span>), sans lesquels la vitesse et la VRAM peuvent différer.
          </p>
          <p v-else-if="!current?.ok" class="text-xs text-bc-text-secondary">Pas de comparaison possible : l'essai des réglages actuels a échoué.</p>
          <template v-else>
            <ul class="text-xs text-bc-text-secondary">
              <li>Génération : <span class="font-mono text-bc-text-primary">{{ gain(current.gen, best.gen) }}</span></li>
              <li>Lecture du prompt : <span class="font-mono text-bc-text-primary">{{ gain(current.read, best.read) }}</span></li>
            </ul>
            <!-- explique un « meilleur » parfois plus lent que l'actuel -->
            <p v-if="!hasMargin(current)" class="text-xs text-bc-text-secondary">Les réglages actuels ne laissent pas {{ marginMib }} Mio de VRAM libres.</p>
          </template>
          <p v-if="applied" class="text-bc-green">
            Écrit dans models.ini. Redémarrer llama-server pour l'utiliser (bouton au-dessus des presets).
          </p>
          <p v-if="applyError" class="text-bc-danger">{{ applyError }}</p>
        </template>

        <div class="flex flex-wrap gap-3 pt-1">
          <button v-if="best && !result.keepCurrent && !applied" type="button" :class="primaryButton" :disabled="applying" @click="applyBest">
            {{ applying ? 'Écriture…' : 'Appliquer au preset' }}
          </button>
          <button v-if="!applied" type="button" :class="secondaryButton" :disabled="applying" @click="launch">Relancer</button>
        </div>
      </div>

      <div v-if="trials.length" class="overflow-x-auto rounded-bc border border-bc-border">
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="text-left text-xs text-bc-text-secondary border-b border-bc-border">
              <th class="py-1.5 px-3 font-medium font-mono">n-cpu-moe</th>
              <th class="py-1.5 px-3 font-medium font-mono">ubatch-size</th>
              <th class="py-1.5 px-3 font-medium">Génération (tok/s)</th>
              <th class="py-1.5 px-3 font-medium">Lecture du prompt (tok/s)</th>
              <th class="py-1.5 px-3 font-medium">VRAM libre (Mio)</th>
              <th class="py-1.5 px-3 font-medium">Résultat</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="t in trials"
              :key="`${t.cpuMoe}-${t.ubatch}`"
              class="border-b border-bc-border last:border-b-0 align-top font-mono text-xs text-bc-text-primary"
              :class="sameTrial(t, best) && 'bg-bc-green-tint'"
            >
              <td class="py-1.5 px-3">{{ t.cpuMoe }}</td>
              <td class="py-1.5 px-3">{{ t.ubatch }}</td>
              <td class="py-1.5 px-3">{{ speed(t.gen) }}</td>
              <td class="py-1.5 px-3">{{ speed(t.read) }}</td>
              <td class="py-1.5 px-3">{{ t.freeMib ?? '—' }}</td>
              <td class="py-1.5 px-3 font-body">
                <span v-if="sameTrial(t, best)" class="mr-1.5 inline-block rounded-md border border-bc-green-dark px-1.5 font-mono text-bc-green">meilleur</span>
                <span v-if="sameTrial(t, info?.current)" class="mr-1.5 inline-block rounded-md border border-bc-border px-1.5 font-mono text-bc-text-secondary">actuel</span>
                <span v-if="!t.ok" class="text-bc-danger break-words">Échec : {{ t.error ?? 'raison inconnue' }}</span>
                <span v-else-if="t.freeMib == null" class="text-bc-warning">VRAM non mesurée</span>
                <span v-else-if="!hasMargin(t)" class="text-bc-warning">VRAM trop juste</span>
                <span v-else>Tient</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </Modal>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  providerId: { type: String, required: true },
  preset: { type: String, required: true }, // nom du preset
})
const emit = defineEmits(['close', 'applied']) // applied : models.ini a changé, l'onglet doit le relire

const {
  running, info, trials, currentTrial, result, stopped, error, applying, applied, applyError,
  elapsedSec, trialSec, sameTrial, isTarget, start, stop, apply, reset,
} = usePresetTuning()
const { formatClock } = useBenchmarkFormat()

const mine = computed(() => isTarget(props.providerId, props.preset))
const best = computed(() => result.value?.best ?? null)
const current = computed(() => trials.value.find((t) => sameTrial(t, info.value?.current)))

const launch = () => start(props.providerId, props.preset)

async function applyBest() {
  if (await apply()) emit('applied')
}

function close() {
  // une fois appliqué, le résultat est périmé (ses « réglages actuels » ne le sont plus) : repartir de zéro
  if (mine.value && applied.value) reset()
  emit('close')
}

// marge de VRAM exigée par le serveur, reçue au début du réglage
const marginMib = computed(() => info.value?.marginMib ?? 0)
const hasMargin = (t) => (t.freeMib ?? 0) >= marginMib.value
const speed = (v) => (v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }))

// « 21,3 → 24,8 tok/s (+16 %) »
function gain(before, after) {
  const text = `${speed(before)} → ${speed(after)} tok/s`
  if (!before || after == null) return text
  const percent = Math.round((after / before - 1) * 100)
  return `${text} (${percent > 0 ? '+' : ''}${percent} %)`
}

const button = 'px-3 py-1 text-xs font-semibold rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:border-bc-border disabled:shadow-none disabled:cursor-not-allowed'
const primaryButton = `${button} bg-bc-orange text-bc-ink`
const dangerButton = `${button} bg-bc-danger text-bc-paper`
const secondaryButton = `${button} bg-bc-surface text-bc-text-secondary hover:bg-bc-surface-alt`
</script>
