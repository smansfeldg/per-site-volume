/**
 * Popup UI Script
 * Handles user interaction with volume slider and save/reset buttons
 */

(function() {
  'use strict';
  
  // UI Elements
  const volumeSlider = document.getElementById('volumeSlider');
  const volumePercent = document.getElementById('volumePercent');
  const currentOriginEl = document.getElementById('currentOrigin');
  const resetButton = document.getElementById('resetButton');
  const statusMessage = document.getElementById('statusMessage');
  const optionsLink = document.getElementById('optionsLink');
  
  // State
  let currentOrigin = null;
  let currentTabId = null;
  let currentGain = 1.0; // Current gain value
  let debounceTimer = null;
  
  const DEBOUNCE_DELAY = 500; // ms (increased for auto-save)
  
  /**
   * Display status message
   */
  function showStatus(message, isError = false) {
    statusMessage.textContent = message;
    statusMessage.className = 'status-message ' + (isError ? 'error' : 'success');
    
    // Auto-hide after 1.5 seconds
    setTimeout(() => {
      statusMessage.className = 'status-message hidden';
    }, 1500);
  }
  
  /**
   * Update volume display percentage
   */
  function updateVolumeDisplay(gain) {
    const percent = Math.round(gain * 100);
    volumePercent.textContent = `${percent}%`;
    volumeSlider.value = percent;
  }
  
  /**
   * Update badge on extension icon
   */
  async function updateBadge(gain) {
    const percent = Math.round(gain * 100);
    const text = percent === 100 ? '' : `${percent}`;
    
    try {
      await chrome.action.setBadgeText({ text: text, tabId: currentTabId });
      await chrome.action.setBadgeBackgroundColor({ 
        color: percent < 100 ? '#dc3545' : '#28a745',
        tabId: currentTabId 
      });
    } catch (error) {
      console.error('[Popup] Failed to update badge:', error);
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
      
      // Update badge
      await updateBadge(gain);
    } catch (error) {
      console.error('[Popup] Failed to apply volume to page:', error);
    }
  }
  
  /**
   * Save volume to storage (debounced, auto-save)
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
      // Save immediately
      saveVolumeToStorage(gain);
    } else {
      // Auto-save after debounce
      debounceTimer = setTimeout(() => {
        saveVolumeToStorage(gain);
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
        console.log('[Popup] Volume auto-saved:', gain);
        showStatus('✓ Saved');
      }
    } catch (error) {
      console.error('[Popup] Failed to save volume:', error);
      showStatus('Save failed', true);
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
        updateBadge(response.gain);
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
        updateBadge(1.0);
        showStatus('✓ Reset to 100%');
        console.log('[Popup] Volume reset');
      }
    } catch (error) {
      console.error('[Popup] Failed to reset volume:', error);
      showStatus('Reset failed', true);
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
    // Volume slider input
    volumeSlider.addEventListener('input', (e) => {
      const percent = parseInt(e.target.value, 10);
      const gain = percent / 100;
      volumePercent.textContent = `${percent}%`;
      
      // Apply immediately to page, auto-save after debounce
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
