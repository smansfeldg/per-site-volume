/**
 * Popup UI Script
 * Handles user interaction with volume slider and save/reset buttons
 */

(function() {
  'use strict';
  
  // UI Elements
  const volumeSlider = document.getElementById('volumeSlider');
  const volumePercent = document.getElementById('volumePercent');
  const volumeStatus = document.getElementById('volumeStatus');
  const currentOriginEl = document.getElementById('currentOrigin');
  const resetButton = document.getElementById('resetButton');
  const statusMessage = document.getElementById('statusMessage');
  const optionsLink = document.getElementById('optionsLink');
  
  // State
  let currentOrigin = null;
  let currentTabId = null;
  let currentGain = 1.0; // Current gain value
  let debounceTimer = null;
  
  const DEBOUNCE_DELAY = 500; // ms - auto-save delay
  
  /**
   * Display status message
   */
  function showStatus(message, isError = false) {
    statusMessage.textContent = message;
    statusMessage.className = 'status-message ' + (isError ? 'error' : 'success');
    
    // Auto-hide after 2 seconds
    setTimeout(() => {
      statusMessage.className = 'status-message hidden';
    }, 2000);
  }
  
  /**
   * Update volume display percentage
   */
  function updateVolumeDisplay(gain) {
    const percent = Math.round(gain * 100);
    volumePercent.textContent = `${percent}%`;
    volumeSlider.value = percent;
    
    // Update visual state
    volumePercent.classList.remove('boosted', 'muted');
    
    if (percent === 0) {
      volumePercent.classList.add('muted');
      volumeStatus.textContent = 'Muted';
    } else if (percent < 100) {
      volumePercent.classList.add('muted');
      volumeStatus.textContent = 'Reduced';
    } else if (percent === 100) {
      volumeStatus.textContent = 'Default';
    } else {
      volumePercent.classList.add('boosted');
      volumeStatus.textContent = 'Amplified';
    }
    
    // Update badge
    updateBadge(percent);
  }
  
  /**
   * Update extension icon badge
   */
  function updateBadge(percent) {
    if (percent === 100) {
      // Clear badge at default volume
      chrome.action.setBadgeText({ text: '' });
    } else {
      chrome.action.setBadgeText({ text: String(percent) });
      
      // Color-code the badge
      if (percent === 0) {
        chrome.action.setBadgeBackgroundColor({ color: '#dc3545' }); // Red for mute
      } else if (percent < 100) {
        chrome.action.setBadgeBackgroundColor({ color: '#ffc107' }); // Yellow for reduced
      } else {
        chrome.action.setBadgeBackgroundColor({ color: '#28a745' }); // Green for amplified
      }
    }
  }
  
  /**
   * Send volume change to content script (immediate application)
   */
  async function applyVolumeToPage(gain) {
    if (!currentTabId) {
      return;
    }
    
    try {
      await chrome.tabs.sendMessage(currentTabId, {
        type: 'setVolume',
        gain: gain
      });
      console.log('[Popup] Volume applied to page:', gain);
    } catch (error) {
      console.error('[Popup] Failed to apply volume to page:', error);
    }
  }
  
  /**
   * Save volume with auto-save (debounced)
   */
  function saveVolumeDebounced(gain, immediate = false) {
    currentGain = gain;
    
    // Apply immediately to page
    applyVolumeToPage(gain);
    
    // Clear existing timer
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    
    if (immediate) {
      // Save immediately (e.g., on reset)
      saveVolumeToStorage(gain);
    } else {
      // Auto-save after debounce delay
      debounceTimer = setTimeout(() => {
        saveVolumeToStorage(gain);
        showStatus('Auto-saved', false);
      }, DEBOUNCE_DELAY);
    }
  }
  
  /**
   * Actually save to storage via service worker
   */
  async function saveVolumeToStorage(gain) {
    if (!currentOrigin) {
      return;
    }
    
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'saveVolume',
        origin: currentOrigin,
        gain: gain,
        immediate: true,
        tabId: currentTabId
      });
      
      if (response && response.success) {
        currentGain = gain;
        console.log('[Popup] Volume saved:', gain);
      }
    } catch (error) {
      console.error('[Popup] Failed to save volume:', error);
      showStatus('Failed to save', true);
    }
  }
  
  /**
   * Load saved volume for current origin
   */
  async function loadSavedVolume() {
    if (!currentOrigin) {
      return;
    }
    
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'getVolume',
        origin: currentOrigin
      });
      
      if (response && response.success) {
        currentGain = response.gain;
        updateVolumeDisplay(response.gain);
        console.log('[Popup] Loaded saved volume:', response.gain);
      }
    } catch (error) {
      console.error('[Popup] Failed to load saved volume:', error);
    }
  }
  
  /**
   * Reset volume to default (100%)
   */
  async function resetVolume() {
    if (!currentOrigin) {
      return;
    }
    
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'resetVolume',
        origin: currentOrigin,
        tabId: currentTabId
      });
      
      if (response && response.success) {
        currentGain = 1.0;
        updateVolumeDisplay(1.0);
        applyVolumeToPage(1.0);
        showStatus('Reset to default');
        console.log('[Popup] Volume reset');
      }
    } catch (error) {
      console.error('[Popup] Failed to reset volume:', error);
      showStatus('Failed to reset', true);
    }
  }
  
  /**
   * Get current active tab and origin
   */
  async function getCurrentTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      if (tab) {
        currentTabId = tab.id;
        const url = new URL(tab.url);
        currentOrigin = url.origin;
        
        // Display origin (remove protocol for cleaner display)
        currentOriginEl.textContent = url.hostname;
        
        console.log('[Popup] Current tab:', tab.id, 'origin:', currentOrigin);
        
        // Load saved volume for this origin
        await loadSavedVolume();
      } else {
        currentOriginEl.textContent = 'No active tab';
      }
    } catch (error) {
      console.error('[Popup] Failed to get current tab:', error);
      currentOriginEl.textContent = 'Error loading site info';
    }
  }
  
  /**
   * Event listeners
   */
  function setupEventListeners() {
    // Volume slider input - immediate apply + auto-save
    volumeSlider.addEventListener('input', (e) => {
      const percent = parseInt(e.target.value, 10);
      const gain = percent / 100;
      
      // Update display immediately
      updateVolumeDisplay(gain);
      
      // Apply to page immediately, auto-save after delay
      saveVolumeDebounced(gain, false);
    });
    
    // Reset button
    resetButton.addEventListener('click', () => {
      resetVolume();
    });
    
    // Options link
    optionsLink.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    });
  }
  
  /**
   * Flush pending writes when popup closes
   */
  window.addEventListener('beforeunload', () => {
    if (debounceTimer && currentOrigin) {
      // Clear timer and force write
      clearTimeout(debounceTimer);
      
      chrome.runtime.sendMessage({
        type: 'flushDebounce',
        origin: currentOrigin
      });
    }
  });
  
  /**
   * Initialize popup
   */
  async function initialize() {
    console.log('[Popup] Initializing');
    
    setupEventListeners();
    await getCurrentTab();
  }
  
  // Run on popup open
  initialize();
  
})();
