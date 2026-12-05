# StockGuardPro attendance device tutorial

## What is supported

StockGuardPro supports an employee smartphone as a shared attendance station and can receive verified events from compatible external biometric terminals. On a phone, the browser uses WebAuthn/passkeys. The phone's operating system may verify a local fingerprint, Face ID, face unlock, or device PIN, but StockGuardPro never receives or stores the biometric image or template.

A normal website cannot directly read raw fingerprint data or promise camera facial recognition. Do not use a terminal or browser integration unless its manufacturer provides a supported SDK, API, driver, or integration service. Camera-based face recognition also needs liveness and anti-spoofing controls before it should be enabled for production attendance.

## Configure an employee phone

1. Sign in as the Employer and open **Attendance**.
2. In **Register employee biometrics**, enter a device name and a stable device ID, choose **Shared phone (passkey)**, select the allowed branches, and register the device.
3. In **Attendance Device Configuration**, select the employee who owns the registered phone and click **Activate phone**.
4. On the selected phone, open the **Open kiosk** link. Use HTTPS in production (localhost is acceptable for local testing).
5. On the same phone, register the Employer attendance passkey when prompted.
6. For each employee, enter their employee ID in the enrollment section and choose the phone device. The employee must complete the passkey prompt on that phone using their own supported local authenticator.
7. Test one check-in and confirm it appears in the Employer Attendance dashboard.

Only the active device can submit kiosk attendance. Selecting another phone or deactivating the station revokes the previous device on the backend; hiding a button in the browser is not the security control.

## Daily use

1. Employees open the kiosk, select or enter their employee ID, and choose the enabled authentication method.
2. They complete the phone fingerprint/face/device-unlock prompt.
3. The kiosk shows the employee, employee ID, time, verification method, device, and result.
4. The Employer can review the record in Attendance. Check-out is recorded through the existing attendance flow where enabled.

Employees must never authenticate for another person. If the device reports that its authenticator is unavailable, do not treat that attempt as verified; use only an alternative method explicitly enabled by the Employer.

## Replace or revoke a phone

Deactivate the old station, activate the replacement employee phone, and enroll the replacement phone credentials. Revoke old employee passkeys from the biometric enrollment list. A changed or disconnected device must not continue submitting attendance.

## External fingerprint terminal

Register the device with its manufacturer, model, connection type, and allowed branches. Save the terminal API key securely when StockGuardPro displays it once. The terminal integration must send signed, replay-protected attendance events through the supported endpoint and use the employee's terminal enrollment reference. Test the connection and confirm the synchronization timestamp and attendance record before relying on it for payroll.

## Troubleshooting checklist

- Use HTTPS or localhost; WebAuthn is not available on an arbitrary insecure HTTP address.
- Confirm the phone is the currently active station and that its device ID matches the kiosk URL.
- Confirm the employee was enrolled on that same device and is using their own authenticator.
- Confirm the browser and operating system support passkeys and that a fingerprint/face/device lock is configured locally.
- If a physical terminal is involved, verify its vendor SDK/API integration rather than expecting the website to read the reader directly.
- Review the Attendance dashboard and device status after a test; do not manually mark an unverified attempt as biometric attendance.
