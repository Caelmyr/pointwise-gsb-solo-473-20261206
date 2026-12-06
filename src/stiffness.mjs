export function solve(matrix, vector) {
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  const n = vector.length;
  const threshold = Math.max(...matrix.flat().map(Math.abs)) * 1e-12;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) <= threshold) throw new RangeError('Unsupported frame motion.');
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let row = col + 1; row < n; row++) {
      const ratio = rows[row][col] / rows[col][col];
      for (let entry = col; entry <= n; entry++) rows[row][entry] -= rows[col][entry] * ratio;
    }
  }
  const result = Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    const used = result.slice(row+1).reduce((sum,value,index)=>sum+rows[row][row+1+index]*value,0);
    result[row] = (rows[row][n] - used) / rows[row][row];
  }
  return result;
}

const clean = value => Math.abs(value) < 1e-10 ? 0 : value;
const dot = (a,b) => a.reduce((sum,value,index)=>sum+value*b[index],0);

export function equilibrate(nodes, fixities, members, loads) {
  const ids=Object.keys(nodes);
  const indexOf=id=>ids.indexOf(id)*2;
  const dofs=ids.length*2;
  const fixed=ids.flatMap(id=>fixities[id]);
  const free=fixed.flatMap((fixed,index)=>fixed?[]:[index]);
  const force=ids.flatMap(id=>loads[id]??[0,0]);
  const K=Array.from({length:dofs},()=>Array(dofs).fill(0));
  const elements=members.map(member=>{
    const {a,b,area,modulus}=member;
    const [ax,ay]=nodes[a], [bx,by]=nodes[b];
    const length=Math.hypot(bx-ax,by-ay);
    if(!length || !Number.isFinite(area) || area<=0 || !Number.isFinite(modulus) || modulus<=0) throw new RangeError('Invalid physical member.');
    const c=(bx-ax)/length, s=(by-ay)/length;
    const axis=[-c,-s,c,s];
    const indices=[indexOf(a),indexOf(a)+1,indexOf(b),indexOf(b)+1];
    const stiffness=modulus*area/length;
    for(const [i,gi] of indices.entries()) for(const [j,gj] of indices.entries()) K[gi][gj]+=stiffness*axis[i]*axis[j];
    return {...member,length,axis,indices,stiffness};
  });
  const reduced=free.map(row=>free.map(col=>K[row][col]));
  const actual=solve(reduced,free.map(index=>force[index]));
  const u=Array(dofs).fill(0);
  free.forEach((global,local)=>{u[global]=actual[local];});
  const reactions=K.map((row,index)=>clean(dot(row,u)-force[index]));
  const at=(vector)=>Object.fromEntries(ids.map(id=>[id,vector.slice(indexOf(id),indexOf(id)+2)]));
  const bars=elements.map(({axis,indices,stiffness,...member})=>{
    const stretch=clean(dot(axis,indices.map(index=>u[index])));
    const axial=clean(stiffness*stretch);
    return {...member,stretch,axial,stress:axial/member.area};
  });
  return {displacements:at(u),reactions:at(reactions),bars,work:clean(dot(force,u)),
    material:bars.reduce((sum,bar)=>sum+bar.area*bar.length,0)};
}
