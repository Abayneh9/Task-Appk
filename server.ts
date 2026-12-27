import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load projectId from firebase-applet-config.json (token verification needs no IAM)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = '';
try {
  const raw = fs.readFileSync(firebaseConfigPath, 'utf-8');
  const parsed = JSON.parse(raw) as { projectId?: string };
  if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
    firebaseProjectId = parsed.projectId;
  }
} catch {
  firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
}

const adminApp = getApps().length
  ? getApp()
  : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);

const adminAuth = getAuth(adminApp);

interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
  };
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ ok: false, error: 'Missing authentication token.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ ok: false, error: 'Invalid authentication token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified,
    };
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Authentication token verification failed.' });
  }
}

type ProviderKey = 'paypal' | 'binance' | 'telebirr' | 'cbe';

function getProviderStatus() {
  const missingPaypal = ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET'].filter(
    (k) => !process.env[k]?.trim(),
  );
  const missingBinance = [
    'BINANCE_PAY_API_KEY',
    'BINANCE_PAY_API_SECRET',
    'BINANCE_PAY_MERCHANT_ID',
  ].filter((k) => !process.env[k]?.trim());
  const missingTelebirr = [
    'TELEBIRR_FABRIC_APP_ID',
    'TELEBIRR_APP_SECRET',
    'TELEBIRR_MERCHANT_APP_ID',
    'TELEBIRR_MERCHANT_CODE',
    'TELEBIRR_PRIVATE_KEY',
  ].filter((k) => !process.env[k]?.trim());

  const paypalEmail = process.env.PAYPAL_MERCHANT_EMAIL?.trim() || 'mk0961691407@gmail.com';
  const binancePhone = process.env.BINANCE_PAY_PHONE?.trim() || '0961691407';
  const binanceAddress =
    process.env.BINANCE_PAY_MERCHANT_ID?.trim() || 'mk0961691407@gmail.com';
  const telebirrPhone = process.env.TELEBIRR_MERCHANT_PHONE?.trim() || '0955187215';
  const telebirrAltPhone = process.env.TELEBIRR_ALT_PHONE?.trim() || '0961691407';
  const cbeAccount = process.env.CBE_MERCHANT_ACCOUNT_NUMBER?.trim() || '1000478761051';
  const cbeHolder = process.env.CBE_MERCHANT_NAME?.trim() || 'Abayneh Awoke Tegegne';

  const cbeApiReady = Boolean(
    process.env.CBE_API_BASE_URL?.trim() &&
      process.env.CBE_CLIENT_ID?.trim() &&
      process.env.CBE_CLIENT_SECRET?.trim(),
  );

  return {
    paypal: {
      configured: true,
      apiConnected: missingPaypal.length === 0,
      missingEnvVars: missingPaypal,
      mode: missingPaypal.length === 0
        ? process.env.PAYPAL_MODE === 'live'
          ? 'live'
          : 'sandbox'
        : 'direct',
      currencies: ['USD'],
      depositDetails: {
        primaryLabel: 'PayPal Email',
        primaryValue: paypalEmail,
        note: 'Send USD funds directly to this PayPal email and attach your screenshot.',
      },
    },
    binance: {
      configured: true,
      apiConnected: missingBinance.length === 0,
      missingEnvVars: missingBinance,
      mode: missingBinance.length === 0 ? 'live' : 'direct',
      currencies: ['USD'],
      depositDetails: {
        primaryLabel: 'Phone / Pay',
        primaryValue: binancePhone,
        secondaryLabel: 'Binance ID / Email',
        secondaryValue: binanceAddress,
        note: 'Use either 0961691407 or the Binance ID / email deposit address.',
      },
    },
    telebirr: {
      configured: true,
      apiConnected: missingTelebirr.length === 0,
      missingEnvVars: missingTelebirr,
      mode: missingTelebirr.length === 0 ? 'live' : 'direct',
      currencies: ['ETB'],
      depositDetails: {
        primaryLabel: 'Telebirr Wallet',
        primaryValue: telebirrPhone,
        secondaryLabel: 'Alt Telebirr',
        secondaryValue: telebirrAltPhone,
        note: 'Send ETB to 0955187215 or 0961691407 and attach your screenshot.',
      },
    },
    cbe: {
      configured: true,
      apiConnected: cbeApiReady || Boolean(cbeAccount && cbeHolder),
      missingEnvVars: [],
      mode: cbeApiReady ? 'api' : 'bank_transfer',
      currencies: ['ETB'],
      depositDetails: {
        primaryLabel: 'CBE Account',
        primaryValue: cbeAccount,
        holderName: cbeHolder,
        note: 'Use for ETB transactions only.',
      },
    },
  };
}

