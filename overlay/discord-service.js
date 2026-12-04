/**
 * Discord Service for Remote Notifications
 * Handles rate limiting and message queuing according to Discord's limits:
 * - 30 messages per minute (1 msg/2s) channel limit
 * - 5 requests per 2 seconds webhook limit
 * The overlay (overlay.js) writes the messages; this sends them in order, with an optional screenshot or text file
 */
export const COLORS = {
    info: 0x3498db, // blue
    good: 0x2ecc71, // green
    warn: 0xe67e22, // orange
    bad: 0xe74c3c, // red
    quiet: 0x95a5a6 // grey
};

class DiscordService {
    constructor() {
        this.queue = [];
        this.processing = false;
        this.lastSentTime = 0;
        // Enforce 2.1s delay to be safe for the 30msg/min limit
        this.rateLimitDelay = 2100;
        this.heartbeatInterval = null;
        this.webhookUrl = '';
        this.enabled = false;
    }

    init(webhookUrl, enabled = false) {
        this.webhookUrl = webhookUrl;
        this.enabled = enabled;
    }

    /**
     * Queue one message. image: a screenshot as a data URL, or a promise of one (null: none), so a message waits for
     * its screenshot without letting later messages overtake it. file: { name, text }, e.g. the debug log
     */
    async send(embed, { image = null, file = null } = {}) {
        if (!this.webhookUrl || !this.enabled) return;

        // Discord rejects the whole message (HTTP 400) for an empty or over-long title/description
        if (embed.title) embed.title = String(embed.title).slice(0, 256);
        if (embed.description) embed.description = String(embed.description).slice(0, 4096);
        else delete embed.description;
        embed.timestamp = embed.timestamp || new Date().toISOString();

        this.queue.push({ embed, image, file });
        this.processQueue();
    }

    async processQueue() {
        if (this.processing || this.queue.length === 0) return;

        const timeSinceLast = Date.now() - this.lastSentTime;
        if (timeSinceLast < this.rateLimitDelay) {
            setTimeout(() => this.processQueue(), this.rateLimitDelay - timeSinceLast);
            return;
        }

        this.processing = true;
        const item = this.queue.shift();
        let retryAfter = 0;

        try {
            item.image = await Promise.resolve(item.image).catch(() => null);
            const response = await fetch(this.webhookUrl, { method: 'POST', ...await this.body(item) });

            if (response.status === 429) {
                // Rate limited: resend this message first, after Discord's retry_after (seconds; 2 s if missing)
                const data = await response.json().catch(() => ({}));
                retryAfter = (Number(data.retry_after) || 2) * 1000 + 100;
                this.queue.unshift(item);
                console.warn(`Discord rate limit hit, waiting ${retryAfter} ms`);
            } else if (!response.ok) {
                // e.g. 400 (bad message) or 404 (webhook deleted): this message is dropped
                console.error(`Discord rejected a message: HTTP ${response.status}`, item.embed.title);
            }
        } catch (error) {
            console.error('Discord Webhook Error:', error);
        }

        // One timer drives the queue: next message after the rate-limit gap (plus any retry_after)
        this.lastSentTime = Date.now() + retryAfter;
        this.processing = false;
        if (this.queue.length > 0) {
            setTimeout(() => this.processQueue(), this.rateLimitDelay + retryAfter);
        }
    }

    // JSON for a plain message; multipart when a screenshot or a file goes with it
    async body({ embed, image, file }) {
        if (!image && !file) {
            return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ embeds: [embed] }) };
        }
        const form = new FormData();
        const attachments = [];
        if (image) {
            form.append(`files[${attachments.length}]`, await (await fetch(image)).blob(), 'screenshot.jpg');
            attachments.push({ id: attachments.length, filename: 'screenshot.jpg' });
            embed = { ...embed, image: { url: 'attachment://screenshot.jpg' } };
        }
        if (file) {
            form.append(`files[${attachments.length}]`, new Blob([file.text], { type: 'text/plain' }), file.name);
            attachments.push({ id: attachments.length, filename: file.name });
        }
        form.append('payload_json', JSON.stringify({ embeds: [embed], attachments }));
        return { body: form };
    }

    /**
     * Seat Sniper: startEmbed now, then beatEmbed() every minute while isRunning() holds;
     * beatEmbed returns null to skip a minute
     */
    startHeartbeat(isRunning, startEmbed, beatEmbed) {
        if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
        this.send(startEmbed);
        this.heartbeatInterval = setInterval(() => {
            if (!isRunning()) {
                this.stopHeartbeat();
                return;
            }
            const embed = beatEmbed();
            if (embed) this.send(embed);
        }, 60000);
    }

    // Resolves once every queued message is out (at most maxMs), e.g. before the page is reloaded and the queue with it
    async idle(maxMs) {
        const end = Date.now() + maxMs;
        while ((this.queue.length || this.processing) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 200));
    }

    stopHeartbeat() {
        clearInterval(this.heartbeatInterval);
        this.heartbeatInterval = null;
    }
}

// Export global instance
export const discordService = new DiscordService();
