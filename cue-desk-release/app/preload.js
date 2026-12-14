const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cueDesk', {
  isDesktop: true,
  getLicenseStatus: () => ipcRenderer.invoke('cuedesk:license-status'),
  startTrial: (email) => ipcRenderer.invoke('cuedesk:start-trial', email),
  activateLicense: (key) => ipcRenderer.invoke('cuedesk:activate-license', key),
  openBuyPage: () => ipcRenderer.invoke('cuedesk:open-buy'),
  fetchJson: (url) => ipcRenderer.invoke('cuedesk:fetch-json', url),
});
