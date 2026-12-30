<template>
  <div class="space-y-4">
    <p v-if="error" role="alert" class="rounded-bc border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">Classement illisible : {{ error.statusMessage ?? error.message }}</p>
    <p v-else-if="!data" class="text-sm text-bc-text-secondary">Chargement…</p>
    <p v-else-if="!data.ranking.length" class="text-sm text-bc-text-secondary">Aucun vote pour l'instant : le classement se construit à partir de tes duels.</p>
    <template v-else>
      <div class="overflow-x-auto rounded-bc border-2 border-bc-border-strong bg-bc-surface shadow-bc-hard-sm">
        <table class="w-full text-left text-sm">
          <thead class="border-b-2 border-bc-border-strong font-mono text-xs text-bc-text-secondary">
            <tr>
              <th scope="col" class="px-3 py-2 font-medium">#</th>
              <th scope="col" class="px-3 py-2 font-medium">Modèle</th>
              <th v-for="c in COLUMNS" :key="c.key" scope="col" :title="c.title" class="px-3 py-2 text-right font-medium">{{ c.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in data.ranking" :key="row.model" class="border-b border-bc-border last:border-0">
              <td class="px-3 py-2 font-mono text-bc-text-secondary">{{ i + 1 }}</td>
              <td class="px-3 py-2">
                <span class="break-all font-mono text-bc-text-primary">{{ arenaModelName(row) }}</span>
                <span class="ml-2 whitespace-nowrap rounded-md border border-bc-border bg-bc-surface-alt px-1.5 py-0.5 font-mono text-[10px] text-bc-text-secondary">{{ row.provider }}</span>
                <span v-if="row.provisional" class="ml-2 whitespace-nowrap text-xs text-bc-warning" :title="`Moins de ${PROVISIONAL_DUELS} duels : le score bouge encore beaucoup`">provisoire</span>
              </td>
              <td v-for="c in COLUMNS" :key="c.key" class="px-3 py-2 text-right font-mono" :class="c.key === 'score' ? 'font-semibold text-bc-text-primary' : 'text-bc-text-secondary'">{{ row[c.key] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-sm text-bc-text-secondary">
        {{ data.judge.total ? `Le juge du benchmark est d'accord avec toi dans ${data.judge.agreed} duel${data.judge.agreed > 1 ? 's' : ''} sur ${data.judge.total} (ceux où vous aviez tous les deux un préféré).` : 'Pas encore de duel où le juge et toi aviez tous les deux un préféré.' }}
        Duels encore possibles : {{ data.remaining }}.
      </p>
    </template>
  </div>
</template>

<script setup>
import { PROVISIONAL_DUELS } from '#shared/arena'

const COLUMNS = [
  { key: 'score', label: 'Score', title: '1000 = modèle moyen de l\'Arena ; 400 points d\'écart = environ dix victoires pour une défaite' },
  { key: 'duels', label: 'Duels', title: 'Sans compter « Aucune des deux »' },
  { key: 'wins', label: 'Victoires' },
  { key: 'ties', label: 'Égalités' },
  { key: 'losses', label: 'Défaites' },
  { key: 'none', label: 'Aucune', title: 'Votes « Aucune des deux », sans effet sur le score' },
]
const { data, error } = useFetch('/api/arena', { server: false })
</script>
