import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickBest, tunedValues, tunePreset, tuningChanges, type Measure, type Trial } from './presetTuning.ts'

// Faux moteur : VRAM = base + couches sur le GPU + bloc de lecture. Calé pour reproduire les limites CONSTATÉES ;
// les valeurs entre deux mesures réelles sont inventées.
const engine = (o: { layers: number, base: number, perLayer: number, perUbatch: number, total?: number, gen: (t: Trial) => number, read: (ub: number) => number }) =>
  async (t: Trial): Promise<Measure> => {
    const freeMib = (o.total ?? 4096) - o.base - (o.layers - t.cpuMoe) * o.perLayer - t.ubatch * o.perUbatch
    return freeMib < 0 ? { ok: false, error: 'CUDA out of memory' } : { ok: true, freeMib, gen: o.gen(t), read: o.read(t.ubatch) }
  }
// Qwen4 Q3_K_S (21/12) : 38 + 1024 tient, 38 + 2048 et 36 débordent, 37 passe mais plus lent (VRAM pleine)
const qwen4 = engine({ layers: 41, base: 2150, perLayer: 330, perUbatch: 0.6, gen: (t) => (t.cpuMoe === 37 ? 23.3 : 24.6 + (41 - t.cpuMoe) * 0.4), read: (ub) => (ub === 512 ? 153 : ub === 1024 ? 235 : 300) })
// Nemotron (22/12) : aucune couche ne tient, ubatch 4096 passe
const nemotron = engine({ layers: 52, base: 2000, perLayer: 1900, perUbatch: 0.27, gen: () => 21.5, read: (ub) => ub * 0.085 })
const id = (t: Trial | null) => t && `${t.cpuMoe}/${t.ubatch}`

test('Nemotron : 52 / 4096', async () => {
  const r = await tunePreset({ layers: 52, context: 8192, current: { cpuMoe: 52, ubatch: 512 } }, nemotron)
  console.log(r.trials.map((t) => id(t) + (t.ok ? '' : '✗')).join(' '))
  assert.equal(id(r.best), '52/4096'); assert.equal(r.keepCurrent, false)
})
test('Qwen4', async () => {
  const r = await tunePreset({ layers: 41, context: 9216, current: { cpuMoe: 38, ubatch: 1024 } }, qwen4)
  console.log(r.trials.map((t) => id(t) + (t.ok ? '' : '✗')).join(' '), '→', id(r.best))
  assert.ok(r.trials.some((t) => id(t) === '38/1024' && t.ok))
  assert.ok(r.trials.some((t) => id(t) === '38/2048' && !t.ok))
  assert.ok(r.best!.freeMib! >= 300)
  assert.equal(id(r.best), '41/2048') // lit plus vite que 38/1024 ; 40/2048 est à égalité, mais laisse moins de VRAM
})
test('grosse carte : peu d\'essais', async () => {
  const big = engine({ layers: 60, base: 2000, perLayer: 300, perUbatch: 0.5, total: 16384, gen: (t) => 20 + (60 - t.cpuMoe), read: (ub) => ub / 4 })
  const r = await tunePreset({ layers: 60, context: 8192, current: { cpuMoe: 60, ubatch: 512 } }, big)
  console.log(r.trials.length, 'essais →', id(r.best)); assert.ok(r.trials.length <= 24)
})
test('tout le modèle tient sur le GPU', async () => {
  const r = await tunePreset({ layers: 20, context: 8192, current: { cpuMoe: 20, ubatch: 512 } }, engine({ layers: 20, base: 500, perLayer: 50, perUbatch: 0.1, gen: (t) => 40 - t.cpuMoe, read: (ub) => ub }))
  assert.ok(r.trials.some((t) => id(t) === '0/4096' && t.ok)) // la recherche va jusqu'à 0
  assert.equal(id(r.best), '0/2048') // 0/4096 et 1/4096 à égalité (moins de 5 %) : le plus de VRAM libre l'emporte
})
test('ne tient qu\'avec un petit ubatch, ou pas du tout', async () => {
  const tight = engine({ layers: 30, base: 3300, perLayer: 900, perUbatch: 1.8, gen: () => 10, read: (ub) => ub })
  assert.equal(id((await tunePreset({ layers: 30, context: 8192, current: { cpuMoe: 30, ubatch: 512 } }, tight)).best), '30/256')
  const r = await tunePreset({ layers: 30, context: 8192, current: { cpuMoe: 30, ubatch: 512 } }, async () => ({ ok: false }))
  assert.equal(r.best, null); assert.equal(r.trials.length, 3); assert.equal(r.keepCurrent, false)
})
test('réglages actuels gardés si le gain est dans le bruit', async () => {
  const flat = engine({ layers: 10, base: 1000, perLayer: 1500, perUbatch: 0.1, gen: () => 25, read: () => 100 })
  assert.equal((await tunePreset({ layers: 10, context: 8192, current: { cpuMoe: 10, ubatch: 512 } }, flat)).keepCurrent, true)
})
test('choix : marge, puis durée d\'une requête type', () => {
  const t = (cpuMoe: number, ubatch: number, gen: number, read: number, freeMib: number) => ({ cpuMoe, ubatch, gen, read, freeMib, ok: true })
  assert.equal(id(pickBest([t(37, 512, 40, 150, 50), t(38, 1024, 26, 235, 400), t(39, 512, 26.5, 150, 700)])), '38/1024')
  assert.equal(id(pickBest([t(38, 512, 30, 100, 400), t(40, 4096, 25, 400, 400)])), '40/4096')
  // mesures du 29/12 : 1 tok/s de génération ne vaut pas 66 % de lecture
  assert.equal(id(pickBest([t(41, 512, 26.4, 151, 1066), t(40, 512, 26.5, 151, 1066), t(39, 1024, 25.2, 251, 590), t(39, 2048, 24.2, 386, 210)])), '39/1024')
  assert.equal(id(pickBest([t(38, 512, 40, 150, 400), t(41, 1024, 25, 200, 400)])), '38/512') // vraie perte de génération
})

