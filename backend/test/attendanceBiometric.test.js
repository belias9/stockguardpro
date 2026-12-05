const Device = require('../models/Device');
const User = require('../models/User');
const BiometricEnrollment = require('../models/BiometricEnrollment');

describe('attendance biometric enrollment boundaries', () => {
    test('a shared attendance device supports explicit branch scopes', () => {
        expect(Device.schema.path('attendanceBranches').instance).toBe('Array');
        expect(Device.schema.path('isSharedAttendance').options.default).toBe(false);
    });

    test('employee passkeys can be bound to a shared device without storing biometric templates', () => {
        expect(User.schema.path('passkeys').schema.path('attendanceDevice').options.ref).toBe('Device');
        expect(User.schema.path('passkeys').schema.path('enrollmentMode').enumValues).toContain('shared_phone');
        expect(User.schema.path('passkeyChallengePurpose').enumValues).toContain('kiosk_clock_in');
        expect(User.schema.path('fingerprintTemplate').options.select).toBe(false);
        expect(User.schema.path('faceTemplate').options.select).toBe(false);
    });

    test('hardware enrollment requests retain tenant, employee, branch and device scope', () => {
        expect(BiometricEnrollment.schema.path('company').options.required).toBe(true);
        expect(BiometricEnrollment.schema.path('employee').options.required).toBe(true);
        expect(BiometricEnrollment.schema.path('device').options.required).toBe(true);
        expect(BiometricEnrollment.schema.path('status').enumValues).toEqual(['pending', 'enrolled', 'failed', 'revoked']);
    });
});
