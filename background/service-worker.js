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
 * Update badge for a specific tab based on origin
 */
async function updateTabBadge(tabId, origin) {
  const gain = await getVolume(origin);
  const percent = Math.round(gain * 100);
  
  // Always show badge (even at 100%)
  await chrome.action.setBadgeText({ text: String(percent), tabId });
  
  // Color code matching the slider gradient
  let color;
  if (percent >= 0 && percent < 20) {
    color = '#A6E8D8'; // Light pastel teal
  } else if (percent >= 20 && percent < 40) {
    color = '#87C7F3'; // Neutral pastel blue
  } else if (percent >= 40 && percent < 60) {
    color = '#4AA3FF'; // Medium saturated blue
  } else if (percent >= 60 && percent < 80) {
    color = '#007AFF'; // Bright saturated blue
  } else if (percent >= 80 && percent <= 100) {
    color = '#0066DD'; // Deeper blue
  } else if (percent > 100 && percent <= 150) {
    color = '#FF9F3F'; // Orange alert
  } else {
    color = '#FF4D4D'; // Strong warning red
  }
  
  await chrome.action.setBadgeBackgroundColor({ color, tabId });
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
      });
      return true; // Async response
      
    case 'saveVolume':
      // Request from popup
      saveVolume(message.origin, message.gain, message.immediate || false);
      // Update badge for all tabs with this origin
      chrome.tabs.query({ url: `${message.origin}/*` }).then(tabs => {
        tabs.forEach(tab => updateTabBadge(tab.id, message.origin));
      });
      sendResponse({ success: true });
      return false;
      
    case 'resetVolume':
      // Request from popup
      resetVolume(message.origin);
      // Update badge to show 100 for all tabs with this origin
      chrome.tabs.query({ url: `${message.origin}/*` }).then(tabs => {
        tabs.forEach(tab => updateTabBadge(tab.id, message.origin));
      });
      sendResponse({ success: true });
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

/**
 * Update badge when tab becomes active
 */
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (tab.url) {
      const url = new URL(tab.url);
      const origin = url.origin;
      await updateTabBadge(activeInfo.tabId, origin);
    }
  } catch (error) {
    // Ignore errors (e.g., chrome:// URLs)
  }
});

/**
 * Update badge when tab URL changes
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    try {
      const url = new URL(changeInfo.url);
      const origin = url.origin;
      await updateTabBadge(tabId, origin);
    } catch (error) {
      // Ignore errors
    }
  }
});

console.log('[Service Worker] Initialized');
