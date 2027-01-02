class AuthManager {
    constructor() {
        this.token = null;
        this.refreshToken = null;
        this.user = null;
        this.company = null;
        this.selectedBranch = null;
        this.isAuthenticated = false;
        this.sensitiveReauthToken = null;
    }

    init() {
        this.token = localStorage.getItem(CONFIG.STORAGE_KEYS.TOKEN);
        // Refresh tokens are HttpOnly cookies and must never be readable by JS.
        this.refreshToken = true;
        const userData = localStorage.getItem(CONFIG.STORAGE_KEYS.USER);
        const companyData = localStorage.getItem(CONFIG.STORAGE_KEYS.COMPANY);
        const branchData = localStorage.getItem(CONFIG.STORAGE_KEYS.SELECTED_BRANCH);

        if (this.token && userData && companyData) {
            try {
                this.user = JSON.parse(userData);
                this.company = JSON.parse(companyData);
                this.selectedBranch = branchData ? JSON.parse(branchData) : null;
                this.isAuthenticated = true;
                return true;
            } catch (e) {
                this.clearSession();
                return false;
            }
        }
        return false;
    }

    async companyLogin(name, password) {
        try {
            const res = await fetch(`${CONFIG.API_BASE_URL}/auth/company/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, password })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Company login failed');

            this.company = data.company;
            localStorage.setItem(CONFIG.STORAGE_KEYS.COMPANY, JSON.stringify(data.company));
            return { success: true, company: data.company };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }

    async userLogin(email, password) {
        try {
            if (!this.company) throw new Error('No company selected');

            const res = await fetch(`${CONFIG.API_BASE_URL}/auth/user/login`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password, companyId: this.company.id })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Login failed');

            this.token = data.accessToken;
            this.refreshToken = true;
            this.user = data.user;
            this.isAuthenticated = true;

            localStorage.setItem(CONFIG.STORAGE_KEYS.TOKEN, data.accessToken);
            localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(data.user));

            return { success: true, user: data.user };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }

    async ensureSensitiveAccess(section = 'sensitive information') {
        if (this.sensitiveReauthToken) return true;
        const key = section === 'accounting' ? 'accounting' : 'reports';
        let policy;
        try { policy = (await api.get('/company/report-accounting-security/status')).security; } catch (_) { policy = null; }
        if (!policy?.enabled || (policy.scope !== 'both' && policy.scope !== key)) return true;
        const password = window.prompt(`Enter the section password to open ${section}. This access lasts 10 minutes.`);
        if (!password) return false;
        try {
            const res = await fetch(`${CONFIG.API_BASE_URL}/company/report-accounting-security/verify`, { method: 'POST', credentials: 'include', headers: this.getAuthHeaders(), body: JSON.stringify({ password, section: key }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Section password verification failed');
            this.sensitiveReauthToken = data.token;
            return true;
        } catch (err) { if (window.ui?.showToast) ui.showToast('error', 'Access denied', err.message); return false; }
    }

    async registerCompany(companyData) {
        try {
            const res = await fetch(`${CONFIG.API_BASE_URL}/auth/register-company`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(companyData)
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Registration failed');

            if (data.verificationRequired) return { success: true, data };
            this.token = data.accessToken;
            this.refreshToken = true;
            this.user = data.user;
            this.company = data.company;
            this.isAuthenticated = true;

            localStorage.setItem(CONFIG.STORAGE_KEYS.TOKEN, data.accessToken);
            localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(data.user));
            localStorage.setItem(CONFIG.STORAGE_KEYS.COMPANY, JSON.stringify(data.company));

            return { success: true, data };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }

    async captchaConfig() {
        const res = await fetch(`${CONFIG.API_BASE_URL}/auth/captcha-config`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load CAPTCHA configuration');
        return data;
    }

    async verifyEmailCode(email, code) {
        const res = await fetch(`${CONFIG.API_BASE_URL}/auth/verify-email-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Email verification failed');
        return data;
    }

    async resendEmailCode(email) {
        const res = await fetch(`${CONFIG.API_BASE_URL}/auth/resend-email-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not resend email code');
        return data;
    }

    async refreshAccessToken() {
        try {
            if (!this.refreshToken) throw new Error('No refresh token');
            const res = await fetch(`${CONFIG.API_BASE_URL}/auth/refresh`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: undefined
            });
            const data = await res.json();
            if (!res.ok) throw new Error('Refresh failed');
            this.token = data.accessToken;
            this.refreshToken = true;
            localStorage.setItem(CONFIG.STORAGE_KEYS.TOKEN, data.accessToken);
            return true;
        } catch {
            this.logout();
            return false;
        }
    }

    setSelectedBranch(branch) {
        this.selectedBranch = branch;
        localStorage.setItem(CONFIG.STORAGE_KEYS.SELECTED_BRANCH, JSON.stringify(branch));
    }

    logout() {
        this.clearSession();
        window.location.reload();
    }

    clearSession() {
        this.token = null;
        this.refreshToken = false;
        this.user = null;
        this.company = null;
        this.selectedBranch = null;
        this.isAuthenticated = false;
        this.sensitiveReauthToken = null;
        Object.values(CONFIG.STORAGE_KEYS).forEach(k => localStorage.removeItem(k));
    }

    getAuthHeaders() {
        const localDeviceId = localStorage.getItem('sgp_local_device_id') || (window.crypto?.randomUUID ? window.crypto.randomUUID() : `device-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        localStorage.setItem('sgp_local_device_id', localDeviceId);
        return {
            'Content-Type': 'application/json',
            ...(this.token ? { 'Authorization': `Bearer ${this.token}` } : {}),
            ...(this.selectedBranch ? { 'X-Branch-Id': this.selectedBranch.id } : {}),
            ...(this.sensitiveReauthToken ? { 'X-Reauth-Token': this.sensitiveReauthToken } : {}),
            'X-Device-ID': localDeviceId
        };
    }

    hasRole(role) { return this.user?.role === role; }
    hasFunction(fn) { return this.user?.activeRoles?.includes(fn); }
}

const auth = new AuthManager();
