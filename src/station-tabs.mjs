// 首页四个工位的标签路由（支持 #originals / #wo / #sleeve 直链）。
const TABS = ['bench', 'originals', 'wo', 'sleeve'];

export function initTabs(onChange) {
  const buttons = [...document.querySelectorAll('.tab')];
  const panels = TABS.map(name => document.getElementById(`panel-${name}`));

  function show(name, {updateHash = true} = {}) {
    if (!TABS.includes(name)) name = 'bench';
    for (const button of buttons) {
      const on = button.dataset.tab === name;
      button.classList.toggle('active', on);
      button.setAttribute('aria-selected', String(on));
    }
    for (const panel of panels) {
      if (panel) panel.classList.toggle('active', panel.id === `panel-${name}`);
    }
    if (updateHash && location.hash !== `#${name}`) {
      history.replaceState(null, '', `#${name}`);
    }
    window.dispatchEvent(new CustomEvent('rivet:tab', {detail: {name}}));
    onChange?.(name);
  }

  for (const button of buttons) {
    button.addEventListener('click', () => show(button.dataset.tab));
  }
  window.addEventListener('hashchange', () => show(location.hash.slice(1), {updateHash: false}));
  show(location.hash.slice(1) || 'bench', {updateHash: false});
  return show;
}
