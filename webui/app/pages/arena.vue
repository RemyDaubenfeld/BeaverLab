<template>
  <div class="px-6 py-4">
    <Tabs v-model="tab" :tabs="TABS" label="Arena" id-prefix="arena" />

    <div :id="`arena-panel-${tab}`" role="tabpanel" :aria-labelledby="`arena-tab-${tab}`">
      <ArenaDuel v-if="tab === 'duel'" />
      <ArenaRanking v-else-if="tab === 'classement'" />
      <ArenaHistory v-else />
    </div>
  </div>
</template>

<script setup>
const TABS = [
  { id: 'duel', label: 'Duel' },
  { id: 'classement', label: 'Classement' },
  { id: 'historique', label: 'Historique' },
]
const tab = useTabQuery(TABS.map((t) => t.id))
</script>
