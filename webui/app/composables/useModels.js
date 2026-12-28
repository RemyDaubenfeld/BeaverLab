let interval = null

export function useModels() {
    const modelName = useState('models-name', () => null)
    const modelList = useState('models-list', () => null)
    const loadedModels = useState('models-loaded', () => [])
    // fournisseurs ajoutés qui n'ont pas répondu à la dernière lecture des modèles en charge
    const loadedErrors = useState('models-loaded-errors', () => [])

    async function refresh() {
    const [model, loaded] = await Promise.all([
      $fetch('/api/model'),
      $fetch('/api/model/loaded'),
    ])
    modelName.value = model.loaded
    modelList.value = model.models
    loadedModels.value = loaded.models ?? []
    loadedErrors.value = loaded.errors ?? []
    }

    onMounted(() => {
    if (!interval) {
      refresh()
      interval = setInterval(refresh, 2000)
    }
  })

  return { modelName, modelList, loadedModels, loadedErrors, refresh }
}