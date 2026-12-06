'use strict';
// Sandboxed preload cannot require local files. Keep this list in sync with src/api.js.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const METHODS = [
  'getSettings', 'setSettings', 'getDrives', 'addRoot', 'removeRoot', 'getRoots', 'scan', 'startQueue',
  'getEntries', 'applyFix', 'getCandidates', 'pickCandidate', 'posterPath',
  'getEpisodes', 'translate', 'openLocation', 'openImdb', 'openCollection', 'checkUpdate', 'downloadUpdate', 'installUpdate', 'getEntry', 'getSimilar', 'getRecommendations', 'openMal', 'addTag', 'removeTag', 'setPersianName', 'calcPrice', 'setQualityMark', 'hideEntry', 'hideEntries', 'hideLocations', 'getPlotPreview', 'getPlaylists', 'getPlaylist', 'createPlaylist', 'updatePlaylist', 'deletePlaylist', 'addToPlaylist', 'setPlaylistItems', 'removeFromPlaylist', 'createPlaylistFromRelated', 'lookupManualFilm', 'getChats', 'createChat', 'getChat', 'renameChat', 'deleteChat', 'askChat', 'readSeriesFolder', 'readSeriesOf', 'addManualFilm', 'updateManualFilm', 'addManualPath', 'getHidden', 'unhide', 'getRelated', 'getFolderReviews', 'setCollectionInfo', 'setPlotFa', 'setCollectionPoster', 'clearCollectionPoster', 'fillPosters', 'addGroupFolder', 'getGroupFolders', 'removeGroupFolder', 'updateTransfer', 'customerKey', 'getSeasons', 'diffWish', 'confirmGuess', 'getSeriesGaps', 'estimateSize', 'getFreeSpace', 'getOrders', 'getDebtors', 'payOrder', 'setOrderPaid', 'getSales', 'getCustomers', 'getDelivered', 'removeOrder', 'getRemovable', 'ejectDrive', 'getDuplicates', 'getCatalog', 'getCatalogInfo', 'getCatalogCode', 'refreshCatalogCode', 'openCatalogPage', 'startCatalog', 'stopCatalog', 'initCatalog', 'startInternet', 'stopInternet', 'getWishes', 'markWishApplied', 'removeWish', 'exportBackup', 'importBackup', 'getTags', 'addTags', 'removeTags', 'addDropped', 'startPretranslate', 'stopPretranslate', 'planTransfer', 'startTransfer', 'cancelTransfer', 'getCopyLists', 'saveCopyLists', 'getCopies', 'verifyCopy', 'repairCopy', 'removeCopy', 'getVersion', 'calendarList', 'calendarAdd', 'calendarUpdate', 'calendarTick', 'calendarSkip', 'calendarRemove', 'getAiring', 'getTop250Info', 'updateTop250',
];

const api = Object.fromEntries(METHODS.map((m) => [m, (...args) => ipcRenderer.invoke(`api:${m}`, ...args)]));
api.pickFolder = () => ipcRenderer.invoke('dialog:folder');
api.saveDeliveryPdf = () => ipcRenderer.invoke('report:save-delivery-pdf');
api.hasRenderToken = () => ipcRenderer.invoke('render:token-status');
api.saveRenderToken = (token) => ipcRenderer.invoke('render:save-token', token);
api.pickSaveFile = (name, filters) => ipcRenderer.invoke('dialog:save', name, filters);
api.pickOpenFile = (filters) => ipcRenderer.invoke('dialog:open', filters);
// the path of a file or folder dropped on the window
api.pathOf = (file) => webUtils.getPathForFile(file);
api.onProgress = (cb) => {
  ipcRenderer.removeAllListeners('api:progress');
  ipcRenderer.on('api:progress', (_e, p) => cb(p));
};

contextBridge.exposeInMainWorld('api', api);
