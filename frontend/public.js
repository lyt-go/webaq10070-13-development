// public.js —— 浏览器公开阅读区：只渲染已发布生效正文与公开说明
import { mountPublicReader } from './desk-ui.js';

const root = document.querySelector('#public-root') || document.body;
mountPublicReader(root);
