(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.AnalysisBallots = factory(root.NetworkEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (engine) {
  'use strict';

  const statusKeys = [
    'suspect_match', 'support_conflict', 'other_suspect', 'support_match', 'suspect_conflict',
    'no_explicit_stance', 'undetermined', 'no_observation',
    'abstain', 'unreported', 'ineligible', 'not_alive', 'self_vote', 'invalid'
  ];
  const recordedActions = new Set(['abstain', 'unreported', 'ineligible', 'not_alive']);

  function compareVote(vote, outgoing, judgment, observed, valid, nomination) {
    const suspects = outgoing.filter(edge => edge.layer === 'suspect');
    const supports = outgoing.filter(edge => edge.layer === 'support');
    // One utterance may express several suspicions without ranking them.
    const lastOrder = Math.max(-Infinity, ...suspects.map(edge => Number(edge.event.utterance_order)));
    const latestSuspects = suspects.filter(edge => Number(edge.event.utterance_order) === lastOrder);
    const stance = outgoing.find(edge => edge.target === vote.target) || null;
    let status = 'no_explicit_stance';

    if (recordedActions.has(vote.action)) {
      status = vote.action;
    } else if (vote.action === 'vote' && vote.target && vote.target === vote.voter) {
      status = 'self_vote';
    } else if (!valid) {
      status = 'invalid';
    } else if (stance?.layer === 'suspect') {
      status = vote.ballot_type === 'exile' ? 'suspect_match' : 'suspect_conflict';
    } else if (stance?.layer === 'support') {
      status = vote.ballot_type === 'exile' ? 'support_conflict' : 'support_match';
    } else if (judgment?.relation === 'undetermined') {
      status = 'undetermined';
    } else if (!observed) {
      status = 'no_observation';
    } else if (vote.ballot_type === 'exile' && suspects.length) {
      status = 'other_suspect';
    }

    const comparableExile = vote.ballot_type === 'exile' && valid && suspects.length > 0;
    return {
      voter: vote.voter,
      target: vote.target,
      action: vote.action,
      status,
      suspects,
      supports,
      latestSuspects,
      latestSuspectMatch: comparableExile
        ? latestSuspects.some(edge => edge.target === vote.target) : null,
      stance,
      judgment,
      valid,
      followsNomination: valid && nomination && nomination.actor !== vote.voter
        ? nomination.target === vote.target : null,
      vote
    };
  }

  function summarize(rows, ballotType) {
    const counts = Object.fromEntries(statusKeys.map(status => [status, 0]));
    let validVotes = 0;
    let comparableVotes = 0;
    let latestMatchedVotes = 0;
    let nominationVotes = 0;
    let followedNomination = 0;
    for (const row of rows) {
      counts[row.status]++;
      if (row.valid) {
        validVotes++;
        // Exile: any active suspicion is a comparison opportunity. Election:
        // compare when the candidate directly received a stance from this voter.
        if (ballotType === 'exile' ? row.latestSuspectMatch !== null : row.stance) {
          comparableVotes++;
        }
      }
      if (row.latestSuspectMatch) latestMatchedVotes++;
      if (row.followsNomination !== null) {
        nominationVotes++;
        if (row.followsNomination) followedNomination++;
      }
    }
    const matchedVotes = counts[ballotType === 'exile' ? 'suspect_match' : 'support_match'];
    return {
      ...counts,
      validVotes,
      comparableVotes,
      matchedVotes,
      latestMatchedVotes: ballotType === 'exile' ? latestMatchedVotes : null,
      latestMatchRate: ballotType === 'exile' && comparableVotes ? latestMatchedVotes / comparableVotes : null,
      nominationVotes,
      followedNomination,
      matchRate: comparableVotes ? matchedVotes / comparableVotes : null
    };
  }

  function buildBallots(data, frames = engine.buildFrames(data)) {
    const frameIndex = new Map(frames.map((frame, index) => [frame.utterance_id, index]));
    const groups = new Map();
    for (const vote of data.votes) {
      const index = frameIndex.get(vote.utterance_id);
      if (index === undefined) continue;
      const key = [vote.utterance_id, vote.ballot_type, vote.ballot_round || 1].join('|');
      if (!groups.has(key)) groups.set(key, {index, votes: []});
      groups.get(key).votes.push(vote);
    }
    const playerIds = new Set(data.players.map(player => player.player_id));
    return [...groups.values()].sort((a, b) => a.index - b.index).map(({index, votes}) => {
      const first = votes[0];
      const day = Number(first.day);
      const ballotType = first.ballot_type;
      const preIndex = Number(frames[index - 1]?.day) === day ? index - 1 : null;
      const before = preIndex === null ? null : engine.stateAt(data, frames, preIndex);
      const observed = new Set(frames.slice(0, index).filter(frame =>
        Number(frame.day) === day && ['campaign', 'discussion'].includes(frame.phase)
      ).map(frame => frame.speaker_id));
      // Only nomination observations, never post-ballot life state, contribute to the comparison.
      const nomination = ballotType === 'exile' && before?.election.nomination?.target
        ? before.election.nomination : null;
      // The announcer may record withdrawals in the same segment before reading the votes.
      const candidates = ballotType === 'sheriff'
        ? engine.stateAt(data, frames, index).election.remaining : [];
      const rows = votes.map(vote => {
        const outgoing = before?.edges.filter(edge => edge.source === vote.voter && edge.layer !== 'vote') || [];
        const judgment = before?.latest.get(vote.voter + '|' + vote.target) || null;
        const eligibleTarget = before ? before.alive.has(vote.target) : playerIds.has(vote.target);
        const valid = vote.action === 'vote' && Number(vote.is_valid) === 1 && vote.target !== vote.voter && eligibleTarget;
        return compareVote(vote, outgoing, judgment, observed.has(vote.voter), valid, nomination);
      });

      return {
        day,
        ballotType,
        round: Number(first.ballot_round || 1),
        utteranceId: first.utterance_id,
        timestamp: first.timestamp,
        index,
        preIndex,
        preTimestamp: before?.frame.timestamp || '',
        nomination,
        candidates,
        rows,
        counts: summarize(rows, ballotType)
      };
    });
  }

  return {buildBallots};
});
