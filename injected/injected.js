/**
 * Injected Script - Runs in page context (not isolated world)
 * Intercepts AudioContext and media elements to inject GainNode
 * 
 * This script is injected by content-script.js via <script> tag
 * so it has access to the page's window.AudioContext
 */

(function() {
  'use strict';
  
  console.log('[Injected Script] Initializing per-site volume control');
  
  // Current gain value (1.0 = 100%)
  let currentGain = 1.0;
  
  // Track all gain nodes we've created
  const gainNodes = new Set();
  
  // Track hooked media elements to avoid double-processing
  const hookedMediaElements = new WeakSet();
  
  /**
   * Update all gain nodes to new value
   */
  function updateAllGainNodes(newGain) {
    currentGain = newGain;
    console.log('[Injected Script] Updating all gain nodes to', newGain);
    
    for (const gainNode of gainNodes) {
      try {
        gainNode.gain.value = newGain;
      } catch (error) {
        console.warn('[Injected Script] Failed to update gain node:', error);
      }
    }
  }
  
  /**
   * Create a gain node and connect it to destination
   */
  function createGainNode(audioContext) {
    try {
      const gainNode = audioContext.createGain();
      gainNode.gain.value = currentGain;
      gainNodes.add(gainNode);
      
      // Clean up when context is closed
      if (audioContext.state !== 'closed') {
        const originalClose = audioContext.close.bind(audioContext);
        audioContext.close = function() {
          gainNodes.delete(gainNode);
          return originalClose();
        };
      }
      
      return gainNode;
    } catch (error) {
      console.error('[Injected Script] Failed to create gain node:', error);
      return null;
    }
  }
  
  /**
   * Intercept AudioContext constructor
   */
  function interceptAudioContext() {
    const OriginalAudioContext = window.AudioContext || window.webkitAudioContext;
    
    if (!OriginalAudioContext) {
      console.warn('[Injected Script] AudioContext not available in this browser');
      return;
    }
    
    const ProxiedAudioContext = new Proxy(OriginalAudioContext, {
      construct(target, args) {
        console.log('[Injected Script] AudioContext created');
        const audioContext = new target(...args);
        
        // Create gain node for this context
        const gainNode = createGainNode(audioContext);
        
        if (gainNode) {
          // Override destination to route through gain node
          const originalDestination = audioContext.destination;
          
          // Connect gain to actual destination
          gainNode.connect(originalDestination);
          
          // Store original destination and gain node
          audioContext._originalDestination = originalDestination;
          audioContext._volumeGainNode = gainNode;
          
          // Override createMediaElementSource to auto-connect through gain
          const originalCreateMediaElementSource = audioContext.createMediaElementSource.bind(audioContext);
          audioContext.createMediaElementSource = function(mediaElement) {
            const source = originalCreateMediaElementSource(mediaElement);
            console.log('[Injected Script] MediaElementSource created, routing through gain');
            
            // Mark element as hooked
            hookedMediaElements.add(mediaElement);
            
            // Auto-connect through gain node
            source.connect(gainNode);
            
            return source;
          };
          
          // Make gain node available as "destination" for simple use cases
          // But keep original destination accessible
          Object.defineProperty(audioContext, 'destination', {
            get() {
              // Return gain node so direct connections go through it
              return gainNode;
            },
            configurable: true
          });
        }
        
        return audioContext;
      }
    });
    
    // Replace global AudioContext
    window.AudioContext = ProxiedAudioContext;
    if (window.webkitAudioContext) {
      window.webkitAudioContext = ProxiedAudioContext;
    }
    
    console.log('[Injected Script] AudioContext intercepted');
  }
  
  /**
   * Hook HTMLMediaElement (audio/video) to route through WebAudio
   */
  function hookMediaElement(mediaElement) {
    if (hookedMediaElements.has(mediaElement)) {
      return; // Already hooked
    }
    
    console.log('[Injected Script] Hooking media element:', mediaElement.tagName, mediaElement.src);
    hookedMediaElements.add(mediaElement);
    
    // Create AudioContext if needed
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      console.warn('[Injected Script] Cannot hook media element - AudioContext not available');
      return;
    }
    
    // Wait for user interaction if needed (autoplay policy)
    const setupAudioRouting = () => {
      try {
        // Check if already routed through WebAudio by our extension
        if (mediaElement._volumeControlled) {
          return;
        }
        
        // Create or reuse AudioContext
        if (!window._perSiteVolumeAudioContext) {
          window._perSiteVolumeAudioContext = new AudioContextClass();
          console.log('[Injected Script] Created shared AudioContext for media elements');
        }
        
        const audioContext = window._perSiteVolumeAudioContext;
        
        // Resume context if suspended (autoplay policy)
        if (audioContext.state === 'suspended') {
          audioContext.resume();
        }
        
        // Create source from media element
        const source = audioContext.createMediaElementSource(mediaElement);
        
        // Get or create gain node
        const gainNode = audioContext._volumeGainNode || createGainNode(audioContext);
        
        // Connect: source -> gain -> destination
        source.connect(gainNode);
        gainNode.connect(audioContext._originalDestination || audioContext.destination);
        
        // Mark as controlled
        mediaElement._volumeControlled = true;
        
        console.log('[Injected Script] Media element routed through WebAudio gain node');
      } catch (error) {
        console.error('[Injected Script] Failed to route media element:', error);
      }
    };
    
    // Try to set up routing immediately
    setupAudioRouting();
    
    // Also try on play event (in case element wasn't ready)
    mediaElement.addEventListener('play', setupAudioRouting, { once: true });
  }
  
  /**
   * Listen for messages from content script
   */
  window.addEventListener('message', (event) => {
    // Ignore messages not from our extension
    if (event.source !== window) {
      return;
    }
    
    if (event.data && event.data.type === 'PER_SITE_VOLUME_SET') {
      const newGain = event.data.gain;
      console.log('[Injected Script] Received volume change:', newGain);
      updateAllGainNodes(newGain);
    } else if (event.data && event.data.type === 'PER_SITE_VOLUME_INIT') {
      const initialGain = event.data.gain;
      console.log('[Injected Script] Received initial volume:', initialGain);
      currentGain = initialGain;
      updateAllGainNodes(initialGain);
    } else if (event.data && event.data.type === 'PER_SITE_VOLUME_HOOK_MEDIA') {
      // Content script found a new media element
      const selector = event.data.selector;
      const element = document.querySelector(selector);
      if (element && (element.tagName === 'AUDIO' || element.tagName === 'VIDEO')) {
        hookMediaElement(element);
      }
    }
  });
  
  /**
   * Initialize: intercept AudioContext and hook existing media elements
   */
  function initialize() {
    // Intercept AudioContext constructor
    interceptAudioContext();
    
    // Hook any existing media elements (unlikely at document_start, but just in case)
    document.addEventListener('DOMContentLoaded', () => {
      const mediaElements = document.querySelectorAll('audio, video');
      console.log('[Injected Script] Found', mediaElements.length, 'media elements on DOMContentLoaded');
      mediaElements.forEach(hookMediaElement);
    });
    
    // Signal to content script that we're ready
    window.postMessage({ type: 'PER_SITE_VOLUME_READY' }, '*');
  }
  
  // Run immediately (script injected at document_start)
  initialize();
  
})();
