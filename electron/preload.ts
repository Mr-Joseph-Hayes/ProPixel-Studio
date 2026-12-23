import { contextBridge, ipcRenderer, webUtils } from 'electron';

const channels = new Set(['open-in-app', 'job-progress', 'window-state', 'displays-changed']);
contextBridge.exposeInMainWorld('desktop', {
  call: (name: string, ...args: unknown[]) => ipcRenderer.invoke(name, ...args),
  on: (name: string, fn: (d: unknown) => void) => {
    if (!channels.has(name)) return () => {};
    const l = (_e: unknown, d: unknown) => fn(d);
    ipcRenderer.on(name, l);
    return () => ipcRenderer.removeListener(name, l);
  },
  pathOf: (f: File) => webUtils.getPathForFile(f),
  platform: process.platform,
});
