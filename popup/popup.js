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
  const saveButton = document.getElementById('saveButton');
  const resetButton = document.getElementById('resetButton');
  const statusMessage = document.getElementById('statusMessage');
  const optionsLink = document.getElementById('optionsLink');
  
  // State
  let currentOrigin = null;
  let currentTabId = null;
  let savedGain = 1.0; // Last saved value
  let pendingGain = 1.0; // Current slider value
  let debounceTimer = null;
  
  const DEBOUNCE_DELAY = 300; // ms
  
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
  }
  
  /**
   * Enable/disable save button based on changes
   */
  function updateSaveButton() {
    const hasChanges = Math.abs(pendingGain - savedGain) > 0.001;
    saveButton.disabled = !hasChanges;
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
   * Save volume to storage (debounced)
   */
  function saveVolumeDebounced(gain, immediate = false) {
    pendingGain = gain;
    updateSaveButton();
    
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
      // Debounce storage write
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
        immediate: true
      });
      
      if (response && response.success) {
        savedGain = gain;
        updateSaveButton();
        
        // Update badge
        const percent = Math.round(gain * 100);
        chrome.action.setBadgeText({ text: percent !== 100 ? `${percent}` : '', tabId: currentTabId });
        chrome.action.setBadgeBackgroundColor({ color: percent > 100 ? '#28a745' : (percent < 100 ? '#dc3545' : '#007bff') });
        
        console.log('[Popup] Volume saved:', gain);
        showStatus('Volume saved');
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
        savedGain = response.gain;
        pendingGain = response.gain;
        updateVolumeDisplay(response.gain);
        updateSaveButton();
        
        // Update badge
        const percent = Math.round(response.gain * 100);
        chrome.action.setBadgeText({ text: percent !== 100 ? `${percent}` : '', tabId: currentTabId });
        chrome.action.setBadgeBackgroundColor({ color: percent > 100 ? '#28a745' : (percent < 100 ? '#dc3545' : '#007bff') });
        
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
        origin: currentOrigin
      });
      
      if (response && response.success) {
        savedGain = 1.0;
        pendingGain = 1.0;
        updateVolumeDisplay(1.0);
        updateSaveButton();
        applyVolumeToPage(1.0);
        
        // Clear badge
        chrome.action.setBadgeText({ text: '', tabId: currentTabId });
        
        showStatus('Volume reset to 100%');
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
    // Volume slider input
    volumeSlider.addEventListener('input', (e) => {
      const percent = parseInt(e.target.value, 10);
      const gain = percent / 100;
      volumePercent.textContent = `${percent}%`;
      
      // Apply immediately to page, debounce storage write
      saveVolumeDebounced(gain, false);
    });
    
    // Save button
    saveButton.addEventListener('click', () => {
      // Force immediate save
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      saveVolumeToStorage(pendingGain);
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
