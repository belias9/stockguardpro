class ShareholderSignPage {
    constructor() { this.token = new URLSearchParams(location.search).get('token') || ''; this.invitation = null; }
    async request(path, body) {
        const response = await fetch(`${CONFIG.API_BASE_URL}/shareholder-invitations/public/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not validate invitation');
        return result;
    }
    escape(value) { return String(value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
    async init() {
        const root = document.getElementById('shareholder-sign-content');
        if (!this.token) { root.innerHTML = '<div class="share-message share-error">Invitation link is missing its private token. Ask the company to send a new invitation.</div>'; return; }
        try {
            const result = await this.request('details', { token: this.token }); this.invitation = result.invitation;
            root.innerHTML = `<h2>${this.escape(result.companyName)}</h2><p>You were invited at <strong>${this.escape(result.invitation.email)}</strong> with proposed ownership of <strong>${Number(result.invitation.proposed.ownershipPercent).toFixed(2)}%</strong>. The link expires ${new Date(result.invitation.expiresAt).toLocaleString()}.</p><p class="share-message share-info">Complete the details and sign with your device passkey. Your device may request fingerprint, face unlock, or its screen lock. The biometric stays on your device; StockGuardPro stores the passkey signature evidence and personal details.</p><form id="shareholder-sign-form"><label>Full legal name *<input id="share-name" maxlength="120" required autocomplete="name"></label><label>Phone number *<input id="share-phone" maxlength="40" required autocomplete="tel"></label><label>Address *<textarea id="share-address" maxlength="500" required autocomplete="street-address"></textarea></label><label>Identification reference (optional)<input id="share-id-reference" maxlength="120" autocomplete="off"></label><button class="btn btn-primary" id="share-submit" type="submit"><i class="fas fa-fingerprint"></i> Sign and submit</button></form><div id="share-sign-status" aria-live="polite"></div>`;
            document.getElementById('shareholder-sign-form').addEventListener('submit', event => { event.preventDefault(); this.submit(); });
        } catch (error) { root.innerHTML = `<div class="share-message share-error">${this.escape(error.message)}</div>`; }
    }
    async submit() {
        const status = document.getElementById('share-sign-status'); const button = document.getElementById('share-submit');
        if (!window.SimpleWebAuthnBrowser?.startRegistration) { status.innerHTML = '<div class="share-message share-error">Passkey signing is unavailable in this browser. Use a supported browser on HTTPS and try again.</div>'; return; }
        const personalInfo = { name: document.getElementById('share-name').value.trim(), phone: document.getElementById('share-phone').value.trim(), address: document.getElementById('share-address').value.trim(), identificationReference: document.getElementById('share-id-reference').value.trim() };
        if (!personalInfo.name || !personalInfo.phone || !personalInfo.address) return;
        button.disabled = true; status.textContent = 'Waiting for device verification…';
        try {
            const { options } = await this.request('options', { token: this.token, personalInfo });
            const credential = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
            const result = await this.request('complete', { token: this.token, personalInfo, credential });
            document.getElementById('shareholder-sign-content').innerHTML = `<div class="share-message share-info"><h2>Submitted</h2><p>${this.escape(result.message)}</p><p>You can close this page.</p></div>`;
        } catch (error) { status.innerHTML = `<div class="share-message share-error">${this.escape(error.message)}. If signing expired, reload the original email link and try again.</div>`; button.disabled = false; }
    }
}
new ShareholderSignPage().init();
