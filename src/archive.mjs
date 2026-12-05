import {loadStep,setFrame} from './bench.mjs';
const schema='rivet-frame/load@1';
export function saveFrame(state) {
  return JSON.stringify({schema,config:state.config,events:Array(state.steps).fill('load')});
}
export function openFrame(text) {
  if(typeof text!=='string' || text.length>15000) throw new RangeError('Invalid balance file.');
  const file=JSON.parse(text);
  if(file?.schema!==schema || !Array.isArray(file.events) || file.events.length>2 || file.events.some(x=>x!=='load') ||
     !file.config || !Object.hasOwn(file.config,'layout') || !Object.hasOwn(file.config,'heavy')) throw new Error('Invalid original frame record.');
  return file.events.reduce(loadStep,setFrame(file.config.layout,file.config.heavy));
}
