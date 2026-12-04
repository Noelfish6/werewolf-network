const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const Engine = require('../dist/engine.js');

const context = vm.createContext({});
context.window = context;
for (const script of ['data.js', 'campaign-events.js', 'catalog.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist', script), 'utf8'), context);
}
const games = JSON.parse(JSON.stringify(context.NETWORK_GAMES));
const game = id => games.find(entry => entry.game_id === id).data;
const rowAt = (ballot, seat) => ballot.rows.find(row => row.voter.endsWith(seat));

test('H1 incomplete and anomalous ballots stay outside the comparison denominator', () => {
  const {buildBallots} = require('../dist/analysis-ballots.js');
  const ballots = buildBallots(game('H1'));
  const second = ballots.find(ballot => ballot.utteranceId === 'H1-U077');
  const third = ballots.find(ballot => ballot.utteranceId === 'H1-U097');
  assert.equal(rowAt(second, '11').status, 'unreported');
  assert.equal(rowAt(second, '11').latestSuspectMatch, null);
  assert.equal(rowAt(second, '10').status, 'abstain');
  assert.equal(rowAt(second, '01').status, 'not_alive');
  assert.equal(second.counts.matchedVotes, 8);
  assert.equal(second.counts.comparableVotes, 8);
  assert.equal(rowAt(third, '08').status, 'self_vote');
  assert.equal(rowAt(third, '08').latestSuspectMatch, null);
  assert.equal(rowAt(third, '08').target, 'H1-P08');
  assert.equal(third.counts.validVotes, 6);
  assert.equal(third.counts.matchRate, 1);
});

test('exile match rates share a denominator and include tied targets in the latest utterance', () => {
  const {buildBallots} = require('../dist/analysis-ballots.js');
  const ballots = buildBallots(game('H1'));
  const first = ballots.find(ballot => ballot.utteranceId === 'H1-U048');
  const second = ballots.find(ballot => ballot.utteranceId === 'H1-U077');
  assert.equal(first.counts.comparableVotes, 8);
  assert.equal(first.counts.matchRate, 7 / 8);
  assert.equal(first.counts.latestMatchedVotes, 4);
  assert.equal(first.counts.latestMatchRate, 4 / 8);
  assert.equal(rowAt(first, '02').status, 'suspect_match');
  assert.equal(rowAt(first, '02').latestSuspectMatch, false);
  const tied = rowAt(second, '02');
  assert.deepEqual(tied.latestSuspects.map(edge => edge.target), ['H1-P08', 'H1-P09']);
  assert.equal(tied.target, 'H1-P09');
  assert.equal(tied.latestSuspectMatch, true);
});

test('H8 compares actual exile votes to the stance before same-segment elimination', () => {
  const {buildBallots} = require('../dist/analysis-ballots.js');
  const data = game('H8');
  const frames = Engine.buildFrames(data);
  const [sheriff, exile] = buildBallots(data, frames);
  assert.equal(sheriff.counts.validVotes, 4);
  assert.equal(sheriff.counts.matchRate, null);
  assert.equal(sheriff.counts.latestMatchedVotes, null);
  assert.equal(sheriff.counts.latestMatchRate, null);
  assert.equal(rowAt(sheriff, '02').status, 'no_explicit_stance');
  assert.equal(rowAt(sheriff, '05').status, 'no_observation');
  assert.equal(rowAt(sheriff, '01').status, 'ineligible');
  assert.deepEqual(sheriff.candidates, ['H8-P03', 'H8-P07', 'H8-P08']);
  assert.equal(exile.utteranceId, 'H8-U074');
  assert.equal(frames[exile.preIndex].utterance_id, 'H8-U073');
  assert.equal(rowAt(exile, '01').status, 'support_conflict');
  assert.equal(rowAt(exile, '06').status, 'suspect_match');
  assert.equal(rowAt(exile, '09').status, 'other_suspect');
  assert.equal(rowAt(exile, '12').status, 'support_conflict');
  assert.equal(rowAt(exile, '01').stance.target, 'H8-P08');
  assert.equal(rowAt(exile, '08').status, 'suspect_match');
  assert.equal(rowAt(exile, '08').followsNomination, false);
  assert.equal(rowAt(exile, '01').followsNomination, true);
  assert.equal(exile.nomination.target, 'H8-P08');
  assert.equal(exile.counts.validVotes, 9);
  assert.equal(exile.counts.comparableVotes, 7);
  assert.equal(exile.counts.matchedVotes, 5);
  assert.equal(rowAt(exile, '07').followsNomination, null);
  const withoutSuspicions = {
    ...data,
    votes: data.votes.filter(vote => vote.ballot_type !== 'exile' || ['H8-P01', 'H8-P04'].includes(vote.voter))
  };
  const noComparableExile = buildBallots(withoutSuspicions, frames).find(ballot => ballot.ballotType === 'exile');
  assert.equal(noComparableExile.counts.validVotes, 2);
  assert.equal(noComparableExile.counts.comparableVotes, 0);
  assert.equal(noComparableExile.counts.latestMatchRate, null);
});

test('H6 lists only reported ballots and leaves a destroyed badge without a nomination', () => {
  const {buildBallots} = require('../dist/analysis-ballots.js');
  const ballots = buildBallots(game('H6'));
  assert.deepEqual(ballots.map(ballot => ballot.utteranceId), ['H6-U014', 'H6-U053', 'H6-U093']);
  const last = ballots.at(-1);
  assert.equal(last.nomination, null);
  assert.equal(last.counts.nominationVotes, 0);
  assert.equal(last.counts.validVotes, 5);
  assert.equal(rowAt(last, '06').status, 'abstain');
});

test('a later round uses revised public stance without rewriting an earlier round', () => {
  const {buildBallots} = require('../dist/analysis-ballots.js');
  const data = {
    players: ['P01', 'P02'].map(player_id => ({player_id})),
    player_status: ['P01', 'P02'].map(player_id => ({player_id, day: 1, alive_at_prevote: 1})),
    utterances: ['campaign', 'sheriff_ballot', 'campaign', 'sheriff_ballot'].map((phase, index) => ({
      day: 1, phase, utterance_id: 'U' + (index + 1), utterance_order: index + 1, speaker_id: 'P01'
    })),
    relation_events: [
      {relation: 'support', utterance_id: 'U1', utterance_order: 1},
      {relation: 'suspect', utterance_id: 'U3', utterance_order: 3}
    ].map(event => ({...event, day: 1, main_eligible: 1, source: 'P01', target: 'P02'})),
    votes: [
      {utterance_id: 'U2', ballot_round: 1},
      {utterance_id: 'U4', ballot_round: 2}
    ].map(vote => ({...vote, day: 1, ballot_type: 'sheriff', action: 'vote', is_valid: 1, voter: 'P01', target: 'P02'})),
    key_events: []
  };
  const [early, late] = buildBallots(data);
  assert.equal(early.round, 1);
  assert.equal(early.rows[0].status, 'support_match');
  assert.equal(early.rows[0].stance.utterance_id, 'U1');
  assert.equal(early.counts.matchRate, 1);
  assert.equal(late.round, 2);
  assert.equal(late.rows[0].status, 'suspect_conflict');
  assert.equal(late.rows[0].stance.utterance_id, 'U3');
  assert.equal(late.counts.matchRate, 0);
});
