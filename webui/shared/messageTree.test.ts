import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latestLeaf, threadOf, toTree, treeError, variantsOf, withoutBranch } from './messageTree.ts'

const m = (id: string, parent: string | null, role: 'user' | 'assistant') => ({ id, parent, role })
// l'arbre du document de conception
const tree = [
  m('Q1', null, 'user'), m('R1', 'Q1', 'assistant'), m('Q2', 'R1', 'user'), m('R2', 'Q2', 'assistant'),
  m('R2b', 'Q2', 'assistant'), m('R1b', 'Q1', 'assistant'), m('Q3', 'R1b', 'user'), m('R3', 'Q3', 'assistant'),
  m('Q1b', null, 'user'), m('R4', 'Q1b', 'assistant'),
]
const ids = (l: { id: string }[]) => l.map((x) => x.id).join(' ')

test('fil', () => {
  assert.equal(ids(threadOf(tree, 'R2b')), 'Q1 R1 Q2 R2b')
  assert.equal(ids(threadOf(tree, 'R3')), 'Q1 R1b Q3 R3')
  assert.equal(ids(threadOf(tree, 'R4')), 'Q1b R4')
  assert.equal(ids(threadOf(tree, null)), '')
  assert.equal(ids(threadOf(tree, 'inconnu')), '')
})
test('boucle : pas de blocage', () => {
  assert.equal(threadOf([m('a', 'b', 'user'), m('b', 'a', 'assistant')], 'a').length, 2)
})
test('variantes', () => {
  assert.equal(ids(variantsOf(tree, 'R2')), 'R2 R2b')
  assert.equal(ids(variantsOf(tree, 'Q1')), 'Q1 Q1b') // premier message modifié
  assert.equal(ids(variantsOf(tree, 'Q3')), 'Q3')
  assert.equal(ids(variantsOf(tree, 'inconnu')), '')
})
test('bout du fil', () => {
  assert.equal(latestLeaf(tree, 'R1'), 'R2b')
  assert.equal(latestLeaf(tree, 'Q1'), 'R3')
  assert.equal(latestLeaf(tree, 'R4'), 'R4')
})
test('suppression d\'une branche', () => {
  assert.equal(ids(withoutBranch(tree, 'R1')), 'Q1 R1b Q3 R3 Q1b R4') // R1 et ses deux suites
  assert.equal(ids(withoutBranch(tree, 'Q1')), 'Q1b R4')
  assert.equal(withoutBranch(tree, 'R2').length, tree.length - 1)
  assert.equal(withoutBranch(tree, 'inconnu').length, tree.length)
  assert.equal(treeError(withoutBranch(tree, 'R1'), 'R3'), '')
})
test('conversion', () => {
  const old = { title: 't', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }
  const c = toTree(old)
  assert.equal(ids(threadOf(c.messages, c.leaf)), 'm1 m2')
  assert.equal(c.messages[0].content, 'a')
  assert.equal(treeError(c.messages, c.leaf), '')
  assert.ok(!('id' in old.messages[0]!)) // original intact
  assert.deepEqual(toTree(c), c) // deux fois = une fois
  assert.equal(toTree({ messages: [] }).leaf, null)
})
test('validation', () => {
  assert.equal(treeError(tree, 'R3'), '')
  assert.equal(treeError([], null), '')
  assert.match(treeError(tree, 'x'), /Fin du fil/)
  assert.match(treeError(tree, undefined), /Fin du fil/)
  assert.match(treeError([m('a', null, 'user'), m('a', null, 'user')], 'a'), /même identifiant/)
  assert.match(treeError([m('b', 'a', 'assistant'), m('a', null, 'user')], 'a'), /inconnu/)
  assert.match(treeError([m('a', null, 'assistant')], 'a'), /doit suivre/)
  assert.match(treeError([m('a', null, 'user'), m('b', 'a', 'assistant'), m('c', 'b', 'assistant')], 'c'), /doit suivre/)
  assert.match(treeError([{ role: 'user' }], 'a'), /identifiant valide/)
  assert.match(treeError([null], 'a'), /identifiant valide/)
})
