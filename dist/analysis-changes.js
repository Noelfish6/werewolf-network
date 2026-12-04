(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.AnalysisChanges = factory(root.NetworkEngine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (engine) {
  'use strict';

  const layers = ['support', 'suspect'];
  const pairKey = ({source, target}) => `${source}|${target}`;
  const mapByPair = rows => new Map(rows.map(row => [pairKey(row), row]));
  const divide = (numerator, denominator) => denominator ? numerator / denominator : null;

  function layerSummary(rows, layer, available) {
    const summary = {
      beforeCount: 0, afterCount: 0, retained: 0, formed: 0, notReexpressed: 0,
      reversedIn: 0, reversedOut: 0, union: 0, retention: null, jaccard: null,
    };
    if (!available) return Object.fromEntries(Object.keys(summary).map(key => [key, null]));

    for (const row of rows) {
      const inBefore = row.before?.layer === layer;
      const inAfter = row.after?.layer === layer;
      if (inBefore) summary.beforeCount++;
      if (inAfter) summary.afterCount++;
      if (inBefore && inAfter) summary.retained++;
      if (inAfter && !inBefore) summary.formed++;
      if (inBefore && row.kind === 'not_reexpressed') summary.notReexpressed++;
      if (inAfter && row.kind === 'reversed') summary.reversedIn++;
      if (inBefore && row.kind === 'reversed') summary.reversedOut++;
    }
    summary.union = summary.beforeCount + summary.afterCount - summary.retained;
    summary.retention = divide(summary.retained, summary.beforeCount);
    summary.jaccard = divide(summary.retained, summary.union);
    return summary;
  }

  function describeEvent(event) {
    return {
      source: event.source, target: event.target, layer: event.relation, event,
      utterance_id: event.utterance_id, timestamp: event.timestamp, quote: event.evidence_quote,
    };
  }

  function compareDays(previous, next) {
    const rows = [];
    const excludedEdges = [];
    let comparableCount = 0;
    if (previous?.available && next?.available) {
      const beforePairs = mapByPair(previous.pairs);
      const afterPairs = mapByPair(next.pairs);
      const beforeEdges = mapByPair(previous.edges.filter(edge => layers.includes(edge.layer)));
      const afterEdges = mapByPair(next.edges.filter(edge => layers.includes(edge.layer)));
      const beforeAlive = previous.aliveIds && new Set(previous.aliveIds);
      const afterAlive = next.aliveIds && new Set(next.aliveIds);
      const beforePending = mapByPair(previous.pendingPairs || []);
      const afterPending = mapByPair(next.pendingPairs || []);
      comparableCount = [...beforePairs.keys()].filter(key => afterPairs.has(key)).length;

      for (const key of new Set([...beforeEdges.keys(), ...afterEdges.keys()])) {
        const before = beforeEdges.get(key) || null;
        const after = afterEdges.get(key) || null;
        const {source, target} = before || after;
        if (!beforePairs.has(key) || !afterPairs.has(key)) {
          const missingSide = beforePairs.has(key) ? afterAlive : beforeAlive;
          const pending = beforePairs.has(key) ? afterPending.get(key) : beforePending.get(key);
          let reason = 'no_shared_opportunity';
          if (missingSide && (!missingSide.has(source) || !missingSide.has(target))) reason = 'departure';
          else if (pending) reason = 'undetermined';
          excludedEdges.push({source, target, before, after, kind: 'excluded', reason, trigger: pending?.event ? describeEvent(pending.event) : null});
          continue;
        }
        let kind;
        if (!before) kind = 'formed';
        else if (!after) kind = 'not_reexpressed';
        else kind = before.layer === after.layer ? 'retained' : 'reversed';
        rows.push({source, target, kind, before, after});
      }
    }
    const available = comparableCount > 0;
    return {
      available, comparableCount, excludedEdges, rows,
      layers: Object.fromEntries(layers.map(layer => [layer, layerSummary(rows, layer, available)])),
    };
  }

  function withinDayChanges(data, frames, day) {
    const rows = [];
    const active = new Map();
    const eventsByUtterance = new Map();
    for (const event of data.relation_events) {
      if (Number(event.day) !== Number(day) || Number(event.main_eligible) !== 1 || event.source === event.target) continue;
      if (!eventsByUtterance.has(event.utterance_id)) eventsByUtterance.set(event.utterance_id, []);
      eventsByUtterance.get(event.utterance_id).push(event);
    }

    frames.forEach((frame, index) => {
      if (Number(frame.day) !== Number(day)) return;
      const events = eventsByUtterance.get(frame.utterance_id) || [];
      if (!events.length && !active.size) return;
      const state = engine.stateAt(data, frames, index);
      const isPresent = id => state.alive.has(id) && !state.out.has(id);
      for (const [key, before] of active) {
        const {source, target} = before;
        if (isPresent(source) && isPresent(target)) continue;
        active.delete(key);
        const trigger = {utterance_id: frame.utterance_id, timestamp: frame.timestamp, quote: frame.raw_text};
        rows.push({source, target, kind: 'excluded', reason: 'departure', before, after: null, trigger, index});
      }
      events.sort((a, b) => Number(a.evidence_char_start) - Number(b.evidence_char_start));
      for (const event of events) {
        const {source, target, relation} = event;
        if (!isPresent(source) || !isPresent(target)) continue;
        const key = pairKey(event);
        const before = active.get(key) || null;
        const after = describeEvent(event);
        if (layers.includes(relation)) {
          active.set(key, after);
          if (before?.layer !== relation) rows.push({source, target, kind: before ? 'reversed' : 'formed', before, after, index});
        } else if (before && relation === 'undetermined') {
          active.delete(key);
          rows.push({source, target, kind: 'undetermined', before, after, index});
        } else if (before && relation === `retract_${before.layer}`) {
          active.delete(key);
          rows.push({source, target, kind: 'withdrawn', before, after, index});
        }
      }
    });
    return rows;
  }

  return {compareDays, withinDayChanges};
});
