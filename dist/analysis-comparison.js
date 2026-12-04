(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./engine.js'), require('./analysis-structure.js'),
      require('./analysis-changes.js'), require('./analysis-ballots.js')
    );
  } else {
    root.AnalysisComparison = factory(
      root.NetworkEngine, root.AnalysisStructure, root.AnalysisChanges, root.AnalysisBallots
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (engine, structure, changes, voting) {
  'use strict';

  const humanGameIds = ['H1', 'H3', 'H6', 'H8'];

  function summarizeVotes(ballots, type, countKey = 'count') {
    const rounds = ballots.filter(ballot => ballot.type === type);
    if (!rounds.length) return null;
    const count = rounds.reduce((sum, ballot) => sum + ballot[countKey], 0);
    const total = rounds.reduce((sum, ballot) => sum + ballot.total, 0);
    const validVotes = rounds.reduce((sum, ballot) => sum + ballot.validVotes, 0);
    return {count, total, rate: total ? count / total : null, validVotes};
  }

  function summarizeOverlap(day, previous) {
    if (day.day === 1) return null;
    const result = changes.compareDays(previous, day);
    const layer = ({retained, union, jaccard}) => ({count: retained, total: union, rate: jaccard});
    return {
      fromDay: day.day - 1,
      available: result.available,
      comparableCount: result.comparableCount,
      support: layer(result.layers.support),
      suspect: layer(result.layers.suspect)
    };
  }

  function summarizeDyads(snapshot, seatById) {
    const key = (source, target) => source + '|' + target;
    const observable = new Set(snapshot.pairs.map(({source, target}) => key(source, target)));
    const edges = new Map(snapshot.edges.map(edge => [key(edge.source, edge.target), edge]));
    const counts = {support: 0, suspect: 0, mixed: 0};
    const pairs = [];
    let opportunityCount = 0;

    for (const {source, target} of snapshot.pairs) {
      // The lower seat identifies the unordered pair while each edge retains its direction.
      if (seatById.get(source) >= seatById.get(target) || !observable.has(key(target, source))) continue;
      opportunityCount++;
      const forward = edges.get(key(source, target));
      const reverse = edges.get(key(target, source));
      if (!forward || !reverse) continue;
      const kind = forward.layer === reverse.layer ? forward.layer : 'mixed';
      counts[kind]++;
      pairs.push({kind, forward, reverse});
    }
    pairs.sort((a, b) => seatById.get(a.forward.source) - seatById.get(b.forward.source) ||
      seatById.get(a.forward.target) - seatById.get(b.forward.target));
    return {opportunityCount, counts: opportunityCount ? counts : null, pairs};
  }

  function summarizeGame({game_id, title, data}) {
    const frames = engine.buildFrames(data);
    const snapshots = structure.buildStructure(data, frames);
    const byDay = new Map(snapshots.map(snapshot => [snapshot.day, snapshot]));
    const ballots = voting.buildBallots(data, frames);
    const seatById = new Map(data.players.map(player => [player.player_id, Number(player.seat)]));
    return {
      id: game_id,
      title,
      days: snapshots.map(day => {
        const dayBallots = ballots.filter(ballot => ballot.day === day.day).map(ballot => ({
          type: ballot.ballotType,
          round: ballot.round,
          index: ballot.index,
          timestamp: ballot.timestamp,
          count: ballot.counts.matchedVotes,
          latestCount: ballot.counts.latestMatchedVotes,
          total: ballot.counts.comparableVotes,
          rate: ballot.counts.matchRate,
          validVotes: ballot.counts.validVotes
        }));
        const density = ({edges, density}) => ({count: edges, total: day.opportunityCount, rate: density});
        return {
          day: day.day,
          index: day.index,
          timestamp: day.timestamp,
          aliveCount: day.aliveCount,
          opportunityCount: day.opportunityCount,
          available: day.available,
          support: density(day.support),
          suspect: density(day.suspect),
          overlap: summarizeOverlap(day, byDay.get(day.day - 1)),
          dyads: summarizeDyads(day, seatById),
          ballots: dayBallots,
          voteRates: {
            sheriff: summarizeVotes(dayBallots, 'sheriff'),
            exile: summarizeVotes(dayBallots, 'exile'),
            exileLatest: summarizeVotes(dayBallots, 'exile', 'latestCount')
          }
        };
      })
    };
  }

  function buildComparison(games) {
    return humanGameIds.flatMap(id => {
      const game = games.find(entry => entry.game_id === id && entry.data && (!entry.category || entry.category === 'human'));
      return game ? [summarizeGame(game)] : [];
    });
  }

  return {buildComparison};
});
