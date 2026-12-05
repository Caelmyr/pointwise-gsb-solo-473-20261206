import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memberIds, config, nodes, fixities, stockOf} from '../src/stock.mjs';
import {equilibrate} from '../src/stiffness.mjs';
import {readFrame,setFrame,loadStep} from '../src/bench.mjs';
import {saveFrame,openFrame} from '../src/archive.mjs';
import {barPlate,footPlate,barCsv} from '../src/records.mjs';
import {operate,panel} from '../src/panel.mjs';

const full = (layout,heavy='') => loadStep(loadStep(setFrame(layout,heavy)));
const tape = (layout,heavy='') => readFrame(full(layout,heavy));
const near = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
const axial = (frame,id) => frame.calculation.bars.find(bar=>bar.id===id).axial;

test('stock | the same supports serve both actual diagonals',()=>{
  assert.deepEqual(memberIds('AD'),['AB','AC','BD','CD','AD']);assert.deepEqual(memberIds('BC'),['AB','AC','BD','CD','BC']);
  assert.deepEqual(fixities.B,[false,true]);
});
test('stock | a nonexistent bar cannot be installed',()=>assert.throws(()=>config('BC','AD')));
test('stock | general panel input cannot name an unlisted layout',()=>assert.throws(()=>config('AC')));
test('stock | one real thicker bar can be placed on an existing bay',()=>{
  const stock=stockOf(config('BC','BD'));assert.equal(stock.filter(bar=>bar.area===2).length,1);
  assert.equal(stock.find(bar=>bar.id==='BD').area,2);
});
test('stock | all real members connect two declared world points',()=>{
  for(const layout of ['AD','BC']) for(const bar of stockOf(config(layout)))assert.ok(nodes[bar.a]&&nodes[bar.b]&&bar.a!==bar.b);
});

test('stiffness | the free roller axis keeps the true horizontal displacement and reactions',()=>{
  const r=tape('BC').calculation;near(r.displacements.B[0],.24);near(r.reactions.B[0],0);near(r.reactions.A[0],-6);
  near(r.reactions.A[1],-4.5);near(r.reactions.B[1],12.5);
});
test('stiffness | exact signed member forces balance every free joint',()=>{
  const r=tape('BC');for(const [id,n] of Object.entries({AB:6,AC:4.5,BD:-8,CD:6,BC:-7.5}))near(axial(r,id),n);
});
test('stiffness | one-bar extension and supported reaction are solved consistently',()=>{
  const r=equilibrate({A:[0,0],B:[4,0]},{A:[true,true],B:[false,true]},[{id:'AB',a:'A',b:'B',area:2,modulus:100}],{B:[10,0]});
  near(r.displacements.B[0],.2);near(r.reactions.A[0],-10);near(r.bars[0].axial,10);
});
test('stiffness | an unconstrained rectangle without diagonal is singular',()=>{
  assert.throws(()=>equilibrate(nodes,fixities,stockOf(config('BC')).filter(bar=>bar.id!=='BC'),{D:[6,-8]}),/Unsupported/);
});
test('stiffness | external work equals the sum of member compliance contributions',()=>{
  const r=tape('BC').calculation;near(r.work,8.22);near(r.work,r.bars.reduce((sum,b)=>sum+b.axial*b.stretch,0));
});

test('bench | reinforcing a statically determinate member changes deflection without changing its force',()=>{
  const initial=tape('BC');const stiff=tape('BC','BC');
  near(axial(initial,'BC'),-7.5);near(axial(stiff,'BC'),-7.5);
  assert.ok(stiff.calculation.work<initial.calculation.work);near(stiff.calculation.work,6.81375);
});
test('bench | a genuine half load has half force and a quarter of full work',()=>{
  const r=readFrame(loadStep(setFrame('BC','BD')));assert.deepEqual(r.load,[3,-4]);near(axial(r,'BC'),-3.75);
  near(r.calculation.work,7.26/4);assert.equal(r.full,false);
});
test('bench | applying load twice caps the nominal load at full',()=>{
  const state=full('AD');assert.equal(loadStep(state),state);assert.deepEqual(readFrame(state).load,[6,-8]);
});
test('bench | zero load gives actual zero member forces',()=>{
  const r=readFrame(setFrame('AD'));assert.equal(r.calculation.work,0);assert.ok(r.calculation.bars.every(bar=>bar.axial===0));
});
test('bench | mass counts the length of the physical section that changed',()=>{
  near(tape('BC','BD').calculation.material,22);near(tape('BC','BC').calculation.material,24);
});

