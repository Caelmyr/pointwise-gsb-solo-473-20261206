// 首页四个工位的入口：标签路由 + 三个新工位控制器。
import {initTabs} from './station-tabs.mjs';
import {initOriginals} from './station-originals.mjs';
import {initWorkOrder} from './station-workorder.mjs';
import {initSleeve} from './station-sleeve.mjs';

initTabs();
initOriginals();
initWorkOrder();
initSleeve();