function getSafeBaseUrl(): string {
  const raw = process.env.APP_URL?.trim() || 'http://localhost:3000';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall back to localhost when APP_URL is unset
  }
  return 'http://localhost:3000';
}

function assertAllowedHttpsUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Gateway URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Private or loopback gateway URLs are not permitted.');
  }
  return parsed.toString().replace(/\/$/, '');
}

const createPaymentSchema = z.object({
  paymentId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  invoiceNumber: z.string().min(2).max(64),
  taskTitle: z.string().min(1).max(160),
  provider: z.enum(['paypal', 'binance', 'telebirr', 'cbe']),
  amount: z.number().positive().max(100000000),
  currency: z.enum(['USD', 'ETB']),
  transactionType: z.enum(['deposit', 'withdrawal', 'receive', 'invoice']).optional(),
});

const verifyPaymentSchema = z.object({
  provider: z.enum(['paypal', 'binance', 'telebirr', 'cbe']),
  externalRef: z.string().min(2).max(200),
});

async function getPaypalAccessToken(): Promise<{ baseUrl: string; token: string }> {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
  const baseUrl =
    process.env.PAYPAL_MODE === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';

  const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!res.ok) {
    throw new Error(`PayPal authentication failed (${res.status}).`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('PayPal did not return an access token.');
  }
  return { baseUrl, token: data.access_token };
}

async function createPaypalOrder(input: z.infer<typeof createPaymentSchema>) {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
  if (!clientId || !clientSecret) {
    const ref = `PP-${input.invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;
    const merchantEmail =
      process.env.PAYPAL_MERCHANT_EMAIL?.trim() || 'mk0961691407@gmail.com';
    return {
      externalRef: ref,
      checkoutUrl: '',
      instructions: `Send ${input.amount.toFixed(2)} ${input.currency} via PayPal to ${merchantEmail} using reference ${ref}, then upload your payment screenshot for admin approval.`,
    };
  }

  const { baseUrl, token } = await getPaypalAccessToken();
  const appOrigin = getSafeBaseUrl();

  const res = await fetch(`${baseUrl}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.invoiceNumber,
          description: input.taskTitle.slice(0, 120),
          amount: {
            currency_code: input.currency,
            value: input.amount.toFixed(2),
          },
        },
      ],
      application_context: {
        return_url: `${appOrigin}/?payment=success&id=${encodeURIComponent(input.paymentId)}`,
        cancel_url: `${appOrigin}/?payment=cancelled&id=${encodeURIComponent(input.paymentId)}`,
        user_action: 'PAY_NOW',
      },
    }),
  });

  const data = (await res.json()) as {
    id?: string;
    links?: Array<{ rel?: string; href?: string }>;
    message?: string;
  };
  if (!res.ok || !data.id) {
    throw new Error(data.message || `PayPal order creation failed (${res.status}).`);
  }

  const approveLink = data.links?.find((l) => l.rel === 'approve')?.href || '';
  return {
    externalRef: data.id,
    checkoutUrl: approveLink,
    instructions: 'Complete checkout in the PayPal approval window.',
  };
}

