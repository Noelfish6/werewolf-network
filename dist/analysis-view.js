(() => {
  'use strict';

  const layers = {support: '支持', suspect: '怀疑'};
  const metrics = {density: '关系密度', centralization: '入度中心势', reciprocity: '互惠率', edges: '关系边数'};
  const changes = {
    formed: '新出现', retained: '再次表达', not_reexpressed: '未再表达', reversed: '明确反转',
    withdrawn: '明确撤回', undetermined: '明确未定', excluded: '不可比较'
  };
  const ballotStatuses = {
    suspect_match: '投怀疑对象', support_conflict: '放逐本人支持的对象',
    other_suspect: '怀疑其他人，投向无明确立场', support_match: '选警投支持对象',
    suspect_conflict: '选警投怀疑对象', no_explicit_stance: '投向无明确立场',
    undetermined: '对投向明确未定', no_observation: '票前无公开发言可比',
    abstain: '弃票', unreported: '票型未报告', ineligible: '无资格', not_alive: '已出局',
    self_vote: '疑似自投，待核查', invalid: '投票待核查'
  };
  const ratio = (n, d) => n != null && d > 0 ? n / d : null;
  const number = value => value == null ? '—' : String(value);
  const pct = value => value == null ? '—' : (value * 100).toFixed(1) + '%';
  const ballotName = type => type === 'sheriff' ? '选警票' : '放逐票';
  const dayName = day => '第 ' + day + ' 天';
  const $ = selector => document.querySelector(selector);

  function el(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = value;
    return node;
  }

  function button(label, action, cls = 'analysis-link') {
    const node = el('button', cls, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function options(select, entries, value) {
    select.replaceChildren(...entries.map(([key, label]) => {
      const option = el('option', '', label);
      option.value = key;
      return option;
    }));
    select.value = value;
  }

  function renderTable(label, headers, rows) {
    const wrap = el('div', 'analysis-table-scroll');
    const table = el('table', 'analysis-table');
    table.append(el('caption', 'sr-only', label));
    const heading = el('tr');
    for (const header of headers) {
      const th = el('th');
      th.scope = 'col';
      if (typeof header === 'string') th.textContent = header;
      else {
        th.append(header.node);
        th.setAttribute('aria-sort', header.sort);
      }
      heading.append(th);
    }
    const body = el('tbody');
    for (const row of rows) {
      const tr = el('tr');
      for (const cell of row) {
        const td = el('td');
        if (cell instanceof Node) td.append(cell);
        else td.textContent = cell ?? '—';
        tr.append(td);
      }
      body.append(tr);
    }
    const head = el('thead');
    head.append(heading);
    table.append(head, body);
    wrap.append(table);
    return wrap;
  }

  function csv(rows) {
    return '\uFEFF' + rows.map(row => row.map(value => {
      let text = String(value ?? '');
      if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text;
      return '"' + text.replaceAll('"', '""') + '"';
    }).join(',')).join('\r\n');
  }

  function create({onDay, onReplay, download, toast}) {
    const daySelect = $('#analysis-day');
    const exportType = $('#analysis-export-type');
    const trajectoryPlayer = $('#analysis-trajectory-player');
    let data, frames, players, days, ballots, selectedDay;
    let nominations;
    let panel = 'players', mode = 'within', changeFilter = 'all', ballotIndex = 0;
    let sortKey = 'suspectIn', sortDirection = -1;
    let withinDays = new Map(), comparisons = new Map();

    const current = () => days.find(item => item.day === selectedDay);
    const name = id => players.get(id) ? players.get(id).seat + '号 ' + players.get(id).display_name : '—';
    const time = item => item.timestamp ?? frames[item.index]?.timestamp ?? '—';
    const note = text => el('p', 'analysis-note', text);
    const go = (index, playerId) => onReplay({index, playerId});

    function evidenceLink(evidence, label) {
      if (!evidence?.utterance_id) return el('span', 'analysis-muted', '—');
      const link = button(label ?? (evidence.timestamp || '查看原话'), () => onReplay({evidence}));
      const quote = evidence.quote || evidence.evidence_quote;
      if (quote) link.title = window.NetworkEngine.quoteForDisplay(quote, evidence.utterance_id, false, data);
      return link;
    }

    function selectDay(day, moveGraph) {
      selectedDay = day;
      ballotIndex = 0;
      daySelect.value = day;
      if (moveGraph) onDay(day);
      render();
    }

    function setGame(nextData, nextFrames, day) {
      if (data !== nextData) {
        data = nextData;
        frames = nextFrames;
        players = new Map(data.players.map(player => [player.player_id, player]));
        days = window.AnalysisStructure.buildStructure(data, frames);
        ballots = window.AnalysisBallots.buildBallots(data, frames);
        nominations = new Map(days.map(day => [
          day.day, window.NetworkEngine.stateAt(data, frames, day.index).election.nomination
        ]));
        withinDays = new Map();
        comparisons = new Map();
        options(daySelect, days.map(item => [item.day, dayName(item.day)]), day);
        const ids = [...players.keys()];
        options(trajectoryPlayer, ids.map(id => [id, name(id)]), ids[0]);
      }
      selectDay(days.some(item => item.day === day) ? day : days[0].day, false);
    }

    function drawTrend(selector, {title, y, ticks = y.ticks(4), formatTick = d3.format('.0%'), pointFor}) {
      const chart = d3.select(selector);
      chart.selectAll('*').remove();
      chart.attr('viewBox', '0 0 650 212').attr('aria-label', title);
      const x = d3.scalePoint(days.map(item => item.day), [63, 620]).padding(.25);
      chart.append('g').attr('class', 'analysis-axis').attr('transform', 'translate(52,0)')
        .call(d3.axisLeft(y).tickValues(ticks).tickSize(-578).tickFormat(formatTick));
      chart.append('line').attr('class', 'analysis-guide').attr('x1', x(selectedDay)).attr('x2', x(selectedDay)).attr('y1', 14).attr('y2', 176);
      for (const [layer, label] of Object.entries(layers)) {
        const points = days.map(day => ({day: day.day, ...pointFor(day, layer)}));
        const line = d3.line().defined(point => point.value != null).x(point => x(point.day)).y(point => y(point.value));
        chart.append('path').attr('class', 'analysis-series ' + layer).attr('d', line(points));
        chart.append('g').selectAll('circle').data(points.filter(point => point.value != null)).join('circle')
          .attr('class', 'analysis-point ' + layer).attr('cx', point => x(point.day)).attr('cy', point => y(point.value))
          .attr('r', point => point.day === selectedDay ? 5 : 3.5)
          .append('title').text(point => dayName(point.day) + ' ' + label + ' ' + point.text);
      }
      chart.append('g').attr('class', 'analysis-chart-label')
        .selectAll('text').data(days).join('text').attr('x', day => x(day.day)).attr('y', 200)
        .text(day => dayName(day.day));
    }

    function drawChart() {
      const metric = $('#analysis-metric').value;
      const isCount = metric === 'edges';
      const format = isCount ? number : pct;
      const max = d3.max(days.flatMap(day => Object.keys(layers).map(layer => day[layer]?.[metric]))) || 0;
      const y = d3.scaleLinear([0, Math.max(isCount ? 1 : .05, max)], [176, 15]).nice();
      drawTrend('#analysis-chart', {
        title: '每日' + metrics[metric] + '，支持与怀疑', y,
        ticks: isCount ? y.ticks(4).filter(Number.isInteger) : undefined,
        formatTick: d3.format(isCount ? 'd' : '.0%'),
        pointFor(day, layer) {
          const value = day[layer]?.[metric];
          return {value, text: format(value)};
        }
      });
      const choices = $('#analysis-days');
      const previouslyFocused = choices.contains(document.activeElement);
      choices.replaceChildren(...days.map(day => {
        const select = button(dayName(day.day), () => selectDay(day.day, true), 'analysis-day-choice');
        select.setAttribute('aria-pressed', String(day.day === selectedDay));
        select.append(el('small', '', day.available ? format(day.support?.[metric]) + ' / ' + format(day.suspect?.[metric]) : '无公开讨论'));
        return select;
      }));
      if (previouslyFocused) choices.querySelector('[aria-pressed="true"]')?.focus();
    }

    function renderSummary() {
      const day = current();
      const host = $('#analysis-summary');
      host.replaceChildren(el('h4', '', dayName(day.day) + '快照'));
      host.append(note(day.aliveCount + ' 人在场 · ' + number(day.opportunityCount) + ' 个可分析方向 · ' + time(day)));
      if (!day.available) {
        host.append(note('无可分析的公开讨论，结构指标记为空值。'));
        return;
      }
      const rows = [
        ['边数', day.support.edges, day.suspect.edges],
        ['密度', ...Object.keys(layers).map(layer => pct(day[layer].density) + ' (' + day[layer].edges + '/' + day.opportunityCount + ')')],
        ['入度中心势', pct(day.support.centralization), pct(day.suspect.centralization)],
        ['互惠率', ...Object.keys(layers).map(layer => {
          const s = day[layer];
          return s.reciprocity == null ? '—' : pct(s.reciprocity) + ' (' + 2 * s.mutualPairs + '/' + s.reciprocityOpportunities + ')';
        })],
        ['互惠玩家对', day.support.mutualPairs, day.suspect.mutualPairs]
      ];
      host.append(renderTable('当日结构指标', ['指标', '支持', '怀疑'], rows));
    }

    const playerColumns = [
      ['id', '玩家'], ['supportIn', '支持入度'], ['supportOut', '支持出度'],
      ['suspectIn', '怀疑入度'], ['suspectOut', '怀疑出度']
    ];

    function renderPlayers() {
      const host = $('#analysis-players');
      const day = current();
      host.replaceChildren(note('点击玩家，在关系图里查看其收到和发出的关系。括号内为度数除以对应方向的可分析机会。'));
      if (!day.available) {
        host.append(note('本日无可比较的玩家统计。'));
        return;
      }
      const headers = playerColumns.map(([key, label]) => ({
        node: button(label + (sortKey === key ? (sortDirection === 1 ? ' ↑' : ' ↓') : ''), () => {
          sortDirection = sortKey === key ? -sortDirection : key === 'id' ? 1 : -1;
          sortKey = key;
          renderPlayers();
          host.querySelector('[aria-sort="ascending"] button, [aria-sort="descending"] button')?.focus();
        }, 'analysis-sort'),
        sort: key === sortKey ? sortDirection === 1 ? 'ascending' : 'descending' : 'none'
      }));
      const seat = id => Number(players.get(id).seat);
      const rows = [...day.players].sort((a, b) => {
        if (sortKey === 'id') return sortDirection * (seat(a.id) - seat(b.id));
        const av = a[sortKey], bv = b[sortKey];
        if (av == null || bv == null) return Number(av == null) - Number(bv == null) || seat(a.id) - seat(b.id);
        return sortDirection * (av - bv) || seat(a.id) - seat(b.id);
      }).map(player => {
        const row = [button(name(player.id), () => go(day.index, player.id))];
        for (const [key] of playerColumns.slice(1)) {
          const value = player[key];
          const denominator = key.endsWith('In') ? player.inOpportunities : player.outOpportunities;
          row.push(value == null ? '—' : number(value) + ' (' + pct(ratio(value, denominator)) + '，' + value + '/' + denominator + ')');
        }
        return row;
      });
      host.append(renderTable('当日玩家统计', headers, rows));
    }

    function trajectoryCount(player, layer) {
      return player?.[layer + 'In'] ?? null;
    }

    function trajectoryCell(day, player, layer) {
      const count = trajectoryCount(player, layer);
      if (count == null) return '—';
      const total = player.inOpportunities;
      const summary = count + '/' + total + ' · ' + pct(ratio(count, total));
      if (!count) return summary;
      const details = el('details', 'analysis-trajectory-evidence');
      const links = el('div', 'analysis-evidence');
      const incoming = day.edges.filter(edge => edge.target === player.id && edge.layer === layer)
        .sort((a, b) => a.event.utterance_order - b.event.utterance_order);
      for (const edge of incoming) links.append(evidenceLink(edge, name(edge.source) + ' · ' + edge.timestamp));
      details.append(el('summary', '', summary), links);
      return details;
    }

    function renderTrajectory() {
      const playerId = trajectoryPlayer.value;
      const byDay = new Map(days.map(day => [day.day, day.players.find(player => player.id === playerId)]));
      drawTrend('#analysis-trajectory-chart', {
        title: name(playerId) + '每日收到的支持和怀疑占比',
        y: d3.scaleLinear([0, 1], [176, 15]),
        pointFor(day, layer) {
          const player = byDay.get(day.day);
          const count = trajectoryCount(player, layer);
          const total = player?.inOpportunities;
          const value = ratio(count, total);
          return {value, text: pct(value) + '（' + count + '/' + total + '）'};
        }
      });

      const table = renderTable('玩家每日焦点轨迹',
        ['白天快照', '可分析入向', '收到支持', '收到怀疑', '警长归票'],
        days.map(day => {
          const player = byDay.get(day.day);
          const nomination = nominations.get(day.day);
          const targetNomination = nomination?.target === playerId ? nomination : null;
          const dayLabel = button(dayName(day.day) + ' · ' + time(day),
            () => selectDay(day.day, true), 'analysis-link analysis-trajectory-day');
          const opportunity = player?.inOpportunities ? player.inOpportunities : player ? '0（无可分析入向）' : '已出局';
          return [
            dayLabel, opportunity,
            trajectoryCell(day, player, 'support'), trajectoryCell(day, player, 'suspect'),
            targetNomination ? evidenceLink(targetNomination, name(targetNomination.actor) + ' · ' + targetNomination.timestamp) : '—'
          ];
        }));
      table.classList.add('analysis-trajectory-table');
      table.querySelectorAll('tbody tr')[days.findIndex(day => day.day === selectedDay)]?.setAttribute('aria-current', 'true');
      const host = $('#analysis-trajectory-days');
      const hadDayFocus = host.contains(document.activeElement) && document.activeElement.classList.contains('analysis-trajectory-day');
      host.replaceChildren(table);
      if (hadDayFocus) host.querySelector('tr[aria-current="true"] .analysis-trajectory-day')?.focus({preventScroll: true});
    }

    function within(day) {
      if (!withinDays.has(day)) withinDays.set(day, window.AnalysisChanges.withinDayChanges(data, frames, day));
      return withinDays.get(day);
    }

    function compare(day) {
      const i = days.findIndex(item => item.day === day);
      if (i < 1) return null;
      if (!comparisons.has(day)) comparisons.set(day, window.AnalysisChanges.compareDays(days[i - 1], days[i]));
      return comparisons.get(day);
    }

    function renderChanges() {
      const host = $('#analysis-changes');
      const toolbar = el('div', 'analysis-detail-toolbar');
      const modeLabel = el('label', '', '时间窗口 ');
      const modeSelect = el('select');
      options(modeSelect, [['within', '当日发言'], ['across', '与上一白天比较']], mode);
      modeSelect.addEventListener('change', () => {
        mode = modeSelect.value;
        changeFilter = 'all';
        renderChanges();
        host.querySelector('select')?.focus();
      });
      modeLabel.append(modeSelect);
      toolbar.append(modeLabel);
      host.replaceChildren(toolbar);
      let rows;
      if (mode === 'within') {
        host.append(note('按发言顺序查看首次表达、反转、撤回与未定。点击时间核对原话。'));
        rows = within(selectedDay);
      } else {
        const comparison = compare(selectedDay);
        if (!comparison?.available) {
          host.append(note(comparison ? '相邻白天缺少共同可分析的方向。' : '本局从第 1 天开始，暂无上一白天可比较。'));
          return;
        }
        rows = [...comparison.rows, ...comparison.excludedEdges];
        host.append(note(comparison.comparableCount + ' 个共同可分析方向。' + comparison.excludedEdges.length + ' 条方向因出局或观测条件变化而排除。'));
        host.append(renderTable('相邻白天关系重合度', ['关系', '再次表达', '进入该关系层', '未再表达', '转为相反立场', '保留率', '重合度（Jaccard）'],
          Object.entries(layers).map(([layer, label]) => {
            const s = comparison.layers[layer];
            return [label, s.retained, s.formed, s.notReexpressed, s.reversedOut,
              s.retention == null ? '—' : pct(s.retention) + ' (' + s.retained + '/' + s.beforeCount + ')',
              s.jaccard == null ? '—' : pct(s.jaccard) + ' (' + s.retained + '/' + s.union + ')'];
          })));
      }
      if (!rows.length) {
        host.append(note('这个时间窗口没有可列出的关系变化。'));
        return;
      }
      const filterLabel = el('label', '', '变化类型 ');
      const filter = el('select');
      options(filter, [['all', '全部类型'], ...Object.entries(changes).filter(([kind]) => rows.some(row => row.kind === kind))], changeFilter);
      if (!filter.value) filter.value = changeFilter = 'all';
      filter.addEventListener('change', () => {
        changeFilter = filter.value;
        renderChanges();
        host.querySelectorAll('select')[1]?.focus();
      });
      filterLabel.append(filter);
      toolbar.append(filterLabel);
      const shown = rows.filter(row => changeFilter === 'all' || row.kind === changeFilter);
      toolbar.append(el('span', 'analysis-muted', shown.length + ' 条记录'));
      const edgeCell = (edge, fallbackIndex) => {
        if (!edge && Number.isInteger(fallbackIndex)) return button(frames[fallbackIndex].timestamp, () => go(fallbackIndex));
        if (!edge) return '—';
        const span = el('span', 'analysis-evidence');
        span.append(el('span', edge.layer, layers[edge.layer] || (edge.layer === 'undetermined' ? '未定' : '撤回')), evidenceLink(edge));
        return span;
      };
      host.append(renderTable('关系变化明细', ['发言者', '评价对象', '变化', '此前', '此后'], shown.map(row => [
        name(row.source), name(row.target),
        row.kind === 'excluded' ? ({departure: '出局，排除', undetermined: '明确未定，排除'}[row.reason] ?? '观测条件变化，排除') : changes[row.kind],
        edgeCell(row.before), edgeCell(row.after ?? (row.trigger?.layer ? row.trigger : null), mode === 'within' && row.kind === 'excluded' ? row.index : null)
      ])));
    }

    function stanceList(edges) {
      if (!edges?.length) return '—';
      const wrap = el('span', 'analysis-evidence');
      for (const edge of edges) wrap.append(evidenceLink(edge, name(edge.target) + ' · ' + edge.timestamp));
      return wrap;
    }

    function renderBallots() {
      const host = $('#analysis-ballots');
      const rounds = ballots.filter(ballot => ballot.day === selectedDay);
      host.replaceChildren();
      if (!rounds.length) {
        host.append(note('这个白天没有实际投票记录。'));
        return;
      }
      const ballot = rounds[ballotIndex] ?? rounds[0];
      const toolbar = el('div', 'analysis-detail-toolbar');
      const label = el('label', '', '票型 ');
      const choice = el('select');
      options(choice, rounds.map((item, i) => [i, ballotName(item.ballotType) + ' 第 ' + item.round + ' 轮 · ' + item.timestamp]), ballotIndex);
      choice.addEventListener('change', () => {
        ballotIndex = Number(choice.value);
        renderBallots();
        host.querySelector('select')?.focus();
      });
      label.append(choice);
      toolbar.append(label, button('查看投票原话', () => go(ballot.index)));
      if (ballot.nomination) toolbar.append(evidenceLink(ballot.nomination, '警长归票 ' + name(ballot.nomination.target)));
      host.append(toolbar);
      const c = ballot.counts;
      const isExile = ballot.ballotType === 'exile';
      const compareLabel = isExile ? '匹配任一有效怀疑' : '投支持对象';
      const details = [
        '有效投向 ' + c.validVotes + ' 票',
        compareLabel + ' ' + c.matchedVotes + '/' + c.comparableVotes + ' (' + pct(c.matchRate) + ')'
      ];
      if (isExile) details.push('匹配最近有效怀疑 ' + c.latestMatchedVotes + '/' + c.comparableVotes + ' (' + pct(c.latestMatchRate) + ')');
      if (ballot.nomination) details.push('跟随归票 ' + c.followedNomination + '/' + c.nominationVotes);
      host.append(el('p', 'analysis-ballot-summary', details.join('　·　')));
      const method = ballot.ballotType === 'sheriff'
        ? '匹配率以对投向有明确支持或怀疑的有效选警票为分母。'
        : '两个口径的分母都是票前仍有明确怀疑对象的有效放逐票。「任一」纳入所有仍有效的怀疑对象。「最近」只纳入其中在最近一次发言中被怀疑的对象，同段多对象并列计算。';
      host.append(note((ballot.preTimestamp ? '票前截点 ' + ballot.preTimestamp + '。' : '') + method +
        (ballot.nomination ? '归票比例按其他玩家的有效投向计算。' : '')));
      host.append(renderTable('投票前立场与实际投向', ['投票者', '票前怀疑对象', '其中最近表达的对象', '实际投向', '投向的票前立场', '结论',
        ...(isExile ? ['匹配最近有效怀疑'] : []), '跟随归票'],
        ballot.rows.map(row => [
          name(row.voter), stanceList(row.suspects), stanceList(row.latestSuspects),
          row.target ? evidenceLink(row.vote, name(row.target)) : ballotStatuses[row.status] ?? row.action,
          row.stance ? evidenceLink(row.stance, layers[row.stance.layer] + ' · ' + row.stance.timestamp)
            : row.status === 'undetermined' ? evidenceLink(row.judgment, '未定 · ' + row.judgment.timestamp) : '—',
          ballotStatuses[row.status] ?? row.status,
          ...(isExile ? [row.latestSuspectMatch == null ? '—' : row.latestSuspectMatch ? '是' : '否'] : []),
          row.followsNomination == null ? '—' : row.followsNomination ? '是' : '否'
        ])));
    }

    function renderPanel() {
      for (const id of ['players', 'trajectory', 'changes', 'ballots']) {
        $('#analysis-' + id).hidden = panel !== id;
        $('[data-analysis-panel="' + id + '"]').setAttribute('aria-pressed', String(panel === id));
      }
      if (panel === 'players') renderPlayers();
      if (panel === 'trajectory') renderTrajectory();
      if (panel === 'changes') renderChanges();
      if (panel === 'ballots') renderBallots();
    }

    function render() {
      $('#analysis-context').textContent = data.title + ' · ' + dayName(selectedDay) + ' · 快照 ' + time(current());
      drawChart();
      renderSummary();
      renderPanel();
    }

    const evidenceFields = edge => [
      edge?.layer ?? edge?.relation, edge?.utterance_id, edge?.timestamp,
      edge?.event?.event_id ?? edge?.event_id, edge?.quote ?? edge?.evidence_quote
    ];
    const evidenceHeaders = prefix => ['layer', 'utterance', 'time', 'event_id', 'quote'].map(key => prefix + '_' + key);

    function exportPlayers() {
      return [['对局', '白天', '快照时间', '玩家ID', '玩家', '在场人数', '入向机会', '出向机会',
        '支持入度', '支持出度', '怀疑入度', '怀疑出度', '标准化支持入度', '标准化支持出度', '标准化怀疑入度', '标准化怀疑出度', '可分析'],
        ...days.flatMap(day => (day.players.length ? day.players : [{}]).map(p => [
          data.game_id, day.day, time(day), p.id, p.id ? name(p.id) : '', day.aliveCount, p.inOpportunities, p.outOpportunities,
          p.supportIn, p.supportOut, p.suspectIn, p.suspectOut, ratio(p.supportIn, p.inOpportunities),
          ratio(p.supportOut, p.outOpportunities), ratio(p.suspectIn, p.inOpportunities), ratio(p.suspectOut, p.outOpportunities), day.available
        ]))];
    }

    function exportStructure() {
      return [['对局', '白天', '快照时间', '在场人数', '有效方向', '关系层', '边数', '密度', '入度中心势',
        '中心势理论最大差值', '互惠率', '可判断反向的边数', '互惠玩家对数', '可分析'],
        ...days.flatMap(day => Object.entries(layers).map(([key, label]) => {
          const layer = day[key];
          return [data.game_id, day.day, time(day), day.aliveCount, day.opportunityCount, label,
            layer?.edges, layer?.density, layer?.centralization, layer?.centralizationMaximum,
            layer?.reciprocity, layer?.reciprocityOpportunities, layer?.mutualPairs, day.available];
        }))];
    }

    function exportChanges() {
      const header = ['对局', '白天', '窗口', '共同可分析方向', '发言者ID', '评价对象ID', '变化类型', '排除原因',
        ...evidenceHeaders('before'), ...evidenceHeaders('after'), '变化触发段', '层', '上日边数', '当日边数',
        '保留', '进入层', '未再表达', '转入', '转出', '并集', '保留率', '重合度', '可比较'];
      const rows = [header];
      const base = (day, scope, count) => [data.game_id, day, scope, count];
      const append = (prefix, row) => rows.push([...prefix,
        row.source, row.target, row.kind, row.reason, ...evidenceFields(row.before), ...evidenceFields(row.after), row.trigger?.utterance_id]);
      for (const day of days) {
        const previous = compare(day.day);
        for (const row of within(day.day)) append(base(day.day, '当日发言', null), row);
        if (!previous) continue;
        const prefix = base(day.day, '与上一白天比较', previous.comparableCount);
        for (const row of [...previous.rows, ...previous.excludedEdges]) append(prefix, row);
        for (const key of Object.keys(layers)) {
          const s = previous.layers[key];
          rows.push([...prefix, ...Array(15).fill(''), key, s.beforeCount, s.afterCount,
            s.retained, s.formed, s.notReexpressed, s.reversedIn, s.reversedOut, s.union, s.retention, s.jaccard, previous.available]);
        }
      }
      return rows;
    }

    function exportBallots() {
      return [['对局', '白天', '票型', '轮次', '公布时间', '票前截点', '投票记录ID', '投票证据段', '投票者ID',
        '实际目标ID', '行动', '对照分类', '票前怀疑对象及证据段', '最近怀疑对象及证据段', '归票目标ID', '是否跟随归票',
        ...evidenceHeaders('target_stance'), '本轮有效投向', '匹配分子', '匹配分母', '匹配率', '跟随归票分子', '跟随归票分母',
        '匹配最近有效怀疑', '最近怀疑匹配分子', '最近怀疑匹配分母', '最近怀疑匹配率'],
        ...ballots.flatMap(b => b.rows.map(row => [
          data.game_id, b.day, ballotName(b.ballotType), b.round, b.timestamp, b.preTimestamp, row.vote.vote_id,
          b.utteranceId, row.voter, row.target, row.action, ballotStatuses[row.status] ?? row.status,
          row.suspects?.map(edge => edge.target + '@' + edge.utterance_id).join('|'),
          row.latestSuspects?.map(edge => edge.target + '@' + edge.utterance_id).join('|'),
          b.nomination?.target, row.followsNomination,
          ...evidenceFields(row.stance ?? (row.status === 'undetermined' ? row.judgment : null)),
          b.counts.validVotes, b.counts.matchedVotes, b.counts.comparableVotes, b.counts.matchRate,
          b.counts.followedNomination, b.counts.nominationVotes,
          row.latestSuspectMatch, b.counts.latestMatchedVotes, b.ballotType === 'exile' ? b.counts.comparableVotes : null,
          b.counts.latestMatchRate
        ]))];
    }

    const exports = {
      players: ['玩家统计', exportPlayers], structure: ['每日结构', exportStructure],
      changes: ['关系变化', exportChanges], ballots: ['投票对照', exportBallots]
    };
    $('#analysis-open-snapshot').addEventListener('click', () => go(current().index));
    $('#analysis-export').addEventListener('click', () => {
      const [label, rows] = exports[exportType.value];
      const table = rows();
      const width = table[0].length;
      const padded = table.map(row => [...row, ...Array(Math.max(0, width - row.length)).fill('')]);
      download(data.game_id + '_' + label + '.csv', csv(padded), 'text/csv;charset=utf-8');
      toast('已导出本局' + label);
    });
    daySelect.addEventListener('change', () => selectDay(Number(daySelect.value), true));
    $('#analysis-metric').addEventListener('change', drawChart);
    trajectoryPlayer.addEventListener('change', renderTrajectory);
    document.querySelectorAll('[data-analysis-panel]').forEach(button => {
      button.addEventListener('click', () => {
        panel = button.dataset.analysisPanel;
        if (exports[panel]) exportType.value = panel;
        renderPanel();
      });
    });
    $('#analysis-method-content').append(
      note('每日快照使用关系回放的同一截点。密度为明确边数除以可分析方向数，对应 Excel 中 analysis_known_mask 的合计。双方须在场且座位不同，来源玩家截至快照有当日的公开发言记录，且该方向未被明确标为未定。'),
      note('入度中心势比较各玩家入度与当日最高入度的差距之和。标准化分母为（有入向机会的玩家数 − 1）乘以最大入向机会数。互惠率只在反向可观察的边中计算，同层互惠的一对计两条边。'),
      note('跨天比较只使用两天均可分析的方向。重合度为同层交集除以并集，前一天的明确边在下一天没有再次出现时列为未再表达，明确转为相反立场时列为反转。'),
      note('投票以票前公开状态为依据。弃票、漏报、无资格和待核查投票保留在明细中。支持、怀疑与投票按现有人工复核和编码记录计算。')
    );

    return {setGame};
  }

  window.AnalysisView = {create};
})();
