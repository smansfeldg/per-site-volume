/**
 * Content Script - Runs in isolated world
 * Bridges communication between popup/background and injected script
 * Monitors DOM for new media elements
 */

(function() {
  'use strict';
  
  console.log('[Content Script] Initializing on', window.location.href);
  
  // Extract origin (scheme + host + port)
  const origin = window.location.origin;
  console.log('[Content Script] Origin:', origin);
  
  // Track if injected script is loaded
  let injectedScriptReady = false;
  
  // Current gain for this page
  let currentGain = 1.0;
  
  /**
   * Inject the script into page context
   */
  function injectScript() {
    try {
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('injected/injected.js');
      script.onload = function() {
        console.log('[Content Script] Injected script loaded');
        this.remove(); // Clean up script tag after execution
      };
      script.onerror = function() {
        console.error('[Content Script] Failed to load injected script');
        this.remove();
      };
      
      // Inject as early as possible
      (document.head || document.documentElement).appendChild(script);
    } catch (error) {
      console.error('[Content Script] Failed to inject script:', error);
    }
  }
  
  /**
   * Send message to injected script via postMessage
   */
  function sendToInjectedScript(message) {
    window.postMessage(message, '*');
  }
  
  /**
   * Request saved volume from service worker and apply it
   */
  async function applySavedVolume() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'getVolume',
        origin: origin
      });
      
      if (response && response.success) {
        currentGain = response.gain;
        console.log('[Content Script] Retrieved saved volume:', currentGain);
        
        // Send initial volume to injected script
        sendToInjectedScript({
          type: 'PER_SITE_VOLUME_INIT',
          gain: currentGain
        });
      }
    } catch (error) {
      console.error('[Content Script] Failed to get saved volume:', error);
    }
  }
  
  /**
   * Set up MutationObserver to detect new audio/video elements
   */
  function setupMutationObserver() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          // Check added nodes for media elements
          for (const node of mutation.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              // Direct match
              if (node.tagName === 'AUDIO' || node.tagName === 'VIDEO') {
                handleNewMediaElement(node);
              }
              
              // Search within added subtree
              if (node.querySelectorAll) {
                const mediaElements = node.querySelectorAll('audio, video');
                mediaElements.forEach(handleNewMediaElement);
              }
            }
          }
        }
      }
    });
    
    // Start observing when DOM is ready
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true
      });
      console.log('[Content Script] MutationObserver started');
    } else {
      // Wait for body to exist
      document.addEventListener('DOMContentLoaded', () => {
        observer.observe(document.body, {
          childList: true,
          subtree: true
        });
        console.log('[Content Script] MutationObserver started (after DOMContentLoaded)');
      });
    }
  }
  
  /**
   * Handle a newly detected media element
   */
  function handleNewMediaElement(element) {
    console.log('[Content Script] New media element detected:', element.tagName, element.src);
    
    // Generate unique selector for this element
    const selector = generateSelector(element);
    
    // Notify injected script to hook this element
    sendToInjectedScript({
      type: 'PER_SITE_VOLUME_HOOK_MEDIA',
      selector: selector
    });
  }
  
  /**
   * Generate a selector for an element
   */
  function generateSelector(element) {
    if (element.id) {
      return `#${element.id}`;
    }
    
    // Fallback: use tag name + nth-child
    const tagName = element.tagName.toLowerCase();
    const parent = element.parentElement;
    
    if (parent) {
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(element) + 1;
      return `${tagName}:nth-child(${index})`;
    }
    
    return tagName;
  }
  
  /**
   * Listen for messages from injected script
   */
  window.addEventListener('message', (event) => {
    if (event.source !== window) {
      return;
    }
    
    if (event.data && event.data.type === 'PER_SITE_VOLUME_READY') {
      console.log('[Content Script] Injected script is ready');
      injectedScriptReady = true;
      applySavedVolume();
    }
  });
  
  /**
   * Listen for messages from popup/background
   */
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[Content Script] Message from extension:', message.type);
    
    if (message.type === 'setVolume') {
      // Popup changed volume - apply immediately
      currentGain = message.gain;
      sendToInjectedScript({
        type: 'PER_SITE_VOLUME_SET',
        gain: message.gain
      });
      sendResponse({ success: true });
    } else if (message.type === 'getOrigin') {
      // Popup requesting current origin
      sendResponse({ success: true, origin: origin });
    }
    
    return false;
  });
  
  /**
   * Initialize content script
   */
  function initialize() {
    // Inject script into page context immediately
    injectScript();
    
    // Set up DOM monitoring
    setupMutationObserver();
    
    // Check for any existing media elements
    document.addEventListener('DOMContentLoaded', () => {
      const mediaElements = document.querySelectorAll('audio, video');
      if (mediaElements.length > 0) {
        console.log('[Content Script] Found', mediaElements.length, 'existing media elements');
        mediaElements.forEach(handleNewMediaElement);
      }
    });
  }
  
  // Run immediately
  initialize();
  
})();
