const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const E = require('../dist/engine.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../dist/data.js'), 'utf8')
  .replace(/^window\.NETWORK_DATA=/, '').replace(/;\s*$/, ''));
const frames = E.buildFrames(data);
const state = number => E.stateAt(data, frames, frames.findIndex(frame => frame.utterance_id === 'H1-U' + number));
const player = seat => 'H1-P' + String(seat).padStart(2, '0');

test('H1 shared support appears at the second agreeing speaker and uses exact evidence edges', () => {
  const {groupsAt, groupChanges} = require('../dist/stance-groups.js');
  const groupId = 'support|' + player(11);
  assert.equal(groupsAt(state('022')).some(group => group.id === groupId), false);
  const after = state('024');
  const groups = groupsAt(after);
  const pair = groups.find(group => group.id === groupId);
  assert.deepEqual(pair.members, [player(2), player(3)]);
  assert.deepEqual(pair.reasons[0].edges.map(edge => edge.utterance_id), ['H1-U022', 'H1-U024']);
  assert.ok(pair.reasons[0].edges.every(edge => after.edges.includes(edge)));
  const formed = groupChanges(groupsAt(state('023')), groups);
  assert.ok(formed.changedGroupIds.has(groupId));
  assert.deepEqual([...formed.joined].sort(), [player(2), player(3)]);
  const later = groupsAt(state('029')).find(group => group.id === groupId);
  assert.deepEqual(later.members, [player(2), player(3), player(6)]);
});

test('same-member reasons share one group and a split preserves existing reason memberships', () => {
  const {groupsAt, groupChanges} = require('../dist/stance-groups.js');
  const alive = new Set([1, 2, 3, 4, 5].map(player));
  const edge = (source, target, layer) => ({source: player(source), target: player(target), layer});
  const soloGroups = edges => groupsAt({alive, out: new Set(), edges});
  const beforeEdges = [edge(1, 4, 'support'), edge(2, 4, 'support'), edge(1, 5, 'suspect'), edge(2, 5, 'suspect')];
  const before = soloGroups(beforeEdges);
  assert.equal(before.length, 1);
  assert.equal(before[0].reasons.length, 2);
  assert.deepEqual(before[0].members, [player(1), player(2)]);
  const after = soloGroups([...beforeEdges, edge(3, 4, 'support')]);
  assert.equal(after.length, 2);
  const changes = groupChanges(before, after);
  assert.deepEqual([...changes.joined], [player(3)]);
  assert.equal(changes.left.size, 0);
  assert.ok(after.every(group => changes.changedGroupIds.has(group.id)));
  assert.equal(groupChanges(after, soloGroups([...beforeEdges, edge(3, 4, 'support')])).changedGroupIds.size, 0);
});

test('hidden layers, votes and out players do not contribute to stance groups', () => {
  const {groupsAt} = require('../dist/stance-groups.js');
  const ballot = state('048');
  assert.ok(ballot.alive.has(player(1)) && ballot.out.has(player(1)));
  assert.ok(ballot.edges.some(edge => edge.layer === 'vote'));
  const groups = groupsAt(ballot, {support: true, suspect: false, vote: true});
  assert.ok(groups.length > 0);
  for (const group of groups) {
    assert.ok(!group.members.includes(player(1)));
    assert.ok(group.reasons.every(reason => reason.layer === 'support' && reason.target !== player(1)));
  }
  assert.deepEqual(groupsAt(ballot, {support: false, suspect: false, vote: true}), []);
  assert.deepEqual(groupsAt(state('051')), []);
});
