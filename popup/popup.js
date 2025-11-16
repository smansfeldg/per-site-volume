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
    
    // Update visual state based on volume level
    volumePercent.classList.remove('amplified', 'muted');
    if (percent === 0) {
      volumePercent.classList.add('muted');
    } else if (percent > 100) {
      volumePercent.classList.add('amplified');
    }
    
    // Update slider color class based on volume level
    updateSliderColor(percent);
  }
  
  /**
   * Update slider thumb color based on volume level
   */
  function updateSliderColor(percent) {
    // Remove all volume classes
    volumeSlider.classList.remove(
      'volume-0-20', 'volume-20-40', 'volume-40-60',
      'volume-60-80', 'volume-80-100', 'volume-100-150',
      'volume-150-200', 'warning-glow'
    );
    
    // Add appropriate class based on volume range
    if (percent >= 0 && percent < 20) {
      volumeSlider.classList.add('volume-0-20');
    } else if (percent >= 20 && percent < 40) {
      volumeSlider.classList.add('volume-20-40');
    } else if (percent >= 40 && percent < 60) {
      volumeSlider.classList.add('volume-40-60');
    } else if (percent >= 60 && percent < 80) {
      volumeSlider.classList.add('volume-60-80');
    } else if (percent >= 80 && percent <= 100) {
      volumeSlider.classList.add('volume-80-100');
    } else if (percent > 100 && percent <= 150) {
      volumeSlider.classList.add('volume-100-150');
      volumeSlider.classList.add('warning-glow');
    } else if (percent > 150) {
      volumeSlider.classList.add('volume-150-200');
      volumeSlider.classList.add('warning-glow');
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
   * Update extension icon badge with volume percentage
   */
  async function updateBadge(gain) {
    const percent = Math.round(gain * 100);
    
    // Always show badge (even at 100%)
    await chrome.action.setBadgeText({ text: String(percent) });
    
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
    
    await chrome.action.setBadgeBackgroundColor({ color });
  }
  
  /**
   * Save volume to storage (auto-save with debouncing)
   */
  function saveVolumeDebounced(gain, immediate = false) {
    pendingGain = gain;
    
    // Apply immediately to page
    applyVolumeToPage(gain);
    
    // Update badge
    updateBadge(gain);
    
    // Clear existing timer
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    
    if (immediate) {
      // Save immediately
      saveVolumeToStorage(gain);
    } else {
      // Auto-save with debounce (300ms after last change)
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
        console.log('[Popup] Volume saved:', gain);
        // No success message for auto-save (less intrusive)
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
        origin: currentOrigin
      });
      
      if (response && response.success) {
        savedGain = 1.0;
        pendingGain = 1.0;
        updateVolumeDisplay(1.0);
        updateBadge(1.0);
        applyVolumeToPage(1.0);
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
      
      // Update visual state
      volumePercent.classList.remove('amplified', 'muted');
      if (percent === 0) {
        volumePercent.classList.add('muted');
      } else if (percent > 100) {
        volumePercent.classList.add('amplified');
      }
      
      // Update slider color dynamically
      updateSliderColor(percent);
      
      // Auto-save: apply immediately, save with debounce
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
