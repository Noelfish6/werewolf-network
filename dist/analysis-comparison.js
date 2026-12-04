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

  function summarizeVotes(ballots, type) {
    const rounds = ballots.filter(ballot => ballot.type === type);
    if (!rounds.length) return null;
    const count = rounds.reduce((sum, ballot) => sum + ballot.count, 0);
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

  function summarizeGame({game_id, title, data}) {
    const frames = engine.buildFrames(data);
    const snapshots = structure.buildStructure(data, frames);
    const byDay = new Map(snapshots.map(snapshot => [snapshot.day, snapshot]));
    const ballots = voting.buildBallots(data, frames);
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
          ballots: dayBallots,
          voteRates: {sheriff: summarizeVotes(dayBallots, 'sheriff'), exile: summarizeVotes(dayBallots, 'exile')}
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
