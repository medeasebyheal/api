import nodemailer from 'nodemailer';

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  const user = process.env.GMAIL_USER || process.env.SMTP_USER || process.env.EMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || process.env.EMAIL_PASS;
  if (!user || !pass) {
    console.warn('[EMAIL WARNING] GMAIL_USER / GMAIL_APP_PASSWORD (or SMTP_USER / SMTP_PASS) not configured in environment.');
    return null;
  }

  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 465;
  const secure = process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE === 'true' : (port === 465);

  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 15000,
  });
  return transporter;
}

const EMAIL_STYLES = `
  body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; font-size: 16px; line-height: 1.6; color: #334155; -webkit-font-smoothing: antialiased; }
  .wrapper { width: 100%; background-color: #f1f5f9; padding: 32px 16px; }
  .container { max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1); overflow: hidden; }
  .header { background: linear-gradient(135deg, #0d9488 0%, #0f766e 100%); padding: 28px 32px; text-align: center; }
  .brand { font-size: 24px; font-weight: 700; color: #ffffff; letter-spacing: -0.5px; margin: 0; }
  .content { padding: 32px; }
  .greeting { font-size: 18px; font-weight: 600; color: #0f172a; margin: 0 0 16px 0; }
  .body-text { margin: 0 0 16px 0; color: #475569; }
  .body-text:last-child { margin-bottom: 0; }
  .highlight { background-color: #ccfbf1; color: #0f766e; padding: 2px 8px; border-radius: 6px; font-weight: 600; }
  .otp-box { display: inline-block; background: linear-gradient(135deg, #0d9488 0%, #0f766e 100%); color: #ffffff; font-size: 28px; font-weight: 700; letter-spacing: 8px; padding: 16px 24px; border-radius: 12px; margin: 16px 0; }
  .reason-box { background-color: #fef2f2; border-left: 4px solid #dc2626; padding: 12px 16px; margin: 16px 0; border-radius: 0 8px 8px 0; color: #991b1b; font-size: 15px; }
  .footer { padding: 24px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 13px; color: #64748b; text-align: center; }
  .footer a { color: #0d9488; text-decoration: none; font-weight: 500; }
  .divider { height: 1px; background-color: #e2e8f0; margin: 24px 0; }
  .status-badge { display: inline-block; padding: 6px 12px; border-radius: 9999px; font-size: 13px; font-weight: 600; }
  .status-success { background-color: #d1fae5; color: #065f46; }
  .status-pending { background-color: #fef3c7; color: #92400e; }
  .status-rejected { background-color: #fee2e2; color: #991b1b; }
`;

export function wrapEmailHtml(content) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MEDEASE</title>
  <style>${EMAIL_STYLES}</style>
</head>
<body>
  <div class="wrapper">
    <div class="container">
      <div class="header">
        <h1 class="brand">MEDEASE</h1>
      </div>
      <div class="content">
        ${content}
      </div>
      <div class="footer">
        This email was sent by MEDEASE. If you did not expect it, you can safely ignore it.
      </div>
    </div>
  </div>
