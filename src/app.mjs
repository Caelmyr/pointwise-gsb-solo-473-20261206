import {nodes,memberIds} from './stock.mjs';
import {barCsv} from './records.mjs';
import {panel,operate} from './panel.mjs';
import {openFrame,saveFrame} from './archive.mjs';

const el=id=>document.getElementById(id);
const colors={tension:'#245e9b',compression:'#a53e2c',zero:'#7d7771'};
let state=operate(null,{type:'set',layout:'AD',heavy:''});

function refreshBars(preferred='') {
  const available=memberIds(el('layout').value);
  el('heavy').replaceChildren(new Option('None',''),...available.map(id=>new Option(id,id)));
  el('heavy').value=available.includes(preferred)?preferred:'';
}

function draw(canvas,scene,mode) {
  const ctx=canvas.getContext('2d');
  const sx=x=>142+64*x, sy=y=>242-57*y;
  function segment(a,b,color,width=1){
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();
    ctx.moveTo(sx(a[0]),sy(a[1]));ctx.lineTo(sx(b[0]),sy(b[1]));ctx.stroke();
  }
  function arrow(origin,force,color){
    const size=Math.hypot(...force);
    if(!size) return;
    const d=force.map(value=>value/size);
    const magnitude=.099*size;
    const tip=origin.map((value,i)=>value+magnitude*d[i]);
    const root=tip.map((value,i)=>value-.15*d[i]);
    const normal=[-d[1],d[0]];
    segment(origin,tip,color,3);
    segment(tip,root.map((value,i)=>value+.075*normal[i]),color,3);
    segment(tip,root.map((value,i)=>value-.075*normal[i]),color,3);
  }
  ctx.lineCap='butt';
  ctx.fillStyle='#f5f3ea';ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let x=-1;x<=5;x++) segment([x,-.65],[x,3.65],'#dedbd0');
  for(let y=0;y<=3;y++) segment([-1.3,y],[5.3,y],'#dedbd0');
  segment([-.38,-.10],[.38,-.10],'#403936',3);
  segment([3.64,-.16],[4.36,-.16],'#403936',3);
  if(mode==='bars'){
    for(const bar of scene.bars) segment(nodes[bar.a],nodes[bar.b],colors[bar.kind],bar.area===2?9:5);
  }
  ctx.fillStyle='#25282a';ctx.font='bold 14px system-ui';
  for(const [id,[x,y]] of Object.entries(nodes)){
    ctx.beginPath();ctx.arc(sx(x),sy(y),6,0,Math.PI*2);ctx.fill();
    ctx.fillText(id,sx(x)+10,sy(y)-10);
  }
  arrow(nodes.D,scene.plate.load,'#423474');
  if(mode==='feet'){
    arrow(nodes.A,scene.plate.A,'#4b5665');
    arrow(nodes.B,scene.plate.B,'#4b5665');
  }
}

function render(){
  const scene=panel(state);
  draw(el('board'),scene,el('view').value);
  for(const [id,value] of Object.entries(scene.labels)) el(id).textContent=value;
  el('advance').disabled=scene.loaded;
  el('tape').replaceChildren(...scene.bars.map(bar=>{
    const row=document.createElement('tr');
    for(const val of [bar.id,bar.area,bar.axial.toFixed(4),bar.kind]){
      const td=document.createElement('td');td.textContent=val;row.append(td);
    }
    row.lastChild.dataset.kind=bar.kind;
    return row;
  }));
}

function download(blob,filename){
  const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=filename;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}

el('layout').addEventListener('change',()=>refreshBars(el('heavy').value));
el('view').addEventListener('change',render);
el('set').addEventListener('click',()=>{
  state=operate(state,{type:'set',layout:el('layout').value,heavy:el('heavy').value});
  el('status').textContent='';render();
});
el('advance').addEventListener('click',()=>{state=operate(state,{type:'load'});render();});
for(const mode of ['feet','bars']) el(mode).addEventListener('click',()=>{
  const canvas=el('snapshot');draw(canvas,panel(state),mode);
  canvas.toBlob(blob=>{if(blob) download(blob,`${mode}.png`);},'image/png');
});
el('csv').addEventListener('click',()=>download(new Blob([barCsv(panel(state).frame)],{type:'text/csv'}),'bars.csv'));
el('save').addEventListener('click',()=>download(new Blob([saveFrame(state)],{type:'application/json'}),'frame.json'));
el('open').addEventListener('change',async event=>{
  const input=event.currentTarget;
  try{
    if(!input.files.length) return;
    state=openFrame(await input.files[0].text());
    el('layout').value=state.config.layout;refreshBars(state.config.heavy);render();
    el('status').textContent='Frame opened.';
  }catch{el('status').textContent='Could not open this frame.';}
  finally{input.value='';}
});
refreshBars();render();