test('contexte plein : un gagnant qui plante est écarté', async () => {
  const seen: string[] = []
  const r = await tunePreset({ layers: 52, context: 8192, current: { cpuMoe: 52, ubatch: 512 },
    verify: async (t) => { seen.push(id(t)!); return t.ubatch === 4096 ? { ok: false, error: 'CUDA' } : { ok: true, freeMib: 900 } } }, nemotron)
  assert.deepEqual(seen, ['52/4096', '52/2048']); assert.equal(id(r.best), '52/2048')
  assert.match(r.trials.find((t) => id(t) === '52/4096')!.error!, /contexte plein/)
})

// Mesures réelles du 29/12 (ukisai Swift-Qwen4 Q3_K_S) : même vitesse de 37 à 41, l'ubatch 2048 laisse 210 Mio à 39
test('génération plate : continuer tant que la lecture gagne', async () => {
  const flat = async (t: Trial): Promise<Measure> => {
    const freeMib = 76 + (Math.min(t.cpuMoe, 40) - 37) * 330 - (t.ubatch - 512) * 0.37
    return freeMib < 0 ? { ok: false } : { ok: true, freeMib, gen: 26, read: t.ubatch / 5 }
  }
  const r = await tunePreset({ layers: 41, context: 8192, current: { cpuMoe: 38, ubatch: 512 } }, flat)
  assert.equal(id(r.best), '40/2048'); assert.equal(r.keepCurrent, false)
})

