import {nodes} from './stock.mjs';
import {barCsv} from './records.mjs';
import {panel,operate} from './panel.mjs';
import {openFrame,saveFrame} from './archive.mjs';
import {drawBoard,downloadBlob} from './board.mjs';

const el=id=>document.getElementById(id);
let state=operate(null,{type:'set',layout:'AD',heavy:''});

function refreshBars(preferred='') {
  const available=memberIds(el('layout').value);
  el('heavy').replaceChildren(new Option('None',''),...available.map(id=>new Option(id,id)));
  el('heavy').value=available.includes(preferred)?preferred:'';
}

function memberIds(layout){
  return layout==='AD'?['AB','AC','BD','CD','AD']:['AB','AC','BD','CD','BC'];
}

function draw(canvas,scene,mode) {
  drawBoard(canvas,{...scene,labelForces:false},mode,nodes);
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

function download(blob,filename){ downloadBlob(blob,filename); }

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
