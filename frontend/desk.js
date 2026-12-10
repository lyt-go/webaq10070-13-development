// desk.js —— 现场简报编辑台入口（受控交班控制台）
import { mountConsole } from './desk-ui.js';

const root = document.querySelector('#desk-root') || document.body;
mountConsole(root);
