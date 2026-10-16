import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sendEmail,
  isResendQuotaError,
  parseEmailAddress,
  formatBrevoRecipients,
  _clearIdempotencyCache,
  sendRegistrationConfirmation,
  sendPaymentReceived,
  sendPaymentApproved,
  sendPaymentRejected,
  sendOtpVerification,
  sendAccountVerified,
  sendPasswordResetEmail,
} from '../src/utils/email.js';

test('Brevo Fallback Email Service Test Suite', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  t.afterEach(() => {
    // Restore environment and fetch after each subtest
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    _clearIdempotencyCache();
  });

  await t.test('1. isResendQuotaError - accurate detection of quota exhaustion', () => {
    // 1a. Explicit Resend error names
    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { statusCode: 429, name: 'daily_quota_exceeded', message: 'You have exceeded your daily email sending quota.' },
      }),
      true,
      'daily_quota_exceeded name should return true'
    );

    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { statusCode: 429, name: 'monthly_quota_exceeded', message: 'Monthly quota exceeded' },
      }),
      true,
      'monthly_quota_exceeded name should return true'
    );

    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { statusCode: 429, name: 'quota_exceeded', message: 'Plan quota exceeded' },
      }),
      true,
      'quota_exceeded name should return true'
    );

    // 1b. Resend quota header
    const mockHeaders = new Headers();
    mockHeaders.set('x-resend-daily-quota', '0');
    assert.equal(
      isResendQuotaError({
        status: 429,
        headers: mockHeaders,
        data: { message: 'Quota reached' },
      }),
      true,
      'x-resend-daily-quota: 0 should return true'
    );

    // 1c. Quota keywords in message
    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { message: 'You have reached your daily limit on the free tier.' },
      }),
      true,
      'daily limit in message should return true'
    );

    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { message: 'Free-tier limit exceeded. Upgrade your plan to send more.' },
      }),
      true,
      'free-tier limit in message should return true'
    );

    // 1d. HTTP 403 / 422 with quota message
    assert.equal(
      isResendQuotaError({
        status: 403,
        data: { message: 'Daily sending quota reached. Please upgrade to send more emails.' },
      }),
      true,
      '403 with daily sending quota should return true'
    );

    // 1e. Negative cases - standard rate limit burst (10 req/s)
    assert.equal(
      isResendQuotaError({
        status: 429,
        data: { statusCode: 429, name: 'rate_limit_exceeded', message: 'Too many requests. Please retry in 1 second.' },
      }),
      false,
      'rate_limit_exceeded without daily quota should return false'
    );

    // 1f. Negative cases - 400 Bad Request
    assert.equal(
      isResendQuotaError({
        status: 400,
        data: { statusCode: 400, name: 'invalid_parameter', message: 'The `to` field is invalid.' },
      }),
      false,
      '400 Bad Request should return false'
    );

    // 1g. Negative cases - 401 Unauthorized
    assert.equal(
      isResendQuotaError({
        status: 401,
        data: { statusCode: 401, name: 'missing_api_key', message: 'API key is invalid' },
      }),
      false,
      '401 Unauthorized should return false'
    );

    // 1h. Negative cases - 500 Server Error
    assert.equal(
      isResendQuotaError({
        status: 500,
        data: { statusCode: 500, message: 'Internal Server Error' },
      }),
      false,
      '500 Server Error should return false'
    );

    // 1i. Negative cases - AbortError / Timeout
    assert.equal(
      isResendQuotaError({
        message: 'The operation was aborted',
        error: 'TimeoutError',
      }),
      false,
      'Timeout / AbortError should return false'
    );
  });

  await t.test('2. Address parsing and Brevo recipient formatting', () => {
    assert.deepEqual(parseEmailAddress('MEDEASE <hello@medeasebyheal.com>'), {
      name: 'MEDEASE',
      email: 'hello@medeasebyheal.com',
    });

    assert.deepEqual(parseEmailAddress('hello@medeasebyheal.com'), {
      name: 'MEDEASE',
      email: 'hello@medeasebyheal.com',
    });

    assert.deepEqual(parseEmailAddress('"MedEase Support" <support@medeasebyheal.com>'), {
      name: 'MedEase Support',
      email: 'support@medeasebyheal.com',
    });

    const formatted = formatBrevoRecipients([
      'student1@example.com',
      'Dr. Alice <alice@hospital.com>',
      { email: 'bob@example.com', name: 'Bob' },
    ]);

    assert.deepEqual(formatted, [
      { email: 'student1@example.com' },
      { email: 'alice@hospital.com', name: 'Dr. Alice' },
      { email: 'bob@example.com', name: 'Bob' },
    ]);
  });

  await t.test('3. Resend Primary Provider - delivers successfully under normal conditions', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let resendCalled = false;
    let brevoCalled = false;
    let capturedResendPayload = null;

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        resendCalled = true;
        capturedResendPayload = JSON.parse(options.body);
        assert.equal(options.headers['Authorization'], 'Bearer re_test_key_123');
        return new Response(JSON.stringify({ id: 'resend_msg_abc123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('api.brevo.com')) {
        brevoCalled = true;
        return new Response(JSON.stringify({ messageId: 'brevo_should_not_be_called' }), { status: 201 });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Welcome to MEDEASE',
      text: 'Hello student',
      html: '<p>Hello student</p>',
    });

    assert.equal(resendCalled, true, 'Resend API should have been called');
    assert.equal(brevoCalled, false, 'Brevo API must NOT be called when Resend succeeds');
    assert.equal(result.sent, true);
    assert.equal(result.messageId, 'resend_msg_abc123');
    assert.equal(result.provider, 'resend');
    assert.equal(result.fallbackTriggered, false);
    assert.deepEqual(capturedResendPayload.to, ['student@example.com']);
  });

  await t.test('4. Automatic Fallback to Brevo when Resend daily quota is exhausted', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.EMAIL_FROM = 'MEDEASE <hello@medeasebyheal.com>';

    let resendCalls = 0;
    let brevoCalls = 0;
    let capturedBrevoHeaders = null;
    let capturedBrevoBody = null;

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        resendCalls++;
        return new Response(
          JSON.stringify({
            statusCode: 429,
            name: 'daily_quota_exceeded',
            message: 'You have exceeded your daily email sending quota.',
          }),
          {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      if (urlStr.includes('api.brevo.com')) {
        brevoCalls++;
        capturedBrevoHeaders = options.headers;
        capturedBrevoBody = JSON.parse(options.body);
        return new Response(JSON.stringify({ messageId: '<202610161450.brevo_fallback_789@smtp.brevo.com>' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Verify your email',
      text: 'Your OTP is 123456',
      html: '<p>Your OTP is 123456</p>',
    });

    assert.equal(resendCalls, 1, 'Resend was attempted first');
    assert.equal(brevoCalls, 1, 'Brevo was automatically called as fallback');
    assert.equal(result.sent, true);
    assert.equal(result.messageId, '<202610161450.brevo_fallback_789@smtp.brevo.com>');
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, true);

    // Verify Brevo API contract
    assert.equal(capturedBrevoHeaders['api-key'], 'xkeysib_test_key_456');
    assert.equal(capturedBrevoHeaders['content-type'], 'application/json');
    assert.equal(capturedBrevoHeaders['accept'], 'application/json');

    assert.deepEqual(capturedBrevoBody.sender, { name: 'MEDEASE', email: 'hello@medeasebyheal.com' });
    assert.deepEqual(capturedBrevoBody.to, [{ email: 'student@example.com' }]);
    assert.equal(capturedBrevoBody.subject, 'Verify your email');
    assert.equal(capturedBrevoBody.textContent, 'Your OTP is 123456');
    assert.equal(capturedBrevoBody.htmlContent, '<p>Your OTP is 123456</p>');
  });

  await t.test('5. Non-quota Resend errors DO NOT trigger Brevo fallback', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let brevoCalled = false;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        return new Response(
          JSON.stringify({
            statusCode: 400,
            name: 'validation_error',
            message: 'Domain not verified for sender',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.brevo.com')) {
        brevoCalled = true;
        return new Response('{}', { status: 201 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Test Non-Quota',
      text: 'Hello',
    });

    assert.equal(brevoCalled, false, 'Brevo must not be called on 400 validation error');
    assert.equal(result.sent, false);
    assert.equal(result.provider, 'resend');
    assert.equal(result.fallbackTriggered, false);
    assert.match(result.error, /Domain not verified/);
  });

  await t.test('6. Ambiguous network timeout DOES NOT trigger Brevo fallback (prevent duplicate emails)', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let brevoCalled = false;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        const timeoutErr = new Error('The operation was aborted due to timeout');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      if (urlStr.includes('api.brevo.com')) {
        brevoCalled = true;
        return new Response('{}', { status: 201 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Order Confirmation',
      text: 'Order #1234',
    });

    assert.equal(brevoCalled, false, 'Brevo must not be triggered on network timeout to avoid duplicate emails');
    assert.equal(result.sent, false);
    assert.equal(result.provider, 'resend');
    assert.equal(result.fallbackTriggered, false);
    assert.match(result.error, /timeout/i);
  });

  await t.test('7. Idempotency safeguards - duplicate replay prevention and header transmission', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let fetchCount = 0;
    let passedIdempotencyHeader = null;

    globalThis.fetch = async (url, options) => {
      fetchCount++;
      passedIdempotencyHeader = options.headers['Idempotency-Key'];
      return new Response(JSON.stringify({ id: 'resend_msg_idempotent_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const idempotencyKey = 'unique-otp-req-999';

    // First call
    const result1 = await sendEmail({
      to: 'student@example.com',
      subject: 'Verify your email',
      text: 'OTP 888999',
      idempotencyKey,
    });

    assert.equal(result1.sent, true);
    assert.equal(result1.messageId, 'resend_msg_idempotent_1');
    assert.equal(fetchCount, 1);
    assert.equal(passedIdempotencyHeader, 'unique-otp-req-999');

    // Second call with same idempotency key - should NOT hit network!
    const result2 = await sendEmail({
      to: 'student@example.com',
      subject: 'Verify your email',
      text: 'OTP 888999',
      idempotencyKey,
    });

    assert.equal(fetchCount, 1, 'Network must NOT be called again for identical idempotency key');
    assert.equal(result2.sent, true);
    assert.equal(result2.messageId, 'resend_msg_idempotent_1');
    assert.equal(result2.duplicatePrevented, true);
  });

  await t.test('8. Fallback fails if BREVO_API_KEY is not configured', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    delete process.env.BREVO_API_KEY;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        return new Response(
          JSON.stringify({
            statusCode: 429,
            name: 'daily_quota_exceeded',
            message: 'Daily quota exceeded',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Welcome',
      text: 'Hello',
    });

    assert.equal(result.sent, false);
    assert.match(result.error, /BREVO_API_KEY not configured/);
    assert.equal(result.provider, 'resend');
    assert.equal(result.fallbackTriggered, false);
  });

  await t.test('9. Meaningful error when both Resend and Brevo fail', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        return new Response(
          JSON.stringify({
            statusCode: 429,
            name: 'daily_quota_exceeded',
            message: 'You have reached your daily quota limit',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({
            code: 'unauthorized',
            message: 'Invalid Brevo API key provided',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Welcome',
      text: 'Hello',
    });

    assert.equal(result.sent, false);
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, true);
    assert.match(result.error, /Resend daily quota exhausted/);
    assert.match(result.error, /Brevo fallback failed/);
  });

  await t.test('10. Brevo works as primary provider if RESEND_API_KEY is not configured', async () => {
    delete process.env.RESEND_API_KEY;
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let brevoCalled = false;

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        brevoCalled = true;
        assert.equal(options.headers['api-key'], 'xkeysib_test_key_456');
        return new Response(JSON.stringify({ messageId: '<direct_brevo_primary_001>' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Direct Brevo send',
      text: 'Hello from direct Brevo',
    });

    assert.equal(brevoCalled, true);
    assert.equal(result.sent, true);
    assert.equal(result.messageId, '<direct_brevo_primary_001>');
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, false);
  });

  await t.test('11. Existing email workflows inherit Brevo fallback automatically', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';

    let brevoSentSubjects = [];

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.resend.com')) {
        // Always simulate daily quota exhausted
        return new Response(
          JSON.stringify({
            statusCode: 429,
            name: 'daily_quota_exceeded',
            message: 'Daily quota limit reached',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.brevo.com')) {
        const body = JSON.parse(options.body);
        brevoSentSubjects.push(body.subject);
        return new Response(
          JSON.stringify({ messageId: `<brevo_flow_${brevoSentSubjects.length}>` }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    // Test sendRegistrationConfirmation
    const regResult = await sendRegistrationConfirmation('reg@example.com', 'Reg User');
    assert.equal(regResult.sent, true);
    assert.equal(regResult.provider, 'brevo');
    assert.equal(regResult.fallbackTriggered, true);

    // Test sendPaymentReceived
    const payRecResult = await sendPaymentReceived('pay@example.com', 'Pay User', 'SUB-123');
    assert.equal(payRecResult.sent, true);
    assert.equal(payRecResult.provider, 'brevo');

    // Test sendPaymentApproved
    const payAppResult = await sendPaymentApproved('pay@example.com', 'Pay User', 'SUB-123');
    assert.equal(payAppResult.sent, true);
    assert.equal(payAppResult.provider, 'brevo');

    // Test sendPaymentRejected
    const payRejResult = await sendPaymentRejected('pay@example.com', 'Pay User', 'Receipt unreadable');
    assert.equal(payRejResult.sent, true);
    assert.equal(payRejResult.provider, 'brevo');

    // Test sendOtpVerification
    const otpResult = await sendOtpVerification('otp@example.com', '654321', 'OTP User');
    assert.equal(otpResult.sent, true);
    assert.equal(otpResult.provider, 'brevo');

    // Test sendAccountVerified
    const accVerResult = await sendAccountVerified('acc@example.com', 'Acc User');
    assert.equal(accVerResult.sent, true);
    assert.equal(accVerResult.provider, 'brevo');

    // Test sendPasswordResetEmail
    const pwdResult = await sendPasswordResetEmail('pwd@example.com', 'token-abc', 'Pwd User');
    assert.equal(pwdResult.sent, true);
    assert.equal(pwdResult.provider, 'brevo');

    assert.deepEqual(brevoSentSubjects, [
      'Welcome to MEDEASE',
      'MEDEASE – Payment received',
      'MEDEASE – Payment approved, access activated',
      'MEDEASE – Payment not approved',
      'MEDEASE – Verify your email',
      'MEDEASE – Account verified',
      'MEDEASE – Reset your password',
    ]);
  });
});