test('records | external plate matches for opposite loaded diagonal signs',()=>{
  const a=tape('AD'),b=tape('BC');assert.deepEqual(footPlate(a),footPlate(b));
  near(axial(a,'AD'),7.5);near(axial(b,'BC'),-7.5);
});
test('records | true zero remains a bar with an actual zero state',()=>{
  assert.equal(barPlate(tape('AD')).find(bar=>bar.id==='AB').kind,'zero');
});
test('records | tape includes stock area and signs from only the current load',()=>{
  const r=readFrame(loadStep(setFrame('BC','BD')));const rows=barCsv(r).trimEnd().split('\n');
  assert.equal(rows.length,6);
  assert.match(rows[3],/^BC,1,3,-4,BD,B,D,2,3\.000000000,/);
  assert.match(rows.at(-1),/,-3\.750000000,-3\.750000000$/);
});
test('records | the bolted anchor pull remains an actual negative number',()=>assert.deepEqual(footPlate(tape('AD')).A,[-6,-4.5]));
test('records | the sign and the named endpoints both distinguish the diagonal',()=>{
  assert.equal(barPlate(tape('AD')).at(-1).kind,'tension');
  const b=barPlate(tape('BC')).at(-1);assert.deepEqual([b.a,b.b,b.kind],['B','C','compression']);
});

test('archive | saved half load resumes to a single genuine full action',()=>{
  const h=loadStep(setFrame('BC','BC'));const reopened=openFrame(saveFrame(h));assert.deepEqual(reopened,h);
  assert.deepEqual(loadStep(reopened),full('BC','BC'));
});
test('archive | zero-load state can be reopened without using a stale load',()=>assert.deepEqual(openFrame(saveFrame(setFrame('AD'))),setFrame('AD')));
test('archive | unsupported source events and third pushes are rejected',()=>{
  const saved=JSON.parse(saveFrame(full('BC')));
  for(const events of [['pretend'],['load','load','load']])assert.throws(()=>openFrame(JSON.stringify({...saved,events})));
});
test('archive | derived full flag has no effect on replay',()=>{
  const saved=JSON.parse(saveFrame(loadStep(setFrame('BC'))));assert.equal(openFrame(JSON.stringify({...saved,full:true,steps:2})).steps,1);
});
test('archive | invalid file cannot become a run',()=>{assert.throws(()=>openFrame('{}'));assert.throws(()=>openFrame('null'));});

test('panel | selecting a real new frame clears actual load and changes diagonal',()=>{
  const r=panel(operate(full('AD'),{type:'set',layout:'BC',heavy:'CD'}));
  assert.equal(r.labels.step,'0');assert.equal(r.bars.at(-1).id,'BC');assert.equal(r.frame.config.heavy,'CD');
});
test('panel | the second actual handle movement finishes the run',()=>{
  const first=operate(setFrame('AD'),{type:'load'});assert.equal(panel(first).loaded,false);
  assert.equal(panel(operate(first,{type:'load'})).loaded,true);
});
test('panel | bad action is not an actual load',()=>assert.throws(()=>operate(setFrame('AD'),{type:'preview'})));

test('panel | material and compliance are both available for two executable choices',()=>{
  assert.equal(panel(full('BC','BD')).labels.work,'7.26000');assert.equal(panel(full('BC','BD')).labels.material,'22.00');
  assert.equal(panel(full('BC','BC')).labels.work,'6.81375');assert.equal(panel(full('BC','BC')).labels.material,'24.00');
});
test('panel | actual fixture readings keep signed and zero support components',()=>{
  assert.equal(panel(full('BC')).labels.supportA,'-6.00, -4.50');assert.equal(panel(full('BC')).labels.supportB,'0.00, 12.50');
});
