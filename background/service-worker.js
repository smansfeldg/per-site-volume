/**
 * Service Worker (Background Script) - MV3
 * Handles storage management, message routing, and debounced writes
 */

// In-memory cache for volume settings
let volumeCache = null;
const STORAGE_KEY = 'volumes';
const SCHEMA_VERSION_KEY = 'schemaVersion';
const SCHEMA_VERSION = 1;

// Debounce map: origin -> timeoutId
const debounceTimers = new Map();
const DEBOUNCE_DELAY = 300; // ms

/**
 * Initialize storage on install
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  console.log('[Service Worker] Extension installed/updated:', details.reason);
  
  const data = await chrome.storage.local.get([SCHEMA_VERSION_KEY, STORAGE_KEY]);
  
  if (!data[STORAGE_KEY]) {
    // First install - initialize empty volumes object
    await chrome.storage.local.set({
      [SCHEMA_VERSION_KEY]: SCHEMA_VERSION,
      [STORAGE_KEY]: {}
    });
    console.log('[Service Worker] Initialized empty storage');
  } else {
    console.log('[Service Worker] Existing storage found:', Object.keys(data[STORAGE_KEY]).length, 'origins');
  }
});

/**
 * Load all volumes into memory cache
 */
async function loadVolumeCache() {
  if (volumeCache !== null) {
    return volumeCache;
  }
  
  const data = await chrome.storage.local.get(STORAGE_KEY);
  volumeCache = data[STORAGE_KEY] || {};
  console.log('[Service Worker] Volume cache loaded:', Object.keys(volumeCache).length, 'entries');
  return volumeCache;
}

/**
 * Get volume for a specific origin
 */
async function getVolume(origin) {
  const cache = await loadVolumeCache();
  const gain = cache[origin] !== undefined ? cache[origin] : 1.0;
  console.log('[Service Worker] Get volume for', origin, '→', gain);
  return gain;
}

/**
 * Save volume for origin (with debouncing)
 */
function saveVolume(origin, gain, immediate = false) {
  // Update memory cache immediately
  if (volumeCache === null) {
    volumeCache = {};
  }
  volumeCache[origin] = gain;
  
  // Clear existing debounce timer
  if (debounceTimers.has(origin)) {
    clearTimeout(debounceTimers.get(origin));
  }
  
  if (immediate) {
    // Write immediately (e.g., on popup close or reset)
    writeToStorage(origin, gain);
  } else {
    // Debounce write
    const timerId = setTimeout(() => {
      writeToStorage(origin, gain);
      debounceTimers.delete(origin);
    }, DEBOUNCE_DELAY);
    
    debounceTimers.set(origin, timerId);
    console.log('[Service Worker] Debounced save for', origin, '→', gain);
  }
}

/**
 * Actually write to chrome.storage.local
 */
async function writeToStorage(origin, gain) {
  try {
    const cache = await loadVolumeCache();
    
    // Remove entry if resetting to default
    if (gain === 1.0) {
      delete cache[origin];
    } else {
      cache[origin] = gain;
    }
    
    await chrome.storage.local.set({ [STORAGE_KEY]: cache });
    console.log('[Service Worker] Persisted volume for', origin, '→', gain);
  } catch (error) {
    console.error('[Service Worker] Storage write failed:', error);
    
    if (chrome.runtime.lastError) {
      console.error('[Service Worker] Chrome error:', chrome.runtime.lastError.message);
    }
  }
}

/**
 * Reset volume for origin (remove from storage)
 */
async function resetVolume(origin) {
  console.log('[Service Worker] Resetting volume for', origin);
  saveVolume(origin, 1.0, true);
}

/**
 * Get all stored volumes (for options page)
 */
async function getAllVolumes() {
  const cache = await loadVolumeCache();
  return cache;
}

/**
 * Update badge for a specific tab
 */
