// Runs in VTOP's own page (manifest "world": "MAIN"), where its jQuery and functions live.
// 1. Counts the page loads that fail. VTOP's $.ajax calls have no error handler, so a failed load just leaves the
//    loader up and looks like a slow one; scripts/automator.js reads the count from <html data-ffcs-ajax-failed>
//    and retries at once instead of timing out.
// 2. Fetches the View / Modify page without showing it, for the slot clash check (readRegisteredSlots in
//    automator.js): VTOP's own modifySlots() sends its usual request, but with its loader muted and its answer put in
//    <html data-ffcs-registered> ("ok:<html>" or "error:<reason>") instead of the page, which stays as it was
(() => {
    const $ = window.jQuery;
    if (typeof $ !== 'function') return;
    document.documentElement.dataset.ffcsPageHelper = '1'; // automator.js: someone is here to answer

    let failed = 0;
    $(document).on('ajaxError', () => {
        document.documentElement.dataset.ffcsAjaxFailed = String(++failed);
    });

    document.addEventListener('ffcs-read-registered', () => {
        const answer = text => { document.documentElement.dataset.ffcsRegistered = text; };
        if (typeof window.modifySlots !== 'function' || typeof $.ajax !== 'function') {
            return answer('error:View / Modify is not on this page');
        }

        const { ajax, blockUI, unblockUI } = $;
        let sent = false;
        let failure = null;
        $.blockUI = $.unblockUI = () => {};
        $.ajax = function (url, settings) {
            sent = true;
            // VTOP's own handlers (render into the page, unblock) are left out: only the request is sent
            const { success, error, complete, ...request } = typeof url === 'string' ? { ...settings, url } : url;
            ajax.call($, request)
                .done(html => answer(`ok:${html}`))
                .fail((xhr, status) => answer(`error:VTOP answered ${xhr?.status || status}`));
            return $.Deferred().promise(); // handlers VTOP chains on (.done) never run either
        };
        try {
            window.modifySlots();
        } catch (e) {
            failure = e.message; // e.g. it wanted the button's click
        } finally {
            Object.assign($, { ajax, blockUI, unblockUI });
        }
        if (!sent) answer(`error:${failure || 'View / Modify sent no request'}`);
    });
})();
