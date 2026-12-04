(function(root, factory){
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StanceLayout = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function(){
  'use strict';

  const maxOffset = 220;
  const spacing = {x: 138, y: 112};
  const padding = 36;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function constrain(node) {
    const dx = node.x - node.base.x, dy = node.y - node.base.y;
    const ratio = Math.min(1, maxOffset / (Math.hypot(dx, dy) || 1));
    node.x = clamp(node.base.x + dx * ratio, 119, 741);
    node.y = clamp(node.base.y + dy * ratio, 77, 663);
  }

  function separate(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) + Math.abs(dy) < 1e-8) {
          dx = b.base.x - a.base.x || .01;
          dy = b.base.y - a.base.y;
          const length = Math.hypot(dx, dy);
          dx /= length;
          dy /= length;
        }
        const distance = Math.hypot(dx / spacing.x, dy / spacing.y);
        if (distance >= 1) continue;
        const shift = (1 / distance - 1) * .5;
        a.x -= dx * shift;
        a.y -= dy * shift;
        b.x += dx * shift;
        b.y += dy * shift;
        constrain(a);
        constrain(b);
      }
    }
  }

  function positions(basePositions, groups, previousPositions) {
    const byId = new Map([...basePositions].map(([id, base]) => {
      const previous = previousPositions?.get(id);
      const anchor = previous && Number.isFinite(previous.x) && Number.isFinite(previous.y)
        ? {x: .7 * base.x + .3 * previous.x, y: .7 * base.y + .3 * previous.y}
        : base;
      return [id, {x:anchor.x, y:anchor.y, base, anchor, clusters:[]}];
    }));
    const memberships = [...new Set(groups.map(group => [...new Set(group.members)]
      .filter(id => byId.has(id)).sort().join('|')))].sort();
    const clusters = memberships.map(key => key.split('|')).filter(ids => ids.length >= 2).map(ids => {
      const cluster = {nodes:ids.map(id => byId.get(id)), x:0, y:0};
      for (const node of cluster.nodes) node.clusters.push(cluster);
      return cluster;
    });
    if (!clusters.length) return new Map(basePositions);

    const nodes = [...byId.values()];
    for (let iteration = 0; iteration < 44; iteration++) {
      for (const cluster of clusters) {
        const count = cluster.nodes.length;
        cluster.x = cluster.nodes.reduce((sum, node) => sum + node.x, 0) / count;
        cluster.y = cluster.nodes.reduce((sum, node) => sum + node.y, 0) / count;
      }
      for (const node of nodes) {
        const count = node.clusters.length;
        if (count) {
          // Average every membership so a node can occupy the overlap of its groups.
          const groupX = node.clusters.reduce((sum, group) => sum + group.x, 0) / count;
          const groupY = node.clusters.reduce((sum, group) => sum + group.y, 0) / count;
          node.x += .21 * (node.anchor.x - node.x) + .48 * (groupX - node.x);
          node.y += .21 * (node.anchor.y - node.y) + .48 * (groupY - node.y);
        } else {
          node.x += .32 * (node.base.x - node.x);
          node.y += .32 * (node.base.y - node.y);
        }
        constrain(node);
      }
      separate(nodes);
    }
    for (let iteration = 0; iteration < 16; iteration++) separate(nodes);

    return new Map([...byId].map(([id, node]) => [id, {x:node.x, y:node.y, angle:node.base.angle}]));
  }

  function turn(a, b, c) {
    return (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
  }

  function halfHull(points) {
    const vertices = [];
    for (const point of points) {
      while (vertices.length >= 2 && turn(vertices.at(-2), vertices.at(-1), point) <= 0) vertices.pop();
      vertices.push(point);
    }
    return vertices.slice(0, -1);
  }

  function hullPath(members, positionMap) {
    const points = [...new Set(members)].map(id => positionMap.get(id)).filter(Boolean)
      .sort((a,b) => a.x-b.x || a.y-b.y)
      .filter((point,i,all) => !i || point.x !== all[i-1].x || point.y !== all[i-1].y);
    if (points.length < 2) return '';
    const vertices = [...halfHull(points), ...halfHull([...points].reverse())];
    const normals = vertices.map((point, i) => {
      const next = vertices[(i+1)%vertices.length];
      const dx = next.x - point.x, dy = next.y - point.y;
      const length = Math.hypot(dx,dy);
      return {x:padding*dy/length, y:-padding*dx/length};
    });
    const offset = (point, normal) => (point.x+normal.x).toFixed(1) + ',' + (point.y+normal.y).toFixed(1);
    const segments = vertices.map((point,i) => {
      const start = offset(point, normals.at(i-1));
      return (i ? 'L' : 'M') + start + `A${padding},${padding} 0 0 1 ` + offset(point,normals[i]);
    });
    return segments.join('') + 'Z';
  }

  return {positions, hullPath};
});