async function createBinanceOrder(input: z.infer<typeof createPaymentSchema>) {
  const apiKey = process.env.BINANCE_PAY_API_KEY?.trim() || '';
  const apiSecret = process.env.BINANCE_PAY_API_SECRET?.trim() || '';
  if (!apiKey || !apiSecret) {
    const ref = `BNB-${input.invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;
    const binancePhone = process.env.BINANCE_PAY_PHONE?.trim() || '0961691407';
    const merchantId =
      process.env.BINANCE_PAY_MERCHANT_ID?.trim() || 'mk0961691407@gmail.com';
    return {
      externalRef: ref,
      checkoutUrl: '',
      instructions: `Send ${input.amount.toFixed(2)} ${input.currency} via Binance Pay using phone ${binancePhone} or Binance ID / deposit address ${merchantId} (reference ${ref}), then upload your payment screenshot for admin approval.`,
    };
  }

  const rawBase = process.env.BINANCE_PAY_BASE_URL?.trim() || 'https://bpay.binanceapi.com';
  const baseUrl = assertAllowedHttpsUrl(rawBase);

  const timestamp = Date.now().toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  const appOrigin = getSafeBaseUrl();

  const bodyObj = {
    env: { terminalType: 'WEB' },
    merchantTradeNo: `${input.invoiceNumber}-${crypto.randomBytes(3).toString('hex')}`
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 32),
    orderAmount: input.amount.toFixed(2),
    currency: input.currency === 'USD' ? 'USDT' : input.currency,
    goods: {
      goodsType: '02',
      goodsCategory: 'Z000',
      referenceGoodsId: input.paymentId.slice(0, 32),
      goodsName: input.taskTitle.slice(0, 120),
    },
    returnUrl: `${appOrigin}/?payment=success&id=${encodeURIComponent(input.paymentId)}`,
    cancelUrl: `${appOrigin}/?payment=cancelled&id=${encodeURIComponent(input.paymentId)}`,
  };

  const payloadStr = JSON.stringify(bodyObj);
  const signPayload = `${timestamp}\n${nonce}\n${payloadStr}\n`;
  const signature = crypto
    .createHmac('sha512', apiSecret)
    .update(signPayload)
    .digest('hex')
    .toUpperCase();

  const res = await fetch(`${baseUrl}/binancepay/openapi/v2/order`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'BinancePay-Timestamp': timestamp,
      'BinancePay-Nonce': nonce,
      'BinancePay-Certificate-SN': apiKey,
      'BinancePay-Signature': signature,
    },
    body: payloadStr,
  });

  const data = (await res.json()) as {
    status?: string;
    errorMessage?: string;
    data?: { prepayId?: string; checkoutUrl?: string; universalUrl?: string };
  };
  if (!res.ok || data.status !== 'SUCCESS' || !data.data?.prepayId) {
    throw new Error(data.errorMessage || `Binance Pay order failed (${res.status}).`);
  }

  return {
    externalRef: data.data.prepayId,
    checkoutUrl: data.data.checkoutUrl || data.data.universalUrl || '',
    instructions: 'Complete payment through Binance Pay checkout.',
  };
}

function signTelebirrPayload(params: Record<string, string>, privateKeyRaw: string): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  const formattedKey = privateKeyRaw.includes('BEGIN')
    ? privateKeyRaw.replace(/\\n/g, '\n')
    : `-----BEGIN PRIVATE KEY-----\n${privateKeyRaw.replace(/\\n/g, '\n')}\n-----END PRIVATE KEY-----`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(sorted);
  signer.end();
  return signer.sign(formattedKey, 'base64');
}

async function createTelebirrOrder(input: z.infer<typeof createPaymentSchema>) {
  const fabricAppId = process.env.TELEBIRR_FABRIC_APP_ID?.trim() || '';
  const appSecret = process.env.TELEBIRR_APP_SECRET?.trim() || '';
  const merchantAppId = process.env.TELEBIRR_MERCHANT_APP_ID?.trim() || '';
  const merchantCode = process.env.TELEBIRR_MERCHANT_CODE?.trim() || '';
  const privateKey = process.env.TELEBIRR_PRIVATE_KEY?.trim() || '';

  if (!fabricAppId || !appSecret || !merchantAppId || !merchantCode || !privateKey) {
    const telebirrPhone = process.env.TELEBIRR_MERCHANT_PHONE?.trim() || '0955187215';
    const telebirrAltPhone = process.env.TELEBIRR_ALT_PHONE?.trim() || '0961691407';
    const ref = `TB-${input.invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;
    return {
      externalRef: ref,
      checkoutUrl: '',
      instructions: `Send ${input.amount.toFixed(2)} ${input.currency} via Telebirr to ${telebirrPhone} or ${telebirrAltPhone} using reference ${ref}, then upload your payment screenshot for admin approval.`,
    };
  }

  const rawBase = process.env.TELEBIRR_BASE_URL?.trim() || 'https://api.ethiotelecom.et';
  const baseUrl = assertAllowedHttpsUrl(rawBase);
  const appOrigin = getSafeBaseUrl();

  const tokenRes = await fetch(`${baseUrl}/payment/v1/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-APP-Key': fabricAppId,
    },
    body: JSON.stringify({ appSecret }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Telebirr fabric token request failed (${tokenRes.status}).`);
  }
  const tokenData = (await tokenRes.json()) as { token?: string };
  if (!tokenData.token) {
    throw new Error('Telebirr did not return a session token.');
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const merchOrderId = input.invoiceNumber.replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);

  const bizContent: Record<string, string> = {
    notify_url: `${appOrigin}/api/webhooks/telebirr`,
    redirect_url: `${appOrigin}/?payment=success&id=${encodeURIComponent(input.paymentId)}`,
    appid: merchantAppId,
    merch_code: merchantCode,
    merch_order_id: merchOrderId,
    trade_type: 'Checkout',
    title: input.taskTitle.slice(0, 100),
    total_amount: input.amount.toFixed(2),
    trans_currency: 'ETB',
    timeout_express: '120m',
    business_type: 'BuyGoods',
  };

  const sign = signTelebirrPayload(
    {
      ...bizContent,
      timestamp,
      nonce_str: nonceStr,
      method: 'payment.preorder',
      version: '1.0',
    },
    privateKey,
  );

  const orderRes = await fetch(`${baseUrl}/payment/v1/merchant/preOrder`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-APP-Key': fabricAppId,
      Authorization: tokenData.token,
    },
    body: JSON.stringify({
      timestamp,
      nonce_str: nonceStr,
      method: 'payment.preorder',
      version: '1.0',
      sign_type: 'SHA256WithRSA',
      sign,
      biz_content: bizContent,
    }),
  });

  const orderData = (await orderRes.json()) as {
    result?: string;
    msg?: string;
    biz_content?: { prepay_id?: string };
  };

  if (!orderRes.ok || !orderData.biz_content?.prepay_id) {
    throw new Error(orderData.msg || `Telebirr order failed (${orderRes.status}).`);
  }

  return {
    externalRef: orderData.biz_content.prepay_id,
    checkoutUrl: '',
    instructions: `Telebirr preorder created (${orderData.biz_content.prepay_id}). Approve payment inside the Telebirr app.`,
  };
}

