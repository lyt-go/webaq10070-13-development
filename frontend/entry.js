// entry.js —— 接班人“办事入口”页面：默认以接班人身份打开同一套受控控制台
import { mountConsole } from './desk-ui.js';

const root = document.querySelector('#entry-root') || document.body;
mountConsole(root, { defaultActor: 'successor', entryMode: true });
