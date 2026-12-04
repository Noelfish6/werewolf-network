const test = require('node:test');
const assert = require('node:assert/strict');
const {positions, hullPath} = require('../dist/stance-layout.js');

function seats() {
  return new Map(Array.from({length:12}, (_, index) => {
    const angle = -Math.PI/2 + index * Math.PI/6;
    return [String(index+1), {x:430+263*Math.cos(angle), y:370+263*Math.sin(angle), angle}];
  }));
}

const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);

test('overlapping groups draw distant members closer while preserving one position per seat', () => {
  const base = seats();
  const groups = [{members:['1','4','8']},{members:['4','9','11']}];
  const first = positions(base, groups);
  assert.deepEqual(positions(base, [...groups].reverse()), first);
  assert.deepEqual([...first.keys()], [...base.keys()]);
  assert.ok(distance(first.get('1'), first.get('8')) < 0.8 * distance(base.get('1'), base.get('8')));
  assert.ok(distance(first.get('4'), first.get('9')) < 0.8 * distance(base.get('4'), base.get('9')));
  assert.ok(distance(first.get('12'), base.get('12')) < 95);

  const nextGroups = [{members:['1','4','8','9']},{members:['4','9','11']}];
  const next = positions(base, nextGroups, first);
  assert.deepEqual(positions(base, nextGroups, first), next);
  assert.ok(distance(next.get('4'), first.get('4')) < 80);
});

test('crowded overlapping groups retain safe coordinates and room between discs', () => {
  const base = seats();
  const all = [...base.keys()];
  const dense = all.map((_, i) => ({members:all.filter((_, j) => (i+j)%4 !== 0)}));
  const crowded = positions(base, dense);
  for (const [id, point] of crowded) {
    assert.ok(point.x>=105 && point.x<=755 && point.y>=60 && point.y<=680);
    assert.ok(distance(point, base.get(id)) <= 220.01);
    for (const [other, position] of crowded) if (id!==other) assert.ok(distance(point, position)>72);
  }
  assert.deepEqual(positions(base, [], crowded), base);
});

test('member padding produces closed rounded hulls for two and collinear members', () => {
  const at = new Map([['a',{x:100,y:100}],['b',{x:200,y:100}],['c',{x:150,y:100}],['other',{x:800,y:650}]]);
  const capsule = hullPath(['a','b'], at);
  assert.match(capsule, /^M.*A.*A.*Z$/);
  assert.equal(hullPath(['b','a','c'], at), capsule);
  assert.equal(hullPath(['a'], at), '');
  assert.doesNotMatch(capsule, /NaN|Infinity|800|650/);
  at.set('c',{x:150,y:175});
  const triangle = hullPath(['a','b','c'], at);
  assert.equal((triangle.match(/A/g)||[]).length,3);
});
