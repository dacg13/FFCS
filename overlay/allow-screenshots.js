// Opened from Settings (Allow screenshots): Chrome asks for an optional permission only from an extension page
document.getElementById('allow').addEventListener('click', async () => {
    const allowed = await chrome.permissions.request({ origins: ['<all_urls>'] });
    document.getElementById('result').textContent = allowed
        ? 'Done. Close this tab. Screenshots of the VTOP tab in front are now quiet; a tab behind or a sleeping screen still shows Chrome\'s debugging bar for a moment.'
        : 'Not allowed. Screenshots still work, but Chrome shows its "started debugging this browser" bar for a moment with each.';
});
