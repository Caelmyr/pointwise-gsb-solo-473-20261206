import {config, fixities, loadVector, nodes, stockOf} from './stock.mjs';
import {equilibrate} from './stiffness.mjs';

export function setFrame(layout,heavy) {
  return Object.freeze({config:config(layout,heavy),steps:0});
}

export function loadStep(state) {
  if(state.steps===2) return state;
  return Object.freeze({config:state.config,steps:state.steps+1});
}

export function readFrame(state) {
  const load=loadVector.map(value=>value*state.steps/2);
  const calculation=equilibrate(nodes,fixities,stockOf(state.config),{D:load});
  return {config:state.config,steps:state.steps,load,calculation,full:state.steps===2};
}
