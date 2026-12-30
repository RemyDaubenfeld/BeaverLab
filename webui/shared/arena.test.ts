import test from 'node:test';
import assert from 'node:assert/strict';
import { drawPair, duelPairId, judgeAgreement, pickModels, possiblePairs, ranking, type Entry, type Vote } from './arena.ts';

const entry = (model: string, key = 'q1', extra = {}): Entry => ({ key, test_id: key, side: {
  model, provider: 'Ollama', ollama_model: null, response: `réponse de ${model}`, judge_score: 3, tokens: 1, tokens_per_sec: 1, elapsed_sec: 1, ...extra } });
const duel = (a: string, b: string, vote: Vote | null, ja: number | null = null, jb: number | null = null, key = 'q1') =>
  ({ key, test: { id: key }, a: { model: a, judge_score: ja }, b: { model: b, judge_score: jb }, vote });
const scores = (d: any[]) => Object.fromEntries(ranking(d).map((r) => [r.model, r.score]));

test('duels possibles : même clé, modèles et réponses différents', () => {
  const pairs = possiblePairs([entry('x'), entry('y'), entry('z', 'q2'),
    entry('llama.cpp/x', 'q1', { ollama_model: 'x' }), entry('copie', 'q1', { response: 'réponse de y ' })], new Set());
  const names = pairs.map((p) => p.map((e) => e.side.model).join('|')).sort();
  assert.deepEqual(names, ['llama.cpp/x|copie', 'x|copie', 'x|y', 'y|llama.cpp/x']);
});

test('un duel déjà fait ne revient pas, quel que soit le côté', () => {
  const excluded = new Set([duelPairId(duel('y', 'x', 'a'))]);
  assert.equal(possiblePairs([entry('x'), entry('y')], excluded).length, 0);
});

test('tirage : les modèles les moins vus d\'abord, côté au hasard', () => {
  const pairs = possiblePairs([entry('x'), entry('y'), entry('z')], new Set());
  const done = [duel('x', 'y', 'a')];
  for (let i = 0; i < 30; i++) assert.ok(drawPair(pairs, done)!.some((e) => e.side.model === 'z'));
  const left = new Set(Array.from({ length: 60 }, () => drawPair(possiblePairs([entry('x'), entry('y')], new Set()), [])![0].side.model));
  assert.equal(left.size, 2);
  assert.equal(drawPair([], []), null);
});

test('classement indépendant de l\'ordre des votes et du côté', () => {
  const d = [duel('x', 'y', 'a'), duel('y', 'z', 'a'), duel('x', 'z', 'tie'), duel('z', 'x', 'a'), duel('x', 'y', 'a')];
  const flipped = d.map((e) => ({ ...e, a: e.b, b: e.a, vote: ({ a: 'b', b: 'a', tie: 'tie' } as any)[e.vote!] }));
  assert.deepEqual(scores(d), scores([...d].reverse()));
  assert.deepEqual(scores(d), scores(flipped));
});

test('classement : scores finis, symétriques, transitifs', () => {
  const s = scores([...Array(20).fill(duel('fort', 'moyen', 'a')), ...Array(20).fill(duel('moyen', 'faible', 'a'))]);
  assert.ok(s.fort! > s.moyen! && s.moyen! > s.faible! && s.fort! < 3000);
  assert.equal(s.moyen, 1000);
  assert.ok(Math.abs(s.fort! + s.faible! - 2000) <= 1);
  assert.deepEqual(scores([duel('x', 'y', 'tie')]), { x: 1000, y: 1000 });
});

test('« aucune des deux » et duel sans vote : sans effet sur le score', () => {
  const [x] = ranking([duel('x', 'y', 'none'), duel('x', 'y', null)]);
  assert.deepEqual([x!.score, x!.duels, x!.none, x!.provisional], [1000, 0, 1, true]);
});

test('accord avec le juge : seulement quand les deux ont une préférence', () => {
  assert.deepEqual(judgeAgreement([duel('x', 'y', 'a', 5, 3), duel('x', 'y', 'b', 5, 3), duel('x', 'y', 'a', 4, 4),
    duel('x', 'y', 'tie', 5, 3), duel('x', 'y', 'a', null, 3)]), { agreed: 1, total: 2 });
});

test('modèles d\'une question : choix gardés, hasard parmi les moins vus, jamais deux fois le même', () => {
  const list = [{ name: 'x', ollama_model: null }, { name: 'llama.cpp/x', ollama_model: 'x' }, { name: 'y', ollama_model: null }, { name: 'z', ollama_model: null }];
  const names = (c: any, done: any[] = [], from = list) => pickModels(c, from, done)?.map((m) => m.name);
  assert.deepEqual(names(['z', 'y']), ['z', 'y']);
  for (let i = 0; i < 40; i++) {
    assert.ok(['y', 'z'].includes(names(['x', null])![1]!));
    assert.equal(names([null, 'y'], [duel('x', 'y', 'a'), duel('llama.cpp/x', 'y', 'a')])![0], 'z');
    const both = names([null, null])!.map((n) => n.replace('llama.cpp/', ''));
    assert.notEqual(both[0], both[1]);
  }
  assert.equal(names([null, null], [], list.slice(0, 2)), undefined);
});