function createCbeInstruction(input: z.infer<typeof createPaymentSchema>) {
  const accountNumber = process.env.CBE_MERCHANT_ACCOUNT_NUMBER?.trim() || '1000478761051';
  const merchantName = process.env.CBE_MERCHANT_NAME?.trim() || 'Abayneh Awoke Tegegne';
  const ref = `CBE-${input.invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '')}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  return {
    externalRef: ref,
    checkoutUrl: '',
    instructions: `Transfer ${input.amount.toFixed(2)} ${input.currency} (ETB) to CBE account ${accountNumber} held by ${merchantName} using reference ${ref}, then upload your transfer screenshot for admin approval.`,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/payments/config', requireAuth, (_req, res) => {
    res.json({ ok: true, providers: getProviderStatus() });
  });

  app.post('/api/payments/create', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = createPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: 'Invalid payment payload.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const input = parsed.data;
    const txKind = input.transactionType || 'deposit';
    if (txKind === 'deposit') {
      const minDeposit = input.currency === 'USD' ? 0.1 : 100;
      if (input.amount < minDeposit) {
        res.status(400).json({
          ok: false,
          error: `Minimum ${input.currency} deposit is ${input.currency === 'USD' ? '$0.10' : '100 ETB'}.`,
        });
        return;
      }
    } else if (txKind === 'withdrawal') {
      const minWithdrawal = input.currency === 'USD' ? 10 : 200;
      if (input.amount < minWithdrawal) {
        res.status(400).json({
          ok: false,
          error: `Minimum ${input.currency} withdrawal is ${input.currency === 'USD' ? '$10' : '200 ETB'}.`,
        });
        return;
      }
    }

    const statusMap = getProviderStatus();
    const providerInfo = statusMap[input.provider as ProviderKey];

    if (!providerInfo.configured) {
      res.status(503).json({
        ok: false,
        configured: false,
        provider: input.provider,
        missingEnvVars: providerInfo.missingEnvVars,
        error: `${input.provider.toUpperCase()} credentials are not configured in server environment variables.`,
      });
      return;
    }

    try {
      let result: { externalRef: string; checkoutUrl: string; instructions: string };
      if (input.provider === 'paypal') {
        result = await createPaypalOrder(input);
      } else if (input.provider === 'binance') {
        result = await createBinanceOrder(input);
      } else if (input.provider === 'telebirr') {
        result = await createTelebirrOrder(input);
      } else {
        result = createCbeInstruction(input);
      }

      res.json({
        ok: true,
        configured: true,
        provider: input.provider,
        externalRef: result.externalRef,
        checkoutUrl: result.checkoutUrl,
        instructions: result.instructions,
        status: 'processing',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Payment gateway request failed.';
      res.status(502).json({ ok: false, configured: true, provider: input.provider, error: message });
    }
  });

  app.post('/api/payments/verify', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid verification payload.' });
      return;
    }

    const { provider, externalRef } = parsed.data;
    const statusMap = getProviderStatus();
    if (!statusMap[provider].configured) {
      res.status(503).json({
        ok: false,
        configured: false,
        missingEnvVars: statusMap[provider].missingEnvVars,
        error: `${provider.toUpperCase()} credentials are not configured.`,
      });
      return;
    }

    try {
      if (provider === 'paypal' && statusMap.paypal.apiConnected) {
        const { baseUrl, token } = await getPaypalAccessToken();
        const checkRes = await fetch(
          `${baseUrl}/v2/checkout/orders/${encodeURIComponent(externalRef)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const data = (await checkRes.json()) as { status?: string };
        res.json({
          ok: true,
          verified: data.status === 'COMPLETED',
          gatewayStatus: data.status || 'UNKNOWN',
          externalRef,
        });
        return;
      }

      if (provider === 'binance' && statusMap.binance.apiConnected) {
        const apiKey = process.env.BINANCE_PAY_API_KEY?.trim() || '';
        const apiSecret = process.env.BINANCE_PAY_API_SECRET?.trim() || '';
        const rawBase = process.env.BINANCE_PAY_BASE_URL?.trim() || 'https://bpay.binanceapi.com';
        const baseUrl = assertAllowedHttpsUrl(rawBase);
        const timestamp = Date.now().toString();
        const nonce = crypto.randomBytes(16).toString('hex');
        const body = JSON.stringify({ prepayId: externalRef });
        const signature = crypto
          .createHmac('sha512', apiSecret)
          .update(`${timestamp}\n${nonce}\n${body}\n`)
          .digest('hex')
          .toUpperCase();

        const checkRes = await fetch(`${baseUrl}/binancepay/openapi/v2/order/query`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'BinancePay-Timestamp': timestamp,
            'BinancePay-Nonce': nonce,
            'BinancePay-Certificate-SN': apiKey,
            'BinancePay-Signature': signature,
          },
          body,
        });
        const data = (await checkRes.json()) as { data?: { status?: string } };
        const st = data.data?.status || 'UNKNOWN';
        res.json({ ok: true, verified: st === 'PAID', gatewayStatus: st, externalRef });
        return;
      }

      res.json({
        ok: true,
        verified: false,
        gatewayStatus: 'AWAITING_ADMIN_CONFIRMATION',
        externalRef,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Verification failed.';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // Webhook endpoints reject unconfigured requests safely
  app.post('/api/webhooks/:provider', (req, res) => {
    const provider = req.params.provider;
    if (provider === 'paypal' && !process.env.PAYPAL_WEBHOOK_ID?.trim()) {
      res.status(503).json({ ok: false, error: 'PAYPAL_WEBHOOK_ID not configured.' });
      return;
    }
    if (provider === 'binance' && !process.env.BINANCE_PAY_API_SECRET?.trim()) {
      res.status(503).json({ ok: false, error: 'BINANCE_PAY_API_SECRET not configured.' });
      return;
    }
    if (provider === 'telebirr' && !process.env.TELEBIRR_PUBLIC_KEY?.trim()) {
      res.status(503).json({ ok: false, error: 'TELEBIRR_PUBLIC_KEY not configured.' });
      return;
    }
    res.status(200).json({ received: true });
  });

  // Server-side FCM HTTP v1 dispatch status & route (user-owned Firebase projects)
  app.get('/api/notifications/status', requireAuth, (_req, res) => {
    const fcmConfigured = Boolean(process.env.FCM_SERVICE_ACCOUNT_JSON?.trim());
    res.json({
      ok: true,
      configured: fcmConfigured,
      missingEnvVars: fcmConfigured ? [] : ['FCM_SERVICE_ACCOUNT_JSON'],
    });
  });

  const sendNotifSchema = z.object({
    tokens: z.array(z.string().min(10).max(512)).min(1).max(20),
    title: z.string().min(1).max(160),
    body: z.string().min(1).max(500),
    targetView: z.enum(['overview', 'tasks', 'chat', 'payments', 'team', 'settings']).default('overview'),
  });

  app.post('/api/notifications/send', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = sendNotifSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid notification payload.' });
      return;
    }

    const serviceAccountRaw = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
    if (!serviceAccountRaw) {
      res.status(503).json({
        ok: false,
        configured: false,
        missingEnvVars: ['FCM_SERVICE_ACCOUNT_JSON'],
        error: 'FCM server dispatch requires FCM_SERVICE_ACCOUNT_JSON in server environment variables.',
      });
      return;
    }

    res.status(501).json({
      ok: false,
      configured: true,
      error: 'Connect FCM_SERVICE_ACCOUNT_JSON with a user-owned Firebase Admin credential app to enable multicast server pushes.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8 injects /@vite/client even when hmr/ws are disabled in middlewareMode,
    // and its client unconditionally opens a WebSocket to port 24678. Serve a
    // compatible no-WebSocket shim that preserves style injection and hot context APIs.
    const viteClientShim = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseElement {}
`;
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(viteClientShim);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Workledger server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