</body>
</html>`;
}

function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFromAddress() {
  const from = (process.env.EMAIL_FROM || process.env.RESEND_FROM || 'hello@medeasebyheal.com').trim();
  if (from.includes('<') && from.includes('>')) {
    return from;
  }
  return `MEDEASE <${from}>`;
}

export function parseEmailAddress(addressStr, defaultName = 'MEDEASE') {
  if (!addressStr || typeof addressStr !== 'string') {
    return { name: defaultName, email: 'hello@medeasebyheal.com' };
  }
  const trimmed = addressStr.trim();
  const match = trimmed.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    const name = match[1].replace(/^["']|["']$/g, '').trim() || defaultName;
    const email = match[2].trim();
    return { name, email };
  }
  return { name: defaultName, email: trimmed };
}

export function formatBrevoRecipients(to) {
  const list = Array.isArray(to) ? to : [to];
  return list.map(item => {
    if (typeof item === 'string') {
      const parsed = parseEmailAddress(item, '');
      return parsed.name ? { email: parsed.email, name: parsed.name } : { email: parsed.email };
    }
    if (item && typeof item === 'object') {
      return {
        email: item.email,
        ...(item.name ? { name: item.name } : {})
      };
    }
    return { email: String(item || '') };
  });
}

function summarizeRecipients(to) {
  if (Array.isArray(to)) {
    return to.map(r => (typeof r === 'object' && r ? r.email : String(r))).join(', ');
  }
  if (typeof to === 'object' && to) {
    return to.email || JSON.stringify(to);
  }
  return String(to || '');
}

function getBrevoSender() {
  const rawFrom = (process.env.BREVO_FROM || process.env.EMAIL_FROM || process.env.RESEND_FROM || 'hello@medeasebyheal.com').trim();
  return parseEmailAddress(rawFrom, 'MEDEASE');
}

export function isResendQuotaError({ status, data, headers, message, error } = {}) {
  const statusCode = status || data?.statusCode || data?.error?.statusCode;
  const name = String(data?.name || data?.error?.name || data?.error || error || '').toLowerCase();
  const msg = String(data?.message || data?.error?.message || message || '').toLowerCase();

  // 1. Check Resend response header if available
  if (headers && typeof headers.get === 'function') {
    const dailyQuotaHeader = headers.get('x-resend-daily-quota');
    if (dailyQuotaHeader === '0') {
      return true;
    }
  }

  // 2. Explicit error names emitted by Resend API
  if (
    name === 'daily_quota_exceeded' ||
    name === 'monthly_quota_exceeded' ||
    name === 'quota_exceeded'
  ) {
    return true;
  }

  // 3. Known quota / daily limit keywords
  const quotaKeywords = [
    'daily_quota_exceeded',
    'monthly_quota_exceeded',
    'quota_exceeded',
    'daily quota',
    'daily sending quota',
    'daily email quota',
    'daily limit',
    'monthly quota',
    'quota exceeded',
    'free tier limit',
    'free-tier limit',
    'free tier quota',
    'free plan limit',
    'exceeded your daily',
    'exceeded the daily',
    'reached your daily',
    'reached the daily',
    'upgrade your plan',
    'upgrade to send more'
  ];

  const matchesKeyword = quotaKeywords.some(keyword => msg.includes(keyword) || name.includes(keyword));

  // If HTTP 429 Too Many Requests
  if (statusCode === 429) {
    // Standard burst rate limit (10 req/s) is NOT daily quota exhaustion unless msg specifies quota
    if (name === 'rate_limit_exceeded' && !msg.includes('daily') && !msg.includes('quota')) {
      return false;
    }
    return matchesKeyword || name.includes('quota');
  }

  // If HTTP 403 or 422 with explicit quota keyword
  if ((statusCode === 403 || statusCode === 422) && matchesKeyword) {
    return true;
  }

  return false;
}

// In-memory idempotency cache & in-flight de-duplication
const idempotencyCache = new Map();
const inFlightRequests = new Map();
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000; // 10 minutes

function cleanExpiredIdempotencyKeys() {
  const now = Date.now();
  for (const [key, entry] of idempotencyCache.entries()) {
    if (now - entry.timestamp > IDEMPOTENCY_TTL_MS) {
      idempotencyCache.delete(key);
    }
  }
}

export function _clearIdempotencyCache() {
  idempotencyCache.clear();
  inFlightRequests.clear();
}

async function sendWithResend({ to, subject, text, html, idempotencyKey }) {
  const fromAddress = getFromAddress();
  const headers = {
    'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from: fromAddress,
      to: Array.isArray(to) ? to : [to],
      subject,
      text: text || undefined,
      html: html || undefined,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg = data.message || data.error || `HTTP ${response.status} ${response.statusText}`;
    const isQuota = isResendQuotaError({
      status: response.status,
      data,
      headers: response.headers,
      message: errorMsg,
    });
    return {
      success: false,
      isQuotaExceeded: isQuota,
      status: response.status,
      error: errorMsg,
      data,
    };
  }

  return {
    success: true,
    messageId: data.id,
  };
}

async function sendWithBrevo({ to, subject, text, html, idempotencyKey }) {
  if (!process.env.BREVO_API_KEY) {
    return {
      success: false,
      error: 'BREVO_API_KEY not configured in environment',
    };
  }

  const sender = getBrevoSender();
  const formattedTo = formatBrevoRecipients(to);

  const headers = {
    'accept': 'application/json',
    'api-key': process.env.BREVO_API_KEY,
    'content-type': 'application/json',
  };

  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const body = {
    sender,
    to: formattedTo,
    subject,
  };

  if (html) body.htmlContent = html;
  if (text) body.textContent = text;
  if (idempotencyKey) {
    body.headers = {
      'X-Mailin-custom': idempotencyKey,
      'Idempotency-Key': idempotencyKey,
    };
  }

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg = data.message || data.code || `HTTP ${response.status} ${response.statusText}`;
    return {
      success: false,
      status: response.status,
      error: errorMsg,
      data,
    };
  }

  return {
    success: true,
    messageId: data.messageId || data.id,
  };
}

async function sendWithSmtp({ to, subject, text, html }) {
  const trans = getTransporter();
  const authUser = process.env.GMAIL_USER || process.env.SMTP_USER || process.env.EMAIL_USER;
  if (!trans || !authUser) {
    return {
      success: false,
      error: 'SMTP transporter not configured on server (missing GMAIL_USER or GMAIL_APP_PASSWORD)',
    };
  }

  const fromAddress = getFromAddress();
  const info = await trans.sendMail({
    from: fromAddress,
    to,
    subject,
    text: text || undefined,
    html: html || undefined,
  });

  return {
    success: true,
    messageId: info.messageId,
  };
}

export async function sendEmail({ to, subject, text, html, idempotencyKey }) {
  const recipientSummary = summarizeRecipients(to);

  // Idempotency check & cache lookup
  if (idempotencyKey) {
    cleanExpiredIdempotencyKeys();
    const cached = idempotencyCache.get(idempotencyKey);
    if (cached && (Date.now() - cached.timestamp < IDEMPOTENCY_TTL_MS)) {
      console.log(`[EMAIL IDEMPOTENCY] Replay prevented for idempotency key "${idempotencyKey}" (Original Message ID: ${cached.result.messageId})`);
      return { ...cached.result, duplicatePrevented: true };
    }

    if (inFlightRequests.has(idempotencyKey)) {
      console.log(`[EMAIL IDEMPOTENCY] Joining in-flight request for idempotency key "${idempotencyKey}"`);
      return inFlightRequests.get(idempotencyKey);
    }
  }

  const executeSend = async () => {
    // 1. Primary: Resend HTTP API
    if (process.env.RESEND_API_KEY) {
      try {
        const resendResult = await sendWithResend({ to, subject, text, html, idempotencyKey });

        if (resendResult.success) {
          console.log(`[EMAIL SUCCESS via Resend API] Sent to ${recipientSummary} (Message ID: ${resendResult.messageId})`);
          return {
            sent: true,
            messageId: resendResult.messageId,
            provider: 'resend',
            fallbackTriggered: false,
          };
        }

        // Resend failed - determine if it is due to daily sending quota exhaustion
        if (resendResult.isQuotaExceeded) {
          console.warn(`[EMAIL FALLBACK] Resend daily sending quota exhausted (${resendResult.error}). Attempting automatic fallback to Brevo for recipient: ${recipientSummary}`);

          // Automatic Fallback to Brevo
          if (process.env.BREVO_API_KEY) {
            try {
              const brevoResult = await sendWithBrevo({ to, subject, text, html, idempotencyKey });

              if (brevoResult.success) {
                console.log(`[EMAIL SUCCESS via Brevo API (Fallback)] Sent to ${recipientSummary} (Message ID: ${brevoResult.messageId})`);
                return {
                  sent: true,
                  messageId: brevoResult.messageId,
                  provider: 'brevo',
                  fallbackTriggered: true,
                };
              }

              console.error(`[EMAIL ERROR via Brevo API (Fallback)] Failed to send email to ${recipientSummary}: ${brevoResult.error}`);
              console.error(`[EMAIL DELIVERY FAILED] Both Resend and Brevo providers failed for recipient: ${recipientSummary}`);
              return {
                sent: false,
                error: `Resend daily quota exhausted (${resendResult.error}); Brevo fallback failed: ${brevoResult.error}`,
                provider: 'brevo',
                fallbackTriggered: true,
              };
            } catch (brevoErr) {
              console.error(`[EMAIL ERROR via Brevo API (Fallback)] Exception while sending email to ${recipientSummary}: ${brevoErr.message}`);
              return {
                sent: false,
                error: `Resend daily quota exhausted (${resendResult.error}); Brevo fallback error: ${brevoErr.message}`,
                provider: 'brevo',
                fallbackTriggered: true,
              };
            }
          } else {
            console.error(`[EMAIL ERROR] Resend daily sending quota exhausted (${resendResult.error}), but Brevo fallback is not configured (missing BREVO_API_KEY).`);
            return {
              sent: false,
              error: `Resend daily quota exhausted (${resendResult.error}); Brevo fallback unavailable (BREVO_API_KEY not configured)`,
              provider: 'resend',
              fallbackTriggered: false,
            };
          }
        }

        // Non-quota Resend failure (e.g. 400 Bad Request, 401 Unauthorized, etc.)
        // DO NOT fallback to Brevo to prevent duplicate delivery or unnecessary provider switching
        console.error(`[EMAIL ERROR via Resend API] Failed to send email to ${recipientSummary}: ${resendResult.error} (Fallback not triggered: non-quota error)`);
        return {
          sent: false,
          error: resendResult.error,
          provider: 'resend',
          fallbackTriggered: false,
        };
      } catch (resendErr) {
        // Network timeout / connection reset / fetch exception
        // DO NOT fallback to Brevo on ambiguous network timeouts to prevent duplicate delivery!
        console.error(`[EMAIL ERROR via Resend API] Network or connection error to ${recipientSummary}: ${resendErr.message} (Fallback not triggered to prevent duplicate delivery)`);
        return {
          sent: false,
          error: resendErr.message,
          provider: 'resend',
          fallbackTriggered: false,
        };
      }
    }

    // 2. Direct Brevo API (if RESEND_API_KEY is not set but BREVO_API_KEY is configured)
    if (process.env.BREVO_API_KEY) {
      try {
        const brevoResult = await sendWithBrevo({ to, subject, text, html, idempotencyKey });
        if (brevoResult.success) {
          console.log(`[EMAIL SUCCESS via Brevo API] Sent to ${recipientSummary} (Message ID: ${brevoResult.messageId})`);
          return {
            sent: true,
            messageId: brevoResult.messageId,
            provider: 'brevo',
            fallbackTriggered: false,
          };
        }
        console.error(`[EMAIL ERROR via Brevo API] Failed to send email to ${recipientSummary}: ${brevoResult.error}`);
        return {
          sent: false,
          error: brevoResult.error,
          provider: 'brevo',
          fallbackTriggered: false,
        };
      } catch (err) {
        console.error(`[EMAIL ERROR via Brevo API] Exception sending email to ${recipientSummary}: ${err.message}`);
        return {
          sent: false,
          error: err.message,
          provider: 'brevo',
          fallbackTriggered: false,
        };
      }
    }

    // 3. Fallback to Nodemailer SMTP (smtp.gmail.com or custom SMTP host)
    try {
      const smtpResult = await sendWithSmtp({ to, subject, text, html });
      if (smtpResult.success) {
        console.log(`[EMAIL SUCCESS via SMTP] Sent to ${recipientSummary} (Message ID: ${smtpResult.messageId})`);
        return {
          sent: true,
          messageId: smtpResult.messageId,
          provider: 'smtp',
          fallbackTriggered: false,
        };
      }
      console.error(`[EMAIL ERROR via SMTP] Failed to send email to ${recipientSummary}: ${smtpResult.error}`);
      return {
        sent: false,
        error: smtpResult.error,
        provider: 'smtp',
        fallbackTriggered: false,
      };
    } catch (err) {
      console.error(`[EMAIL ERROR via SMTP] Failed to send email to ${recipientSummary}: ${err.message}`);
      return {
        sent: false,
        error: err.message,
        provider: 'smtp',
        fallbackTriggered: false,
      };
    }
  };

  if (idempotencyKey) {
    const sendPromise = executeSend();
    inFlightRequests.set(idempotencyKey, sendPromise);
    try {
      const result = await sendPromise;
      if (result && result.sent) {
        idempotencyCache.set(idempotencyKey, { result, timestamp: Date.now() });
      }
      return result;
    } finally {
      inFlightRequests.delete(idempotencyKey);
    }
  }

  return await executeSend();
}


export async function sendRegistrationConfirmation(email, name, options = {}) {
  const safeName = escapeHtml(name);
  return sendEmail({
    to: email,
    subject: 'Welcome to MEDEASE',
    text: `Hi ${name}, you have successfully registered. Please complete payment and wait for admin verification to access content.`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text">You have successfully registered on <span class="highlight">MEDEASE</span>.</p>
      <p class="body-text">Next steps:</p>
      <ul style="margin: 0 0 16px 0; padding-left: 24px; color: #475569;">
        <li style="margin-bottom: 8px;">Complete your package payment</li>
        <li style="margin-bottom: 8px;">Wait for admin verification</li>
        <li>Then you can access all your purchased content</li>
      </ul>
      <p class="body-text">We're glad to have you on board.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendPaymentReceived(email, name, subscriptionId, options = {}) {
  const safeName = escapeHtml(name);
  const safeSub = escapeHtml(subscriptionId);
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Payment received',
    text: `Hi ${name}, we have received your payment (Subscription ID: ${subscriptionId}). Your account will be activated after admin verification.`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text">We have received your payment.</p>
      ${safeSub ? `<p class="body-text">Subscription ID: <span class="highlight">${safeSub}</span></p>` : ''}
      <p class="body-text"><span class="status-badge status-pending">Pending verification</span> — Your account will be activated after admin verification. We'll notify you as soon as it's done.</p>
      <div class="divider"></div>
      <p class="body-text">Thank you for choosing MEDEASE.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendPaymentApproved(email, name, subscriptionId, options = {}) {
  const safeName = escapeHtml(name);
  const safeSub = escapeHtml(subscriptionId);
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Payment approved, access activated',
    text: `Hi ${name}, your payment (Subscription ID: ${subscriptionId}) has been approved. You now have access to your purchased package.`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text"><span class="status-badge status-success">Payment approved</span></p>
      ${safeSub ? `<p class="body-text">Subscription ID: <span class="highlight">${safeSub}</span></p>` : ''}
      <p class="body-text">Your payment has been approved. You now have full access to your purchased package. Log in to your account to start learning.</p>
      <div class="divider"></div>
      <p class="body-text">Happy studying!</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendPaymentRejected(email, name, reason, options = {}) {
  const safeName = escapeHtml(name);
  const safeReason = reason ? escapeHtml(reason) : '';
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Payment not approved',
    text: `Hi ${name}, your payment could not be approved. ${reason ? `Reason: ${reason}` : ''}`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text"><span class="status-badge status-rejected">Payment not approved</span></p>
      <p class="body-text">Your payment could not be approved at this time.</p>
      ${safeReason ? `<div class="reason-box"><strong>Reason:</strong> ${safeReason}</div>` : ''}
      <p class="body-text">If you have questions or would like to try again, please contact us or make a new payment.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendOtpVerification(email, otp, name, options = {}) {
  const safeName = escapeHtml(name);
  const safeOtp = escapeHtml(otp);
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Verify your email',
    text: `Hi ${name}, your verification code is ${otp}. It expires in 10 minutes.`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text">Use the code below to verify your email:</p>
      <p style="text-align: center; margin: 20px 0;"><span class="otp-box">${safeOtp}</span></p>
      <p class="body-text">This code expires in <strong>10 minutes</strong>. If you did not request this, please ignore this email.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendAccountVerified(email, name, options = {}) {
  const safeName = escapeHtml(name);
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Account verified',
    text: `Hi ${name}, your account has been verified by admin.`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName},</p>
      <p class="body-text"><span class="status-badge status-success">Account verified</span></p>
      <p class="body-text">Your account has been verified by our team. You now have full access to MEDEASE. Log in and start learning.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}

export async function sendPasswordResetEmail(email, token, name, options = {}) {
  const safeName = escapeHtml(name || '');
  const resetUrl = `${process.env.CLIENT_URL || 'http://localhost:5173'}/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
  return sendEmail({
    to: email,
    subject: 'MEDEASE – Reset your password',
    text: `Hi ${name || ''}, reset your password using this link: ${resetUrl}`,
    html: wrapEmailHtml(`
      <p class="greeting">Hi ${safeName || 'there'},</p>
      <p class="body-text">We received a request to reset your password. Click the button below to reset it. This link is valid for ${process.env.PASSWORD_RESET_EXPIRES_MINUTES || 60} minutes.</p>
      <div style="text-align:center; margin: 24px 0;">
        <a href="${resetUrl}" style="display:inline-block; padding:12px 20px; border-radius:8px; background:linear-gradient(135deg,#0d9488,#0f766e); color:white; text-decoration:none; font-weight:600;">Reset password</a>
      </div>
      <p class="body-text">If you didn't request a password reset, you can safely ignore this email.</p>
    `),
    idempotencyKey: options?.idempotencyKey,
  });
}
