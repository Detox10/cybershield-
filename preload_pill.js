const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cybershieldPill', {
  onStateUpdate: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('support-pill:state', listener);
    return () => ipcRenderer.removeListener('support-pill:state', listener);
  },
  pauseControl: () => ipcRenderer.invoke('support-pill:pauseControl'),
  stopSharing: () => ipcRenderer.invoke('support-pill:stopSharing'),
  focusMainWindow: () => ipcRenderer.invoke('support-pill:focusMain'),
});
