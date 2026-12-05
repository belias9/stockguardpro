(function () {
    const fallback = 'StockGuardPro';
    let currentName = fallback;

    function updateNode(root) {
        if (!root) return;
        if (root.nodeType === Node.TEXT_NODE) {
            if (root.nodeValue && root.nodeValue.includes(fallback)) root.nodeValue = root.nodeValue.split(fallback).join(currentName);
            return;
        }
        if (root.nodeType !== Node.ELEMENT_NODE && root !== document) return;
        if (root === document || root.matches?.('title')) document.title = document.title.split(fallback).join(currentName);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        while (walker.nextNode()) textNodes.push(walker.currentNode);
        for (const node of textNodes) updateNode(node);
        const elements = root.querySelectorAll ? [root, ...root.querySelectorAll('[title],[aria-label],[placeholder],[alt]')] : [];
        for (const element of elements) {
            for (const attr of ['title', 'aria-label', 'placeholder', 'alt']) {
                const value = element.getAttribute?.(attr);
                if (value?.includes(fallback)) element.setAttribute(attr, value.split(fallback).join(currentName));
            }
        }
    }

    async function load(force = false) {
        try {
            const configured = String(window.STOCKGUARD_API_URL || (typeof CONFIG !== 'undefined' ? CONFIG.API_BASE_URL : '') || '/api').replace(/\/+$/, '');
            const api = configured.endsWith('/api') ? configured : `${configured}/api`;
            const response = await fetch(`${api}/platform/public-settings`, { cache: force ? 'no-store' : 'default' });
            if (!response.ok) return;
            const result = await response.json();
            const nextName = String(result?.settings?.platformName || fallback).trim().slice(0, 120) || fallback;
            if (nextName !== currentName) {
                currentName = nextName;
                document.title = document.title.includes(fallback) ? document.title.replaceAll(fallback, currentName) : `${currentName} - ${document.title}`;
                updateNode(document.body);
            }
            window.STOCKGUARD_BRAND = Object.freeze({ name: currentName, contactEmail: result.settings.contactEmail || '', supportUrl: result.settings.supportUrl || '' });
        } catch (_) { /* Branding is optional; the application keeps its bundled name offline. */ }
    }

    const observer = new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) updateNode(node);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.StockGuardBranding = { load };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { updateNode(document.body); load(); }, { once: true });
    else { updateNode(document.body); load(); }
})();
