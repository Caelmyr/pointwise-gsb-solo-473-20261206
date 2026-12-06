import { solve } from './stiffness.mjs';

const clean = value => Math.abs(value) < 1e-10 ? 0 : value;
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);

/**
 * Small-displacement linear-elastic pin-jointed frame analysis.
 *
 * Conventions (kept identical to the original Rivet Frame bench):
 *  - nominal coordinates in `nodes` define geometry; member stiffness uses the
 *    NOMINAL length k = E*A/L_nominal.
 *  - a member may carry `offset` = stress-free length minus nominal length
 *    (the AD overlength). Its signed axial force is
 *    N = k * (axis . u - offset), tension positive.
 *  - `fixities[id] = [fxFixed, fyFixed]` prescribe zero displacement.
 *  - `prescribed` maps a global degree-of-freedom index to a known nonzero
 *    displacement (used by the receiving station's measured B horizontal lock).
 *  - returned reactions are support forces ON the frame; for an initial offset
 *    the equivalent initial-strain load F0 = sum(k*offset*axis) is subtracted,
 *    so assembly-only lack-of-fit gives the true (self-equilibrated) reactions.
 */
export function analyzeFrame({ nodes, fixities, members, loads = {}, prescribed = {} }) {
  const ids = Object.keys(nodes);
  const indexOf = id => ids.indexOf(id) * 2;
  const dofs = ids.length * 2;
  const K = Array.from({ length: dofs }, () => Array(dofs).fill(0));
  const force = Array(dofs).fill(0);
  for (const id of ids) {
    const [fx, fy] = loads[id] ?? [0, 0];
    force[indexOf(id)] = fx;
    force[indexOf(id) + 1] = fy;
  }
  const initialLoad = Array(dofs).fill(0);

  const elements = members.map(member => {
    const { a, b, area, modulus = 100, offset = 0 } = member;
    const [ax, ay] = nodes[a];
    const [bx, by] = nodes[b];
    const length = Math.hypot(bx - ax, by - ay);
    if (!length || !Number.isFinite(area) || area <= 0 ||
        !Number.isFinite(modulus) || modulus <= 0 || !Number.isFinite(offset)) {
      throw new RangeError('Invalid physical member.');
    }
    const c = (bx - ax) / length;
    const s = (by - ay) / length;
    const axis = [-c, -s, c, s];
    const indices = [indexOf(a), indexOf(a) + 1, indexOf(b), indexOf(b) + 1];
    const stiffness = modulus * area / length; // EA / nominal L
    for (const [i, gi] of indices.entries()) {
      for (const [j, gj] of indices.entries()) K[gi][gj] += stiffness * axis[i] * axis[j];
      initialLoad[gi] += stiffness * offset * axis[i];
    }
    return { ...member, length, axis, indices, stiffness, offset };
  });

  const u = Array(dofs).fill(0);
  const prescribedMap = new Map();
  ids.forEach(id => {
    const [fx, fy] = fixities[id] ?? [false, false];
    if (fx) prescribedMap.set(indexOf(id), 0);
    if (fy) prescribedMap.set(indexOf(id) + 1, 0);
  });
  for (const [dof, value] of Object.entries(prescribed)) {
    const d = Number(dof);
    if (!Number.isInteger(d) || d < 0 || d >= dofs || !Number.isFinite(value)) {
      throw new RangeError('Invalid prescribed support position.');
    }
    prescribedMap.set(d, value);
  }
  for (const [d, value] of prescribedMap) u[d] = value;

  const prescribedDofs = [...prescribedMap.keys()];
  const free = Array.from({ length: dofs }, (_, i) => i).filter(d => !prescribedMap.has(d));
  const rhs = free.map(row => {
    let value = force[row] + initialLoad[row];
    for (const p of prescribedDofs) value -= K[row][p] * u[p];
    return value;
  });
  const solved = solve(free.map(row => free.map(col => K[row][col])), rhs);
  free.forEach((global, local) => { u[global] = solved[local]; });

  const ku = K.map((row, index) => dot(row, u));
  const reactions = ku.map((value, index) => clean(value - force[index] - initialLoad[index]));

  const at = vector => Object.fromEntries(ids.map(id =>
    [id, [vector[indexOf(id)], vector[indexOf(id) + 1]]]));

  const bars = elements.map(element => {
    const nominalStretch = dot(element.axis, element.indices.map(index => u[index]));
    const elongation = nominalStretch - element.offset; // elastic extension
    const axial = clean(element.stiffness * elongation);
    return {
      id: element.id, a: element.a, b: element.b, area: element.area, modulus: element.modulus,
      length: element.length, stiffness: element.stiffness, offset: element.offset,
      nominalStretch: clean(nominalStretch), elongation: clean(elongation),
      stretch: clean(elongation), axial, stress: axial / element.area,
    };
  });

  return {
    displacements: at(u),
    reactions: at(reactions),
    bars,
    externalWork: clean(dot(force, u)),
    strainEnergy: clean(0.5 * bars.reduce((sum, bar) => sum + bar.axial * bar.elongation, 0)),
  };
}