// Constaté le 30/12 (qwen3-coder, 48 couches) : 44 tenait, mais 48, 47 et 45 étaient essayés ensuite
const coder = engine({ layers: 48, base: 1500, perLayer: 375, perUbatch: 0.7, gen: (t) => 17 + (48 - t.cpuMoe) * 0.5, read: (ub) => ub / 4 })
test('réglages actuels qui tiennent : la recherche part d\'eux, vers le bas', async () => {
  const r = await tunePreset({ layers: 48, context: 8192, current: { cpuMoe: 44, ubatch: 512 } }, coder)
  console.log(r.trials.map((t) => id(t) + (t.ok ? '' : '✗')).join(' '), '→', id(r.best))
  assert.equal(id(r.trials[1]!), '43/512')
  assert.ok(!r.trials.some((t) => t.cpuMoe > 44 && t.ubatch === 512))
  const far = await tunePreset({ layers: 48, context: 8192, current: { cpuMoe: 48, ubatch: 512 } }, coder)
  assert.equal(id(r.best), id(far.best)) // même gagnant en partant du plus léger
})
test('réglages actuels qui débordent : départ du plus léger, sans redescendre jusqu\'à eux', async () => {
  const r = await tunePreset({ layers: 48, context: 8192, current: { cpuMoe: 40, ubatch: 512 } }, coder)
  assert.equal(id(r.trials[1]!), '48/512')
  assert.ok(!r.trials.slice(1).some((t) => t.cpuMoe <= 40))
  assert.ok(r.best)
})

test('couches légères : monter jusqu\'à laisser la marge', async () => {
  const light = engine({ layers: 43, base: 2000, perLayer: 60, perUbatch: 0.5, gen: (t) => 40 - t.cpuMoe * 0.3, read: (ub) => ub / 6 })
  const r = await tunePreset({ layers: 43, context: 512, current: { cpuMoe: 14, ubatch: 512 } }, light)
  assert.ok(r.best && r.best.freeMib! >= 300)
})

// Mesures réelles du 30/12 (qwen3-coder Q4_K_M) : 43/2048 et 43/4096 étaient essayés alors que 43/1024 était trop juste
test('VRAM trop juste : rien de plus lourd n\'est essayé', async () => {
  const free: Record<string, number> = { '43/512': 336, '43/1024': 256, '43/2048': 104, '44/512': 708, '44/1024': 630, '44/2048': 476, '45/512': 1082, '45/2048': 850, '45/4096': 286, '46/2048': 1220, '46/4096': 658, '47/2048': 1590, '47/4096': 1032, '48/512': 2200, '48/4096': 1400 }
  const read: Record<number, number> = { 512: 134, 1024: 231, 2048: 390, 4096: 580 }
  const r = await tunePreset({ layers: 48, context: 32768, current: { cpuMoe: 44, ubatch: 512 } }, async (t) => {
    const freeMib = free[id(t)!]
    return freeMib === undefined ? { ok: false } : { ok: true, freeMib, gen: 19, read: read[t.ubatch] }
  })
  console.log(r.trials.map((t) => id(t) + (t.ok ? '' : '✗')).join(' '), '→', id(r.best))
  assert.ok(!r.trials.some((t) => t.cpuMoe === 43 && t.ubatch > 1024))
  assert.equal(r.best!.ubatch, 4096)
})

test('réglage périmé : seulement si un réglage qui compte a changé', () => {
  const now = { model: '/m', 'ctx-size': '8192', 'n-cpu-moe': '47', temp: '0.7' }
  const recorded = tunedValues(now)
  assert.deepEqual(tuningChanges(recorded, now), [])
  assert.deepEqual(tuningChanges(recorded, { ...now, temp: '1', mmproj: '/p', 'no-mmproj-offload': 'true' }), [])
  assert.deepEqual(tuningChanges(recorded, { ...now, 'ctx-size': '32768' }), ['ctx-size'])
  assert.deepEqual(tuningChanges(recorded, { ...now, mmproj: '/p' }), ['mmproj']) // projecteur sur la carte graphique
  assert.deepEqual(tuningChanges(recorded, { model: '/m', 'ctx-size': '8192' }), ['n-cpu-moe'])
})
