<template>
  <div />
</template>

<script setup>
// « / » n'a pas de page à lui : on arrive sur le chat (page WebUI). Sans cette redirection, ouvrir
// http://localhost:3000/ affichait une page vide et Vue Router écrivait « No match found for location with path "/" ».
definePageMeta({ redirect: '/webui' })
</script>
