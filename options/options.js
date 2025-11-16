/**
 * Options Page Script
 * Displays all saved volume settings
 */

(function() {
  'use strict';
  
  const totalSitesEl = document.getElementById('totalSites');
  const emptyStateEl = document.getElementById('emptyState');
  const volumesTableEl = document.getElementById('volumesTable');
  const volumesTableBodyEl = document.getElementById('volumesTableBody');
  
  /**
   * Load all saved volumes
   */
  async function loadVolumes() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'getAllVolumes'
      });
      
      if (response && response.success) {
        displayVolumes(response.volumes);
      }
    } catch (error) {
      console.error('[Options] Failed to load volumes:', error);
    }
  }
  
  /**
   * Display volumes in table
   */
  function displayVolumes(volumes) {
    const entries = Object.entries(volumes);
    const count = entries.length;
    
    // Update stats
    totalSitesEl.textContent = count;
    
    if (count === 0) {
      // Show empty state
      emptyStateEl.style.display = 'block';
      volumesTableEl.style.display = 'none';
    } else {
      // Show table
      emptyStateEl.style.display = 'none';
      volumesTableEl.style.display = 'table';
      
      // Sort by origin
      entries.sort((a, b) => a[0].localeCompare(b[0]));
      
      // Populate table
      volumesTableBodyEl.innerHTML = '';
      
      for (const [origin, gain] of entries) {
        const row = document.createElement('tr');
        
        const originCell = document.createElement('td');
        originCell.className = 'origin-cell';
        originCell.textContent = origin;
        
        const volumeCell = document.createElement('td');
        volumeCell.className = 'volume-cell';
        const percent = Math.round(gain * 100);
        volumeCell.textContent = `${percent}%`;
        
        const actionsCell = document.createElement('td');
        actionsCell.className = 'actions-cell';
        
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'btn btn-danger';
        deleteBtn.textContent = 'Remove';
        deleteBtn.addEventListener('click', () => {
          removeVolume(origin);
        });
        
        actionsCell.appendChild(deleteBtn);
        
        row.appendChild(originCell);
        row.appendChild(volumeCell);
        row.appendChild(actionsCell);
        
        volumesTableBodyEl.appendChild(row);
      }
    }
  }
  
  /**
   * Remove a volume setting
   */
  async function removeVolume(origin) {
    if (!confirm(`Remove custom volume for ${origin}?`)) {
      return;
    }
    
    try {
      await chrome.runtime.sendMessage({
        type: 'resetVolume',
        origin: origin
      });
      
      // Reload table
      loadVolumes();
    } catch (error) {
      console.error('[Options] Failed to remove volume:', error);
      alert('Failed to remove volume setting');
    }
  }
  
  /**
   * Initialize options page
   */
  function initialize() {
    console.log('[Options] Initializing');
    loadVolumes();
  }
  
  // Run on page load
  initialize();
  
})();
