(() => {
  'use strict';

  const gameStyles = {
    H1: {color: '#294c92', dash: null, symbol: d3.symbolCircle},
    H3: {color: '#086656', dash: '6 3', symbol: d3.symbolSquare},
    H6: {color: '#973b28', dash: '2 3', symbol: d3.symbolTriangle},
    H8: {color: '#67418a', dash: '8 3 2 3', symbol: d3.symbolDiamond}
  };
  const groups = [
    {title: '支持和怀疑趋势', metrics: [
      ['支持密度', day => day.support], ['怀疑密度', day => day.suspect]
    ]},
    {title: '相邻白天的关系重合度', metrics: [
      ['支持重合度', day => day.overlap?.support], ['怀疑重合度', day => day.overlap?.suspect]
    ]},
    {title: '票前立场与投票的匹配率', metrics: [
      ['放逐票匹配率', day => day.voteRates.exile], ['选警票匹配率', day => day.voteRates.sheriff]
    ]}
  ];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function percentage({rate}) {
    return (rate * 100).toFixed(1) + '%';
  }

  function renderLegend(series) {
    const list = document.querySelector('#comparison-legend');
    for (const game of series) {
      const item = el('li');
      const style = gameStyles[game.id];
      const symbol = d3.select(item).append('svg').attr('viewBox', '0 0 32 14').attr('aria-hidden', 'true');
      symbol.append('line').attr('x1', 1).attr('x2', 31).attr('y1', 7).attr('y2', 7)
        .attr('stroke', style.color).attr('stroke-dasharray', style.dash).attr('stroke-width', 2);
      symbol.append('path').attr('d', d3.symbol(style.symbol, 38)())
        .attr('transform', 'translate(16,7)').attr('fill', style.color);
      item.append(el('span', null, game.title));
      list.append(item);
    }
  }

  function renderChart(series, dayNumbers, title, getMetric, yMax) {
    const figure = el('figure', 'comparison-chart');
    figure.append(el('figcaption', null, title));
    const hasData = series.some(game => game.days.some(day => getMetric(day)?.rate != null));
    if (!hasData) {
      figure.append(el('p', 'comparison-empty', title === '选警票匹配率'
        ? '四局的选警匹配率分母均为 0。逐日明细列出各局有效选警票数。'
        : '四局均无可计算值。'));
      return figure;
    }

    const width = 530, height = 160;
    const x = d3.scalePoint(dayNumbers, [68, 512]).padding(.17);
    const y = d3.scaleLinear([0, yMax], [126, 12]);
    const svg = d3.select(figure).append('svg').attr('viewBox', [0, 0, width, height])
      .attr('role', 'img').attr('aria-label', title + '，按白天比较四局');
    svg.append('g').attr('class', 'analysis-axis').attr('transform', 'translate(51,0)')
      .call(d3.axisLeft(y).tickValues([0, yMax / 2, yMax]).tickSize(-462).tickFormat(d3.format('.0%')));
    svg.append('g').attr('class', 'comparison-day-axis').attr('transform', 'translate(0,126)')
      .call(d3.axisBottom(x).tickSize(0).tickPadding(8).tickFormat(day => '第 ' + day + ' 天'));

    for (const game of series) {
      const style = gameStyles[game.id];
      const dayByNumber = new Map(game.days.map(day => [day.day, day]));
      const points = dayNumbers.map(number => {
        const day = dayByNumber.get(number);
        return {number, aliveCount: day?.aliveCount, metric: day ? getMetric(day) : null};
      });
      const line = d3.line().defined(point => point.metric?.rate != null)
        .x(point => x(point.number)).y(point => y(point.metric.rate));
      svg.append('path').attr('class', 'comparison-series').attr('stroke', style.color)
        .attr('stroke-dasharray', style.dash).attr('d', line(points));
      svg.append('g').selectAll('path').data(points.filter(point => point.metric?.rate != null)).join('path')
        .attr('d', d3.symbol(style.symbol, 55)()).attr('fill', style.color)
        .attr('stroke', 'white').attr('stroke-width', 1)
        .attr('transform', point => 'translate(' + x(point.number) + ',' + y(point.metric.rate) + ')')
        .append('title').text(({number, aliveCount, metric}) =>
          game.title + ' 第 ' + number + ' 天 · ' + aliveCount + ' 人在场 · ' +
          percentage(metric) + '（' + metric.count + '/' + metric.total + '）');
    }
    return figure;
  }

  function renderCharts(series) {
    const dayNumbers = [...new Set(series.flatMap(game => game.days.map(day => day.day)))].sort((a, b) => a - b);
    const densityMax = d3.max(series.flatMap(game => game.days.flatMap(day => [day.support.rate, day.suspect.rate]))) ?? 0;
    const densityScale = Math.max(.1, Math.ceil(densityMax * 10) / 10);
    const host = document.querySelector('#comparison-charts');

    groups.forEach((group, i) => {
      const section = el('section', 'comparison-chart-group');
      const heading = el('h3', null, group.title);
      heading.id = 'comparison-group-' + i;
      section.setAttribute('aria-labelledby', heading.id);
      const grid = el('div', 'comparison-chart-grid');
      for (const [title, selectMetric] of group.metrics) {
        grid.append(renderChart(series, dayNumbers, title, selectMetric, i === 0 ? densityScale : 1));
      }
      section.append(heading, grid);
      host.append(section);
    });
  }

  function ratioCell(metric, missing) {
    const td = el('td');
    td.append(el(metric?.rate == null ? 'span' : 'strong',
      metric?.rate == null ? 'analysis-muted' : '', metric?.rate == null ? missing : percentage(metric)));
    if (metric?.total != null) {
      td.append(el('small', 'comparison-count', metric.count == null ? '分母 ' + metric.total : metric.count + '/' + metric.total));
    }
    return td;
  }

  function renderTable(series, onDay) {
    const table = el('table', 'analysis-table comparison-table');
    table.append(el('caption', 'sr-only', '四局逐日指标。比率下方分数为分子和分母。'));
    const head = el('thead'), header = el('tr');
    [
      '对局', '白天', '在场人数', '可分析方向', '支持密度', '怀疑密度',
      '共同方向', '支持重合度', '怀疑重合度', '放逐匹配', '选警匹配'
    ].forEach(label => {
      const th = el('th', null, label);
      th.scope = 'col';
      header.append(th);
    });
    head.append(header);
    table.append(head);

    for (const game of series) {
      const body = el('tbody');
      game.days.forEach((day, index) => {
        const row = el('tr');
        if (index === 0) {
          const title = el('th', 'comparison-game', game.title);
          title.scope = 'rowgroup';
          title.rowSpan = game.days.length;
          row.append(title);
        }
        const dayCell = el('th', 'comparison-day');
        dayCell.scope = 'row';
        const link = el('button', 'analysis-link', '第 ' + day.day + ' 天');
        link.type = 'button';
        link.setAttribute('aria-label', '查看' + game.title + '第 ' + day.day + ' 天分析');
        link.addEventListener('click', () => onDay(game.id, day.day, day.index));
        dayCell.append(link, el('small', 'comparison-count', day.timestamp));
        row.append(dayCell, el('td', null, day.aliveCount + ' 人'), el('td', null, day.opportunityCount));
        row.append(ratioCell(day.support, '无可分析方向'), ratioCell(day.suspect, '无可分析方向'));
        row.append(el('td', null, day.overlap?.comparableCount ?? '—'));
        const overlapMissing = day.overlap?.available ? '并集为空' : day.overlap ? '不可比较' : '首日';
        row.append(ratioCell(day.overlap?.support, overlapMissing), ratioCell(day.overlap?.suspect, overlapMissing));
        for (const type of ['exile', 'sheriff']) {
          const metric = day.voteRates[type];
          const cell = ratioCell(metric, metric ? '无可比票' : '无票型');
          if (metric) cell.append(el('small', 'comparison-count', metric.validVotes + ' 张有效投向'));
          row.append(cell);
        }
        body.append(row);
      });
      table.append(body);
    }
    document.querySelector('#comparison-table').replaceChildren(table);
  }

  function create({games, onDay}) {
    let rendered = false;
    document.querySelector('#comparison-show-table').addEventListener('click', () => {
      document.querySelector('#comparison-table-title').focus();
    });
    return {
      render() {
        if (rendered) return;
        const series = window.AnalysisComparison.buildComparison(games);
        renderLegend(series);
        renderCharts(series);
        renderTable(series, onDay);
        rendered = true;
      }
    };
  }

  window.ComparisonView = {create};
})();
