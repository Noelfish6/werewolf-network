const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({window: {}});
for (const script of ['data.js', 'campaign-events.js', 'catalog.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist', script), 'utf8'), context);
}
const games = JSON.parse(JSON.stringify(context.window.NETWORK_GAMES));
const findGame = id => games.find(game => game.game_id === id);

test('cross-game rows preserve snapshot counts and exclude AI catalog entries', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const rows = buildComparison([{game_id: 'AI1', category: 'ai', data: findGame('H1').data}, ...games]);
  assert.deepEqual(rows.map(game => game.id), ['H1', 'H3', 'H6', 'H8']);
  assert.equal(rows.flatMap(game => game.days).length, 17);
  const [first, second] = rows[0].days;
  assert.equal(first.overlap, null);
  assert.equal(second.aliveCount, 10);
  assert.equal(second.opportunityCount, 88);
  assert.deepEqual(second.support, {count: 14, total: 88, rate: 14 / 88});
  assert.deepEqual(second.suspect, {count: 20, total: 88, rate: 20 / 88});
  assert.deepEqual(second.overlap, {
    fromDay: 1, available: true, comparableCount: 83,
    support: {count: 6, total: 30, rate: 6 / 30},
    suspect: {count: 6, total: 21, rate: 6 / 21}
  });
});

test('unobserved days remain gaps and the next day is compared only to its immediate predecessor', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const [{days}] = buildComparison([findGame('H6')]);
  assert.equal(days[1].aliveCount, 9);
  assert.equal(days[1].opportunityCount, 0);
  assert.equal(days[1].available, false);
  assert.deepEqual(days[1].support, {count: null, total: 0, rate: null});
  assert.deepEqual(days[1].voteRates, {sheriff: null, exile: null, exileLatest: null});
  assert.equal(days[2].available, true);
  assert.equal(days[2].overlap.fromDay, 2);
  assert.equal(days[2].overlap.available, false);
  assert.equal(days[2].overlap.support.rate, null);
  assert.equal(days[3].overlap.available, true);
  assert.deepEqual(days[3].overlap.support, {count: 0, total: 5, rate: 0});
});

test('vote results distinguish no ballot, no comparable votes, and a true zero rate', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const [h3, h8] = buildComparison([findGame('H3'), findGame('H8')]);
  assert.deepEqual(h3.days[1].voteRates.exile, {count: 0, total: 1, rate: 0, validVotes: 4});
  assert.deepEqual(h3.days[1].voteRates.exileLatest, {count: 0, total: 1, rate: 0, validVotes: 4});
  assert.deepEqual(h8.days[0].voteRates.sheriff, {count: 0, total: 0, rate: null, validVotes: 4});
  assert.equal(h8.days[0].voteRates.exile, null);
  assert.equal(h8.days[0].voteRates.exileLatest, null);
  assert.deepEqual(h8.days[1].voteRates.exile, {count: 5, total: 7, rate: 5 / 7, validVotes: 9});
  assert.deepEqual(h8.days[1].voteRates.exileLatest, {count: 3, total: 7, rate: 3 / 7, validVotes: 9});
});

test('same-type rounds aggregate by comparable votes and retain each round separately', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const game = structuredClone(findGame('H8'));
  const original = game.data.votes.find(row => row.ballot_type === 'exile' && row.voter === 'H8-P06');
  game.data.votes.push({...original, ballot_round: 2});
  const oldVotes = structuredClone(game.data.votes);
  const [{days}] = buildComparison([game]);
  assert.deepEqual(days[1].ballots.map(ballot => [ballot.type, ballot.round, ballot.count, ballot.total]),
    [['exile', 1, 5, 7], ['exile', 2, 1, 1]]);
  assert.deepEqual(days[1].voteRates.exile, {count: 6, total: 8, rate: 6 / 8, validVotes: 10});
  assert.deepEqual(days[1].voteRates.exileLatest, {count: 4, total: 8, rate: 4 / 8, validVotes: 10});
  assert.equal(days[1].voteRates.sheriff, null);
  assert.deepEqual(game.data.votes, oldVotes);
});

test('bidirectional stances count each pair once and retain both directed source records', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const game = structuredClone(findGame('H1'));
  game.data.players.reverse();
  const [{days: [first]}] = buildComparison([game]);
  assert.equal(first.dyads.opportunityCount, 61);
  assert.deepEqual(first.dyads.counts, {support: 4, suspect: 4, mixed: 3});
  const keys = first.dyads.pairs.map(({forward, reverse}) => [forward.source, reverse.source].join('/'));
  assert.equal(keys.length, 11);
  assert.equal(new Set(keys).size, keys.length);

  const seats = new Map(game.data.players.map(player => [player.player_id, Number(player.seat)]));
  for (const {forward, reverse} of first.dyads.pairs) {
    assert.equal(forward.source, reverse.target);
    assert.equal(forward.target, reverse.source);
    assert.ok(seats.get(forward.source) < seats.get(reverse.source));
  }
  const example = first.dyads.pairs.find(({forward}) => forward.source === 'H1-P08' && forward.target === 'H1-P11');
  assert.equal(example.kind, 'mixed');
  assert.deepEqual([example.forward, example.reverse].map(edge => [edge.layer, edge.utterance_id, edge.event.event_id]), [
    ['suspect', 'H1-U035', 'H1-R0098'], ['support', 'H1-U044', 'H1-R0137']
  ]);
});

test('bidirectional stance summaries distinguish observed zero pairs from unavailable directions', () => {
  const {buildComparison} = require('../dist/analysis-comparison.js');
  const [h6, h8] = buildComparison([findGame('H6'), findGame('H8')]);
  assert.deepEqual(h6.days[1].dyads, {opportunityCount: 0, counts: null, pairs: []});
  assert.deepEqual(h8.days[2].dyads, {
    opportunityCount: 10, counts: {support: 0, suspect: 0, mixed: 0}, pairs: []
  });
});
