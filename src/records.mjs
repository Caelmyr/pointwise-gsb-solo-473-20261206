const number=value=>(Math.abs(value)<5e-10?0:value).toFixed(9);

export function footPlate(reading) {
  const {load,calculation:{reactions}}=reading;
  return {load:load.map(x=>Number(number(x))),A:reactions.A.map(x=>Number(number(x))),B:reactions.B.map(x=>Number(number(x)))};
}

export function barPlate(reading) {
  const {calculation}=reading;
  return calculation.bars.map(bar=>({id:bar.id,a:bar.a,b:bar.b,area:bar.area,axial:bar.axial,
    kind:bar.axial===0?'zero':bar.axial>0?'tension':'compression'}));
}

export function barCsv(reading) {
  const {config,steps,load,calculation}=reading;
  const header='brace,load_steps,fx,fy,bar,a,b,area,length,stretch,axial,stress';
  const rows=calculation.bars.map(bar=>[config.layout,steps,...load,bar.id,bar.a,bar.b,bar.area,number(bar.length),
    number(bar.stretch),number(bar.axial),number(bar.stress)].join(','));
  return `${[header,...rows].join('\n')}\n`;
}
