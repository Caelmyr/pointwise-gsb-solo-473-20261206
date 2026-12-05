export const nodes = Object.freeze({A:Object.freeze([0,0]),B:Object.freeze([4,0]),C:Object.freeze([0,3]),D:Object.freeze([4,3])});
export const fixities = Object.freeze({A:Object.freeze([true,true]),B:Object.freeze([false,true]),C:Object.freeze([false,false]),D:Object.freeze([false,false])});
export const layouts = Object.freeze(['AD','BC']);
export const modulus = 100;
export const loadVector = Object.freeze([6,-8]);
const frameBars = Object.freeze(['AB','AC','BD','CD']);

export function memberIds(layout) {
  if (!layouts.includes(layout)) throw new RangeError('Choose an installed diagonal.');
  return [...frameBars, layout];
}

export function config(layout, heavy = '') {
  const ids=memberIds(layout);
  if (heavy !== '' && !ids.includes(heavy)) throw new RangeError('The heavy bar must belong to this frame.');
  return Object.freeze({layout,heavy});
}

export function stockOf(setup) {
  const {layout,heavy}=config(setup.layout,setup.heavy);
  return memberIds(layout).map(id=>({id,a:id[0],b:id[1],area:id===heavy?2:1,modulus}));
}