async function updateBadgeForTab(tabId, origin) {
  try {
    const gain = await getVolume(origin);
    const percent = Math.round(gain * 100);
    
    if (percent === 100) {
      // Clear badge at default volume
      chrome.action.setBadgeText({ text: '', tabId });
    } else {
      chrome.action.setBadgeText({ text: String(percent), tabId });
      
      // Color-code the badge
      if (percent === 0) {
        chrome.action.setBadgeBackgroundColor({ color: '#dc3545', tabId }); // Red
      } else if (percent < 100) {
        chrome.action.setBadgeBackgroundColor({ color: '#ffc107', tabId }); // Yellow
      } else {
        chrome.action.setBadgeBackgroundColor({ color: '#28a745', tabId }); // Green
      }
    }
    
    console.log('[Service Worker] Badge updated for tab', tabId, ':', percent + '%');
  } catch (error) {
    console.error('[Service Worker] Failed to update badge:', error);
  }
}

/**
 * Message handler
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Service Worker] Message received:', message.type, message);
  
  switch (message.type) {
    case 'getVolume':
      // Request from content script or popup
      getVolume(message.origin).then(gain => {
        sendResponse({ success: true, gain });
        
        // Update badge if request came from content script (has sender.tab)
        if (sender.tab && sender.tab.id) {
          updateBadgeForTab(sender.tab.id, message.origin);
        }
      });
      return true; // Async response
      
    case 'saveVolume':
      // Request from popup
      saveVolume(message.origin, message.gain, message.immediate || false);
      sendResponse({ success: true });
      
      // Update badge if tabId provided
      if (message.tabId) {
        updateBadgeForTab(message.tabId, message.origin);
      }
      return false;
      
    case 'resetVolume':
      // Request from popup
      resetVolume(message.origin);
      sendResponse({ success: true });
      
      // Clear badge if tabId provided
      if (message.tabId) {
        chrome.action.setBadgeText({ text: '', tabId: message.tabId });
      }
      return false;
      
    case 'getAllVolumes':
      // Request from options page
      getAllVolumes().then(volumes => {
        sendResponse({ success: true, volumes });
      });
      return true; // Async response
      
    case 'flushDebounce':
      // Force-flush pending writes (e.g., popup closing)
      if (message.origin && debounceTimers.has(message.origin)) {
        clearTimeout(debounceTimers.get(message.origin));
        writeToStorage(message.origin, volumeCache[message.origin]);
        debounceTimers.delete(message.origin);
      }
      sendResponse({ success: true });
      return false;
      
    default:
      console.warn('[Service Worker] Unknown message type:', message.type);
      sendResponse({ success: false, error: 'Unknown message type' });
      return false;
  }
});

/**
 * Update badge when tab is updated (URL change, reload)
 */
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Only update when the page has finished loading
  if (changeInfo.status === 'complete' && tab.url) {
    try {
      const url = new URL(tab.url);
      const origin = url.origin;
      
      // Skip special URLs
      if (origin.startsWith('chrome://') || origin.startsWith('chrome-extension://') || 
          origin.startsWith('edge://') || origin.startsWith('about:')) {
        chrome.action.setBadgeText({ text: '', tabId });
        return;
      }
      
      updateBadgeForTab(tabId, origin);
    } catch (error) {
      // Invalid URL, clear badge
      chrome.action.setBadgeText({ text: '', tabId });
    }
  }
});

/**
 * Update badge when switching tabs
 */
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (tab.url) {
      const url = new URL(tab.url);
      const origin = url.origin;
      
      // Skip special URLs
      if (origin.startsWith('chrome://') || origin.startsWith('chrome-extension://') || 
          origin.startsWith('edge://') || origin.startsWith('about:')) {
        chrome.action.setBadgeText({ text: '', tabId: activeInfo.tabId });
        return;
      }
      
      updateBadgeForTab(activeInfo.tabId, origin);
    }
  } catch (error) {
    console.error('[Service Worker] Failed to update badge on tab switch:', error);
  }
});

/**
 * Handle service worker shutdown - flush all pending writes
 */
self.addEventListener('beforeunload', () => {
  console.log('[Service Worker] Shutting down, flushing pending writes');
  for (const [origin, timerId] of debounceTimers) {
    clearTimeout(timerId);
    if (volumeCache && volumeCache[origin] !== undefined) {
      writeToStorage(origin, volumeCache[origin]);
    }
  }
});

console.log('[Service Worker] Initialized');
