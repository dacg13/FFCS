// VTOP CAPTCHA Auto Solver Content Script
// Automatically solves CAPTCHAs on VTOP registration pages

(function () {
    'use strict';

    console.log('VTOP CAPTCHA Solver loaded');

    let lastCaptchaSrc = '';
    let solvingInProgress = false;

    function findCaptchaImage() {
        // Try multiple selectors to find CAPTCHA images
        const selectors = [
            'img#captcha_id',
            'img[alt*="captcha" i]',
            'img[alt*="Captcha" i]',
            'img[src*="captcha" i]',
            'img[src*="capture" i]',
            'img[src*="/generate" i]',
            // Generic img with base64 data
            'img[src^="data:image"]'
        ];

        for (const selector of selectors) {
            const img = document.querySelector(selector);
            if (img && img.src && img.src.length > 50) {
                return img;
            }
        }
        return null;
    }

    function findCaptchaInput() {
        const selectors = [
            'input#captchaStr',
            'input#captchaCheck',
            'input[name*="captcha" i]',
            'input[name*="captchaStr" i]',
            'input[placeholder*="captcha" i]'
        ];

        for (const selector of selectors) {
            const input = document.querySelector(selector);
            if (input) return input;
        }
        return null;
    }

    function solveCaptcha() {
        try {
            if (solvingInProgress) {
                return;
            }

            // Find the captcha image
            const imgElement = findCaptchaImage();

            if (!imgElement) {
                return;
            }

            // Get the image source
            let imgSrc = imgElement.src || imgElement.getAttribute('src');
            if (!imgSrc || imgSrc === lastCaptchaSrc) {
                return; // Same CAPTCHA, no need to solve again
            }

            // Find the captcha input field
            const captchaInput = findCaptchaInput();

            if (!captchaInput) {
                console.log('No captcha input field found');
                return;
            }

            // Check if input is already filled
            if (captchaInput.value && captchaInput.value.length === 6) {
                lastCaptchaSrc = imgSrc;
                return;
            }

            // Mark as solving
            solvingInProgress = true;
            lastCaptchaSrc = imgSrc;

            // Solve the captcha
            console.log('Solving CAPTCHA...');

            // Check if solver is available
            if (typeof window.solveCaptchaFromBase64 !== 'function') {
                solvingInProgress = false;
                // Try again very soon
                setTimeout(() => solveCaptcha(), 50);
                return;
            }

            window.solveCaptchaFromBase64(imgSrc)
                .then(solution => {
                    console.log('CAPTCHA solved:', solution);

                    // Fill in the solution
                    captchaInput.value = solution;

                    // Trigger events to ensure form recognizes the value
                    captchaInput.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                    captchaInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
                    captchaInput.dispatchEvent(new Event('keyup', { bubbles: true, cancelable: true }));

                    // Show a notification
                    showNotification('CAPTCHA solved: ' + solution);

                    solvingInProgress = false;
                })
                .catch(error => {
                    console.error('Error solving CAPTCHA:', error);
                    showNotification('CAPTCHA solve failed', true);
                    solvingInProgress = false;
                    lastCaptchaSrc = ''; // Allow retry
                });
        } catch (error) {
            console.error('Error in solveCaptcha:', error);
            solvingInProgress = false;
        }
    }

    function showNotification(message, isError = false) {
        // Try to find existing notification
        let notification = document.getElementById('vtopsolver-notification');

        if (!notification) {
            notification = document.createElement('div');
            notification.id = 'vtopsolver-notification';
            notification.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                padding: 12px 20px;
                color: white;
                border-radius: 4px;
                z-index: 10000;
                font-family: Arial, sans-serif;
                font-size: 14px;
                box-shadow: 0 2px 5px rgba(0,0,0,0.2);
            `;
            document.body.appendChild(notification);
        }

        notification.textContent = message;
        // Set per message: the element is reused, so an error after a success must turn red
        notification.style.background = isError ? '#f44336' : '#4CAF50';
        notification.style.display = 'block';

        // Auto hide after 3 seconds
        setTimeout(() => {
            notification.style.display = 'none';
        }, 3000);
    }

    // Initialize and start monitoring
    function init() {
        console.log('VTOP CAPTCHA Solver initialized');

        // Try to solve immediately
        setTimeout(solveCaptcha, 100);

        // Also solve periodically (faster checks)
        setInterval(solveCaptcha, 500);
    }

    // Start monitoring when solver is ready (check more frequently)
    function waitForSolver() {
        if (typeof window.solveCaptchaFromBase64 === 'function') {
            console.log('Solver ready');
            init();
        } else {
            setTimeout(waitForSolver, 25); // Check every 25ms instead of 100ms
        }
    }

    waitForSolver();

    // Watch for new CAPTCHA images
    const observer = new MutationObserver((mutations) => {
        let shouldSolve = false;
        mutations.forEach((mutation) => {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === 1) {
                    const src = (node.src || node.getAttribute('src') || '').toLowerCase();
                    if (src && (src.includes('captcha') || src.includes('capture') || src.startsWith('data:image'))) {
                        shouldSolve = true;
                    }
                }
            });
        });
        if (shouldSolve) {
            console.log('New CAPTCHA detected - solving immediately');
            solveCaptcha();
        }
    });

    // Start observing
    if (document.body) {
        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    } else {
        document.addEventListener('DOMContentLoaded', () => {
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
        });
    }

    // Watch for clicks on refresh buttons
    document.addEventListener('click', (e) => {
        const target = e.target;
        if (target && (
            target.id === 'captchaRefresh' ||
            target.className && target.className.toLowerCase().includes('refresh') ||
            target.textContent && target.textContent.toLowerCase().includes('refresh') ||
            target.closest('button') && target.closest('button').innerText.toLowerCase().includes('refresh')
        )) {
            console.log('CAPTCHA refresh button clicked');
            lastCaptchaSrc = ''; // Reset to allow solving new CAPTCHA
            setTimeout(solveCaptcha, 50);
        }
    });

    // Monitor for any changes to images
    const imgObserver = new MutationObserver(() => {
        solveCaptcha();
    });

    // Observe all img elements for src changes
    document.querySelectorAll('img').forEach(img => {
        imgObserver.observe(img, {
            attributes: true,
            attributeFilter: ['src']
        });
    });
})();

