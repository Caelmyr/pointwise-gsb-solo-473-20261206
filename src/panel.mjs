import {loadStep,readFrame,setFrame} from './bench.mjs';
import {barPlate,footPlate} from './records.mjs';

const fmt=(x,decimals=3)=>(Math.abs(x)<5e-9?0:x).toFixed(decimals);

export function operate(state,action) {
  if(action.type==='set') return setFrame(action.layout,action.heavy);
  if(action.type==='load') return loadStep(state);
  throw new RangeError('Unknown physical control.');
}

export function panel(state) {
  const frame=readFrame(state);
  const plate=footPlate(frame);
  return {frame,plate,bars:barPlate(frame),loaded:frame.full,
    labels:{step:String(frame.steps),load:frame.load.join(', '),material:fmt(frame.calculation.material,2),
      work:fmt(frame.calculation.work,5),'d-shift':frame.calculation.displacements.D.map(x=>fmt(x)).join(', '),
      supportA:plate.A.map(x=>fmt(x,2)).join(', '),supportB:plate.B.map(x=>fmt(x,2)).join(', ')}};
}
