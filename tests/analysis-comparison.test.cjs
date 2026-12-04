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
  assert.deepEqual(days[1].voteRates, {sheriff: null, exile: null});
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
  assert.deepEqual(h8.days[0].voteRates.sheriff, {count: 0, total: 0, rate: null, validVotes: 4});
  assert.equal(h8.days[0].voteRates.exile, null);
  assert.deepEqual(h8.days[1].voteRates.exile, {count: 5, total: 7, rate: 5 / 7, validVotes: 9});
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
  assert.equal(days[1].voteRates.sheriff, null);
  assert.deepEqual(game.data.votes, oldVotes);
});
