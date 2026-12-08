import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sendEmail,
  classifyBrevoError,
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

test('Brevo Primary with Resend Fallback Email Service Test Suite', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  t.afterEach(() => {
    // Restore environment, fetch mock, and in-memory caches after each subtest
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    _clearIdempotencyCache();
  });

  await t.test('1. classifyBrevoError - accurate error categorization and fallback eligibility', () => {
    // 1a. Quota / Credits Exhausted (402 or credit keywords)
    const err402 = classifyBrevoError({
      status: 402,
      data: { code: 'not_enough_credits', message: 'You do not have enough credits to send this email.' },
    });
    assert.equal(err402.category, 'quota_exceeded');
    assert.equal(err402.isFallbackEligible, true);

    const errCreditMsg = classifyBrevoError({
      status: 400,
      data: { code: 'reseller_permission_denied', message: 'Account monthly limit reached' },
    });
    assert.equal(errCreditMsg.category, 'quota_exceeded');
    assert.equal(errCreditMsg.isFallbackEligible, true);

    // 1b. Rate Limit (429)
    const err429 = classifyBrevoError({
      status: 429,
      data: { code: 'too_many_requests', message: 'Rate limit exceeded, retry later' },
    });
    assert.equal(err429.category, 'rate_limit');
    assert.equal(err429.isFallbackEligible, true);

    // 1c. Authentication / Invalid Credentials (401)
    const err401 = classifyBrevoError({
      status: 401,
      data: { code: 'unauthorized', message: 'Key not found' },
    });
    assert.equal(err401.category, 'authentication_error');
    assert.equal(err401.isFallbackEligible, true);

    // 1d. Temporary Outage / Server Errors (5xx)
    const err500 = classifyBrevoError({
      status: 500,
      data: { code: 'server_error', message: 'Internal Server Error' },
    });
    assert.equal(err500.category, 'provider_outage');
    assert.equal(err500.isFallbackEligible, true);

    const err503 = classifyBrevoError({
      status: 503,
      data: { message: 'Service Unavailable' },
    });
    assert.equal(err503.category, 'provider_outage');
    assert.equal(err503.isFallbackEligible, true);

    // 1e. Configuration / Permissions (403)
    const err403 = classifyBrevoError({
      status: 403,
      data: { code: 'permission_denied', message: 'Sender domain not validated' },
    });
    assert.equal(err403.category, 'configuration_error');
    assert.equal(err403.isFallbackEligible, true);

    // 1f. Client validation errors (400 Bad Request) - fallback NOT eligible
    const err400 = classifyBrevoError({
      status: 400,
      data: { code: 'invalid_parameter', message: 'Invalid email address format' },
    });
    assert.equal(err400.category, 'client_error');
    assert.equal(err400.isFallbackEligible, false);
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

  await t.test('3. Brevo Primary Provider - delivers successfully under normal conditions', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.BREVO_FROM = 'MEDEASE <hello@medeasebyheal.com>';

    let brevoCalled = false;
    let resendCalled = false;
    let capturedBrevoPayload = null;
    let capturedBrevoHeaders = null;

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        brevoCalled = true;
        capturedBrevoPayload = JSON.parse(options.body);
        capturedBrevoHeaders = options.headers;
        return new Response(JSON.stringify({ messageId: '<20261017.brevo_primary_123@smtp-relay.brevo.com>' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('api.resend.com')) {
        resendCalled = true;
        return new Response(JSON.stringify({ id: 'resend_should_not_be_called' }), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Welcome to MEDEASE',
      text: 'Hello student',
      html: '<p>Hello student</p>',
    });

    assert.equal(brevoCalled, true, 'Brevo API must be called as primary provider');
    assert.equal(resendCalled, false, 'Resend API must NOT be called when Brevo succeeds');
    assert.equal(result.sent, true);
    assert.equal(result.messageId, '<20261017.brevo_primary_123@smtp-relay.brevo.com>');
    assert.equal(result.provider, 'brevo');
    assert.equal(result.primaryProvider, 'brevo');
    assert.equal(result.fallbackTriggered, false);

    // Verify Brevo payload formatting
    assert.equal(capturedBrevoHeaders['api-key'], 'xkeysib_test_key_456');
    assert.deepEqual(capturedBrevoPayload.sender, { name: 'MEDEASE', email: 'hello@medeasebyheal.com' });
    assert.deepEqual(capturedBrevoPayload.to, [{ email: 'student@example.com' }]);
    assert.equal(capturedBrevoPayload.subject, 'Welcome to MEDEASE');
  });

  await t.test('4. Automatic Fallback to Resend when Brevo quota / credits are exhausted', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.EMAIL_FROM = 'MEDEASE <hello@medeasebyheal.com>';

    let brevoCalls = 0;
    let resendCalls = 0;
    let capturedResendHeaders = null;
    let capturedResendBody = null;

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        brevoCalls++;
        // Simulate Brevo 402 Payment Required / Not Enough Credits
        return new Response(
          JSON.stringify({
            code: 'not_enough_credits',
            message: 'You have insufficient credits to send this email.',
          }),
          {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        resendCalls++;
        capturedResendHeaders = options.headers;
        capturedResendBody = JSON.parse(options.body);
        return new Response(JSON.stringify({ id: 'resend_fallback_success_456' }), {
          status: 200,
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

    assert.equal(brevoCalls, 1, 'Brevo was attempted first as primary');
    assert.equal(resendCalls, 1, 'Resend was automatically called as fallback');
    assert.equal(result.sent, true);
    assert.equal(result.messageId, 'resend_fallback_success_456');
    assert.equal(result.provider, 'resend');
    assert.equal(result.primaryProvider, 'brevo');
    assert.equal(result.fallbackTriggered, true);
    assert.equal(result.failureCategory, 'quota_exceeded');

    // Verify Resend payload contract
    assert.equal(capturedResendHeaders['Authorization'], 'Bearer re_test_key_123');
    assert.deepEqual(capturedResendBody.to, ['student@example.com']);
    assert.equal(capturedResendBody.subject, 'Verify your email');
    assert.equal(capturedResendBody.text, 'Your OTP is 123456');
  });

  await t.test('5. Automatic Fallback to Resend on Brevo Rate Limit (429) and Server Outage (503)', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    // 5a. Brevo 429 Rate Limit
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({ code: 'too_many_requests', message: 'Rate limit exceeded, try later.' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        return new Response(JSON.stringify({ id: 'resend_fallback_ratelimit_1' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const resultRateLimit = await sendEmail({
      to: 'student@example.com',
      subject: 'Password Reset',
      text: 'Reset link',
    });

    assert.equal(resultRateLimit.sent, true);
    assert.equal(resultRateLimit.provider, 'resend');
    assert.equal(resultRateLimit.fallbackTriggered, true);
    assert.equal(resultRateLimit.failureCategory, 'rate_limit');

    // 5b. Brevo 503 Provider Outage
    _clearIdempotencyCache();
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (urlStr.includes('api.resend.com')) {
        return new Response(JSON.stringify({ id: 'resend_fallback_outage_1' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const resultOutage = await sendEmail({
      to: 'student@example.com',
      subject: 'Outage fallback',
      text: 'Hello',
    });

    assert.equal(resultOutage.sent, true);
    assert.equal(resultOutage.provider, 'resend');
    assert.equal(resultOutage.fallbackTriggered, true);
    assert.equal(resultOutage.failureCategory, 'provider_outage');
  });

  await t.test('6. Brevo Invalid Credentials (401 Unauthorized) - clear diagnostics and fallback without repeated retries', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_bad_key_invalid';
    process.env.RESEND_API_KEY = 're_test_key_123';

    let brevoAttempts = 0;
    let resendAttempts = 0;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        brevoAttempts++;
        return new Response(
          JSON.stringify({ code: 'unauthorized', message: 'Key not found' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        resendAttempts++;
        return new Response(JSON.stringify({ id: `resend_auth_fallback_${resendAttempts}` }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    // First call: Brevo returns 401, key is marked invalid, falls back to Resend
    const result1 = await sendEmail({
      to: 'student@example.com',
      subject: 'Auth Test 1',
      text: 'First call',
    });

    assert.equal(brevoAttempts, 1, 'Brevo was attempted once');
    assert.equal(resendAttempts, 1, 'Resend handled fallback');
    assert.equal(result1.sent, true);
    assert.equal(result1.provider, 'resend');
    assert.equal(result1.fallbackTriggered, true);
    assert.equal(result1.failureCategory, 'authentication_error');

    // Second call: Brevo invalid key is in cooldown cache; does NOT call Brevo API again!
    const result2 = await sendEmail({
      to: 'student@example.com',
      subject: 'Auth Test 2',
      text: 'Second call',
    });

    assert.equal(brevoAttempts, 1, 'Brevo API must NOT be repeatedly retried with known-invalid key');
    assert.equal(resendAttempts, 2, 'Resend handled delivery directly under fallback policy');
    assert.equal(result2.sent, true);
    assert.equal(result2.provider, 'resend');
    assert.equal(result2.fallbackTriggered, true);
  });

  await t.test('7. Client Validation Error (400 Bad Request) DOES NOT trigger Resend fallback', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    let resendCalled = false;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({
            code: 'invalid_parameter',
            message: 'Invalid email address',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        resendCalled = true;
        return new Response('{}', { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'invalid-email-address',
      subject: 'Test Bad Request',
      text: 'Hello',
    });

    assert.equal(resendCalled, false, 'Resend must not be called on 400 client validation error');
    assert.equal(result.sent, false);
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, false);
    assert.equal(result.failureCategory, 'client_error');
    assert.match(result.error, /Invalid email address/);
  });

  await t.test('8. Ambiguous network timeout DOES NOT trigger Resend fallback (prevents duplicate emails)', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    let resendCalled = false;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        const timeoutErr = new Error('The operation was aborted due to timeout');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      if (urlStr.includes('api.resend.com')) {
        resendCalled = true;
        return new Response('{}', { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Order Confirmation',
      text: 'Order #1234',
    });

    assert.equal(resendCalled, false, 'Resend must not be triggered on network timeout to avoid duplicate delivery');
    assert.equal(result.sent, false);
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, false);
    assert.equal(result.failureCategory, 'ambiguous_timeout');
    assert.match(result.error, /timeout/i);
  });

  await t.test('9. Meaningful error when both Brevo and Resend fail', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({
            code: 'not_enough_credits',
            message: 'Brevo credit quota exhausted',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        return new Response(
          JSON.stringify({
            statusCode: 500,
            message: 'Resend server is unavailable',
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await sendEmail({
      to: 'student@example.com',
      subject: 'Payment receipt',
      text: 'Details',
    });

    assert.equal(result.sent, false, 'Email must NOT be reported as sent if both providers fail');
    assert.equal(result.provider, 'resend');
    assert.equal(result.fallbackTriggered, true);
    assert.match(result.error, /Brevo primary failed/);
    assert.match(result.error, /Resend fallback failed/);
  });

  await t.test('10. Fallback fails gracefully if RESEND_API_KEY is not configured', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    delete process.env.RESEND_API_KEY;

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({
            code: 'not_enough_credits',
            message: 'Credit quota exhausted',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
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
    assert.match(result.error, /RESEND_API_KEY not configured/);
    assert.equal(result.provider, 'brevo');
    assert.equal(result.fallbackTriggered, false);
  });

  await t.test('11. Idempotency safeguards - duplicate replay prevention and header transmission', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    let fetchCount = 0;
    let passedIdempotencyHeader = null;

    globalThis.fetch = async (url, options) => {
      fetchCount++;
      passedIdempotencyHeader = options.headers['Idempotency-Key'];
      return new Response(JSON.stringify({ messageId: '<brevo_idempotent_1>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const idempotencyKey = 'unique-otp-req-888';

    // First call
    const result1 = await sendEmail({
      to: 'student@example.com',
      subject: 'Verify your email',
      text: 'OTP 888999',
      idempotencyKey,
    });

    assert.equal(result1.sent, true);
    assert.equal(result1.messageId, '<brevo_idempotent_1>');
    assert.equal(fetchCount, 1);
    assert.equal(passedIdempotencyHeader, 'unique-otp-req-888');

    // Second call with same idempotency key - should NOT hit network!
    const result2 = await sendEmail({
      to: 'student@example.com',
      subject: 'Verify your email',
      text: 'OTP 888999',
      idempotencyKey,
    });

    assert.equal(fetchCount, 1, 'Network must NOT be called again for identical idempotency key');
    assert.equal(result2.sent, true);
    assert.equal(result2.messageId, '<brevo_idempotent_1>');
    assert.equal(result2.duplicatePrevented, true);
  });

  await t.test('Password reset links always use the canonical web app URL', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.CLIENT_URL = 'https://medease-qa.vercel.app';

    let capturedBrevoPayload = null;
    globalThis.fetch = async (_url, options) => {
      capturedBrevoPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({ messageId: '<brevo_reset_link_test>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await sendPasswordResetEmail('student+test@example.com', 'token-abc', 'Test User');

    const resetUrl = 'https://medeasebyheal.com/reset-password?token=token-abc&email=student%2Btest%40example.com';
    assert.ok(capturedBrevoPayload.htmlContent.includes(`href="${resetUrl}"`));
    assert.ok(capturedBrevoPayload.textContent.includes(resetUrl));
  });

  await t.test('12. Existing email workflows inherit Brevo Primary and Resend Fallback automatically', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test_key_456';
    process.env.RESEND_API_KEY = 're_test_key_123';

    // Phase 1: All workflows use Brevo Primary under normal operation
    let brevoSentSubjects = [];
    let resendSentSubjects = [];

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        const body = JSON.parse(options.body);
        brevoSentSubjects.push(body.subject);
        return new Response(
          JSON.stringify({ messageId: `<brevo_flow_${brevoSentSubjects.length}>` }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        const body = JSON.parse(options.body);
        resendSentSubjects.push(body.subject);
        return new Response(JSON.stringify({ id: `resend_${resendSentSubjects.length}` }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    // 12a. Test normal flow (Brevo primary) across all transactional email functions
    await sendRegistrationConfirmation('reg@example.com', 'Reg User');
    await sendPaymentReceived('pay@example.com', 'Pay User', 'SUB-123');
    await sendPaymentApproved('pay@example.com', 'Pay User', 'SUB-123');
    await sendPaymentRejected('pay@example.com', 'Pay User', 'Receipt unreadable');
    await sendOtpVerification('otp@example.com', '654321', 'OTP User');
    await sendAccountVerified('acc@example.com', 'Acc User');
    await sendPasswordResetEmail('pwd@example.com', 'token-abc', 'Pwd User');

    assert.equal(resendSentSubjects.length, 0, 'Resend was NOT called when Brevo primary succeeded');
    assert.deepEqual(brevoSentSubjects, [
      'Welcome to MEDEASE',
      'MEDEASE – Payment received',
      'MEDEASE – Payment approved, access activated',
      'MEDEASE – Payment not approved',
      'MEDEASE – Verify your email',
      'MEDEASE – Account verified',
      'MEDEASE – Reset your password',
    ]);

    // Phase 2: All workflows automatically fall back to Resend when Brevo quota is exhausted
    _clearIdempotencyCache();
    let fallbackResendSubjects = [];

    globalThis.fetch = async (url, options) => {
      const urlStr = String(url);
      if (urlStr.includes('api.brevo.com')) {
        return new Response(
          JSON.stringify({ code: 'not_enough_credits', message: 'Quota exhausted' }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('api.resend.com')) {
        const body = JSON.parse(options.body);
        fallbackResendSubjects.push(body.subject);
        return new Response(JSON.stringify({ id: `resend_fb_${fallbackResendSubjects.length}` }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const fbReg = await sendRegistrationConfirmation('reg@example.com', 'Reg User');
    assert.equal(fbReg.provider, 'resend');
    assert.equal(fbReg.fallbackTriggered, true);

    const fbOtp = await sendOtpVerification('otp@example.com', '654321', 'OTP User');
    assert.equal(fbOtp.provider, 'resend');
    assert.equal(fbOtp.fallbackTriggered, true);

    const fbPwd = await sendPasswordResetEmail('pwd@example.com', 'token-abc', 'Pwd User');
    assert.equal(fbPwd.provider, 'resend');
    assert.equal(fbPwd.fallbackTriggered, true);

    assert.deepEqual(fallbackResendSubjects, [
      'Welcome to MEDEASE',
      'MEDEASE – Verify your email',
      'MEDEASE – Reset your password',
    ]);
  });
});
