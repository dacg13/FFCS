// FFCS Automater - Overlay Injector

(function () {
    let overlayContainer = null;
    let shadowRoot = null;
    let isVisible = false;
    let overlayReady = null; // Shared creation promise, so a toggle during restore can't build a second overlay
    const STORAGE_KEY = 'ffcs_overlay_visible';

    // Listen for toggle message from background script
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'toggle_overlay') {
            toggleOverlay();
        }
        // Alt+Shift+S: the overlay (created hidden if needed) sends the screenshot to Discord
        if (message.action === 'sendScreenshot') {
            ensureOverlay().then(() => document.dispatchEvent(new CustomEvent('ffcs-send-screenshot')));
        }
    });

    function ensureOverlay() {
        overlayReady = overlayReady || createOverlay();
        return overlayReady;
    }

    async function toggleOverlay() {
        await ensureOverlay();

        isVisible = !isVisible;
        overlayContainer.style.display = isVisible ? 'block' : 'none';

        // Store visibility state across page navigations using local storage
        try {
            await chrome.storage.local.set({ [STORAGE_KEY]: isVisible });
            console.log('Overlay visibility saved:', isVisible);
        } catch (e) {
            console.log('Could not save overlay state:', e);
        }
    }

    async function createOverlay() {
        // Remove any existing overlay first
        const existing = document.getElementById('ffcs-overlay-host');
        if (existing) {
            existing.remove();
        }

        // Create container
        overlayContainer = document.createElement('div');
        overlayContainer.id = 'ffcs-overlay-host';
        overlayContainer.style.position = 'fixed';
        overlayContainer.style.top = '20px';
        overlayContainer.style.right = '20px';
        overlayContainer.style.zIndex = '999999';
        overlayContainer.style.display = 'none';
        overlayContainer.style.maxWidth = '95vw';
        overlayContainer.style.maxHeight = '95vh';

        // Attach Shadow DOM (closed: page scripts can't read the overlay, which holds the webhook URL)
        shadowRoot = overlayContainer.attachShadow({ mode: 'closed' });

        // Fetch HTML content
        const htmlUrl = chrome.runtime.getURL('overlay/overlay.html');
        const response = await fetch(htmlUrl);
        const html = await response.text();

        // Inject HTML
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        // Inject CSS
        const cssUrl = chrome.runtime.getURL('overlay/overlay.css');
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = cssUrl;
        shadowRoot.appendChild(link);

        // Create wrapper
        const wrapper = document.createElement('div');
        wrapper.className = 'overlay-wrapper';

        // Append body content to wrapper
        Array.from(doc.body.children).forEach(child => {
            if (child.tagName !== 'SCRIPT') {
                wrapper.appendChild(child.cloneNode(true));
            }
        });

        shadowRoot.appendChild(wrapper);
        document.body.appendChild(overlayContainer);

        // Add resize handle
        const resizeHandle = document.createElement('div');
        resizeHandle.className = 'overlay-resize-handle';
        wrapper.appendChild(resizeHandle);

        // Make draggable
        let isDragging = false;
        let dragOffsetX = 0;
        let dragOffsetY = 0;

        const header = wrapper.querySelector('.header');
        if (header) {
            header.addEventListener('mousedown', (e) => {
                isDragging = true;
                const rect = overlayContainer.getBoundingClientRect();
                dragOffsetX = e.clientX - rect.left;
                dragOffsetY = e.clientY - rect.top;
                e.preventDefault();
            });
        }

        document.addEventListener('mousemove', (e) => {
            if (isDragging) {
                const x = e.clientX - dragOffsetX;
                const y = e.clientY - dragOffsetY;
                overlayContainer.style.left = `${x}px`;
                overlayContainer.style.top = `${y}px`;
                overlayContainer.style.right = 'auto';
                overlayContainer.style.bottom = 'auto';
            }
        });

        document.addEventListener('mouseup', () => {
            isDragging = false;
        });

        // Make resizable
        let isResizing = false;
        let startWidth = 0;
        let startHeight = 0;
        let startX = 0;
        let startY = 0;

        resizeHandle.addEventListener('mousedown', (e) => {
            isResizing = true;
            startWidth = wrapper.offsetWidth;
            startHeight = wrapper.offsetHeight;
            startX = e.clientX;
            startY = e.clientY;
            e.preventDefault();
            e.stopPropagation();
        });

        document.addEventListener('mousemove', (e) => {
            if (isResizing) {
                const deltaX = e.clientX - startX;
                const deltaY = e.clientY - startY;
                const newWidth = Math.max(300, startWidth + deltaX);
                const newHeight = Math.max(400, startHeight + deltaY);
                wrapper.style.width = `${newWidth}px`;
                wrapper.style.height = `${newHeight}px`;
            }
        });

        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
            }
        });

        // Initialize Logic
        try {
            const scriptUrl = chrome.runtime.getURL('overlay/overlay.js');
            console.log('Attempting to import overlay.js from:', scriptUrl);
            const script = await import(scriptUrl);
            console.log('Import successful, script:', script);

            if (script.initOverlay) {
                script.initOverlay(shadowRoot);
                console.log('FFCS Overlay initialized');
            } else {
                console.error('FFCS Overlay: initOverlay not found in overlay.js');
                console.log('Available exports:', Object.keys(script));
            }
        } catch (importError) {
            console.error('Failed to import overlay.js:', importError);
            console.error('This might be due to module import restrictions. Overlay UI may not be fully functional.');
        }

        console.log('FFCS Overlay created');
    }

    // Check and restore overlay state on page load
    async function restoreOverlayState() {
        try {
            const result = await chrome.storage.local.get([STORAGE_KEY, 'autoStart', 'activeRun']);
            console.log('Checking overlay state:', result);

            // An armed auto start lives in the overlay (it presses START), so it opens the overlay too; so does a run
            // that was going when the page reloaded, so the overlay can report it as cut off
            if (result[STORAGE_KEY] === true || result.autoStart === true || result.activeRun) {
                console.log('Restoring overlay...');
                await ensureOverlay();
                isVisible = true;
                overlayContainer.style.display = 'block';
                console.log('Overlay restored and visible');
            }
        } catch (e) {
            console.error('Could not restore overlay state:', e);
        }
    }

    // Initialize on DOM ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', restoreOverlayState);
    } else {
        // DOM already loaded
        restoreOverlayState();
    }
})();
