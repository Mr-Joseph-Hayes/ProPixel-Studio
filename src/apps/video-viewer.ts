import type { AppCtx, AppInstance } from '../core/apps'; export default function mount(c: AppCtx): AppInstance { c.root.textContent='video-viewer'; return { destroy() {} }; }
