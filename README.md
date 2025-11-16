# Per-Site Volume Control

Browser extension for Chromium-based browsers that provides per-origin audio volume control with persistent storage.

## Features

- Volume control: 0-200% range
- Per-origin storage (scheme+host+port)
- Auto-save with 300ms debounce
- Real-time audio modification via WebAudio API GainNode injection
- Dynamic badge showing current volume with color-coded gradient
- Supports `<audio>`, `<video>`, and WebAudio API sources
- MutationObserver for dynamically added media elements

## Technical Architecture

### Components

**Service Worker** (`background/service-worker.js`)
- Manages chrome.storage.local operations
- In-memory cache for volume settings
- Debounced writes (300ms)
- Badge management across tabs

**Content Script** (`content/content-script.js`)
- Runs at document_start in all frames
- Injects page-context script
- DOM monitoring via MutationObserver
- Message bridge between popup and injected script

**Injected Script** (`injected/injected.js`)
- Runs in page context
- Intercepts AudioContext constructor via Proxy
- Injects GainNode between audio sources and destination
- Hooks HTMLMediaElement through createMediaElementSource

**Popup UI** (`popup/`)
- Volume slider (0-200%)
- Auto-save on change
- Reset to 100% button
- Color-coded visual feedback

**Options Page** (`options/`)
- View all saved volumes
- Delete individual site settings

### Storage Schema

```javascript
{
  "schemaVersion": 1,
  "volumes": {
    "https://example.com": 1.5,  // 150% volume
    "https://youtube.com": 0.8   // 80% volume
  }
}
```

### Audio Control Method

1. Override `window.AudioContext` constructor
2. Create GainNode with saved volume
3. Patch `destination` to route through GainNode
4. Hook `createMediaElementSource` for `<audio>`/`<video>` elements
5. Apply gain value to all nodes

### Badge Colors

- 0-20%: `#A6E8D8` (Pastel teal)
- 20-40%: `#87C7F3` (Pastel blue)
- 40-60%: `#4AA3FF` (Medium blue)
- 60-80%: `#007AFF` (Bright blue)
- 80-100%: `#0066DD` (Deep blue)
- 100-150%: `#FF9F3F` (Orange)
- 150-200%: `#FF4D4D` (Red)

## Installation

### Load Unpacked

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the `per-site-volume` directory

### Requirements

- Chrome 88+ / Brave 1.20+ / Edge 88+ / Opera 74+
- Manifest V3 support

## Permissions

- `storage` - Save volume settings
- `tabs` - Query active tab URL
- `scripting` - Inject content scripts
- `host_permissions: <all_urls>` - Content script on all sites

## Message Protocol

### Popup → Service Worker
```javascript
{ type: "getVolume", origin: "https://example.com" }
{ type: "saveVolume", origin: "https://example.com", gain: 1.5 }
{ type: "resetVolume", origin: "https://example.com" }
```

### Popup → Content Script
```javascript
{ type: "setVolume", gain: 1.5 }
```

### Content Script ↔ Injected Script (postMessage)
```javascript
window.postMessage({ type: "PER_SITE_VOLUME_INIT", gain: 1.5 }, "*")
window.postMessage({ type: "PER_SITE_VOLUME_SET", gain: 1.5 }, "*")
window.postMessage({ type: "PER_SITE_VOLUME_READY" }, "*")
```

## Known Limitations

- DRM-protected streams may bypass WebAudio hooks
- Cross-origin iframes controlled by iframe origin, not parent
- Shadow DOM elements may not be detected
- Volumes >200% may cause audio clipping

## Development

### Reload Extension
After code changes:
1. Go to `chrome://extensions`
2. Click reload icon on extension card
3. Reload affected pages

### Debug
- Service Worker: `chrome://extensions` → Inspect service worker
- Content Script: Page DevTools → Console
- Popup: Right-click extension icon → Inspect popup

### File Structure
```
per-site-volume/
├── manifest.json
├── background/service-worker.js
├── content/content-script.js
├── injected/injected.js
├── popup/popup.{html,js,css}
├── options/options.{html,js}
├── icons/icon{16,32,48,128}.png
└── _locales/en/messages.json
```

## License

MIT
