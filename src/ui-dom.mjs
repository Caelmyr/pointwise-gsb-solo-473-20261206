// 页面侧小工具：DOM 构造、下载、JSON 拉取、徽章文案。
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) {
      if (key === 'hidden' && value === false) node.hidden = false;
      continue;
    }
    if (key === 'class' || key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value') node.value = value;
    else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'required') {
      if (value === true || value === '') node.setAttribute(key, '');
      else node.removeAttribute(key);
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function downloadBlob(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

export function downloadText(text, filename, mime = 'application/json') {
  downloadBlob(new Blob([text], {type: `${mime};charset=utf-8`}), filename);
}

export async function fetchJson(url) {
  const response = await fetch(url, {cache: 'no-store'});
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status}`);
  return response.json();
}

export const fmt = (value, digits = 4) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return (Math.abs(n) < 5e-10 ? 0 : n).toFixed(digits);
};

export function verdictTag(status, verdict) {
  const map = {
    accepted: ['pass', '核验通过'], rejected: ['fail', '核验拒收'], pending: ['pending', '待补'],
    accept: ['accept', `收 · ${verdict ?? ''}`.trim()], reject: ['reject', `退 · ${verdict ?? ''}`.trim()],
    'skipped-tension': ['skip', '拉杆免判'], 'no-compression': ['skip', '零杆免判'],
    completed: ['completed', '已完工签认'], 'half-loaded': ['half-loaded', '半载存档'],
    adopted: ['adopted', '已采纳待加载'], 'alternative-recorded': ['alternative-recorded', '备选留档'],
  };
  const [cls, text] = map[status] ?? ['skip', status ?? '—'];
  return h('span', {class: `tag ${cls}`, dataset: {testid: 'status-tag'}}, text);
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('file read failed'));
    reader.readAsText(file);
  });
}

// 统一的核验错误清单（红 ✗）。
export function errorList(errors) {
  return h('ul', {class: 'check-list'},
    (errors ?? []).map(message => h('li', null,
      h('span', {class: 'check-icon fail', 'aria-hidden': 'true'}, '✗'),
      h('span', null, String(message)))));
}

// 统一的核验通过/待补清单（传入 verifyOriginal 的 checks）。
export function checkListFromChecks(checks) {
  return h('ul', {class: 'check-list'},
    (checks ?? []).map(c => h('li', null,
      h('span', {class: `check-icon ${c.status}`, 'aria-hidden': 'true'},
        c.status === 'pass' ? '✓' : c.status === 'missing' ? '待' : '✗'),
      h('span', null, c.label,
        c.detail ? h('span', {class: 'check-detail'}, c.detail) : null))));
}
