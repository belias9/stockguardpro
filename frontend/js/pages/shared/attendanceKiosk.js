(() => {
    const params = new URLSearchParams(window.location.search);
    const deviceId = params.get('device') || '';
    const byId = id => document.getElementById(id);
    const status = message => { byId('kiosk-status').textContent = message; };
    const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    async function init() {
        if (!deviceId) { status('This attendance link is missing its device ID. Ask your Employer to open the kiosk link again.'); return; }
        localStorage.setItem('stockguardproAttendanceDeviceId', deviceId);
        try {
            const response = await fetch(`${CONFIG.API_BASE_URL}/attendance/kiosk/${encodeURIComponent(deviceId)}`);
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Attendance phone is unavailable');
            byId('kiosk-title').textContent = `${data.device.name} attendance`;
            byId('branch-id').innerHTML = (data.device.branches || []).map(branch => `<option value="${escape(branch.id)}">${escape(branch.name)}</option>`).join('');
            if (!data.device.branches?.length) throw new Error('No attendance branches are configured for this phone');
        } catch (error) { status(error.message); byId('clock-in').disabled = true; byId('clock-out').disabled = true; }
    }

    async function record(action) {
        const employeeId = byId('employee-id').value.trim(); const branchId = byId('branch-id').value;
        if (!employeeId || !branchId) { status('Enter your employee ID and choose the branch.'); return; }
        byId('clock-in').disabled = true; byId('clock-out').disabled = true; status('Waiting for phone verification…');
        try {
            if (!window.SimpleWebAuthnBrowser?.startAuthentication) throw new Error('This phone browser does not support passkeys.');
            const body = { deviceId, employeeId, branchId, action };
            const optionsResponse = await fetch(`${CONFIG.API_BASE_URL}/attendance/kiosk/passkeys/options`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const options = await optionsResponse.json(); if (!optionsResponse.ok) throw new Error(options.error || 'Could not start verification');
            const credential = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options.options });
            const verifyResponse = await fetch(`${CONFIG.API_BASE_URL}/attendance/kiosk/passkeys/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, credential }) });
            const result = await verifyResponse.json(); if (!verifyResponse.ok) throw new Error(result.error || 'Attendance was not recorded');
            status(`${action === 'clock_in' ? 'Clock-in' : 'Clock-out'} recorded. ${result.message || ''}`);
            byId('employee-id').value = '';
        } catch (error) { status(error.message); }
        finally { byId('clock-in').disabled = false; byId('clock-out').disabled = false; }
    }

    byId('clock-in').addEventListener('click', () => record('clock_in'));
    byId('clock-out').addEventListener('click', () => record('clock_out'));
    init();
})();
