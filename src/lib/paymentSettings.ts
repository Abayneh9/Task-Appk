import type {
  Currency,
  GatewayConfigStatus,
  GatewayDepositDetails,
  PaymentGatewaySettings,
  PaymentProvider,
  PaymentProvidersConfig,
  UserProfile,
  WalletTransactionType,
} from '../types';

export const PAYMENT_PROVIDERS: PaymentProvider[] = ['paypal', 'binance', 'telebirr', 'cbe'];

export const WALLET_LIMITS: Record<'deposit' | 'withdrawal', Record<Currency, number>> = {
  deposit: {
    USD: 0.1,
    ETB: 100,
  },
  withdrawal: {
    USD: 10,
    ETB: 200,
  },
};

export function getMinimumWalletAmount(
  type: WalletTransactionType,
  currency: Currency,
): number | null {
  if (type === 'deposit' || type === 'withdrawal') {
    return WALLET_LIMITS[type][currency];
  }
  return null;
}

export function validateWalletAmountLimit(
  type: WalletTransactionType,
  currency: Currency,
  amount: number,
): string | null {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 'Please enter an amount greater than zero.';
  }
  const min = getMinimumWalletAmount(type, currency);
  if (min !== null && amount < min) {
    const actionLabel = type === 'deposit' ? 'deposit' : 'withdrawal';
    const formattedMin = currency === 'USD' ? `$${min.toFixed(min < 1 ? 2 : 0)}` : `${min} ETB`;
    return `Minimum ${currency} ${actionLabel} is ${formattedMin}.`;
  }
  return null;
}

export const DEFAULT_PAYMENT_GATEWAY_SETTINGS: Omit<
  PaymentGatewaySettings,
  'updatedBy' | 'updatedAt'
> = {
  paypalEnabled: true,
  paypalEmail: 'mk0961691407@gmail.com',
  binanceEnabled: true,
  binancePhone: '0961691407',
  binanceAddress: 'mk0961691407@gmail.com',
  telebirrEnabled: true,
  telebirrPhone: '0955187215',
  telebirrAltPhone: '0961691407',
  cbeEnabled: true,
  cbeAccountNumber: '1000478761051',
  cbeAccountName: 'Abayneh Awoke Tegegne',
};

export const DEFAULT_GATEWAY_DEPOSIT_DETAILS: Record<PaymentProvider, GatewayDepositDetails> = {
  paypal: {
    primaryLabel: 'PayPal Email',
    primaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.paypalEmail,
    note: 'Send USD funds directly to this PayPal email and attach your screenshot.',
  },
  binance: {
    primaryLabel: 'Phone / Pay',
    primaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.binancePhone,
    secondaryLabel: 'Binance ID / Email',
    secondaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.binanceAddress,
    note: 'Use either 0961691407 or the Binance ID / email deposit address.',
  },
  telebirr: {
    primaryLabel: 'Telebirr Wallet',
    primaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.telebirrPhone,
    secondaryLabel: 'Alt Telebirr',
    secondaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.telebirrAltPhone,
    note: 'Send ETB to 0955187215 or 0961691407 and attach your screenshot.',
  },
  cbe: {
    primaryLabel: 'CBE Account',
    primaryValue: DEFAULT_PAYMENT_GATEWAY_SETTINGS.cbeAccountNumber,
    holderName: DEFAULT_PAYMENT_GATEWAY_SETTINGS.cbeAccountName,
    note: 'Use for ETB transactions only.',
  },
};

export function mergePaymentSettings(
  settings?: PaymentGatewaySettings | null,
): Omit<PaymentGatewaySettings, 'updatedBy' | 'updatedAt'> {
  if (!settings) return { ...DEFAULT_PAYMENT_GATEWAY_SETTINGS };
  return {
    paypalEnabled: settings.paypalEnabled,
    paypalEmail: settings.paypalEmail || DEFAULT_PAYMENT_GATEWAY_SETTINGS.paypalEmail,
    binanceEnabled: settings.binanceEnabled,
    binancePhone: settings.binancePhone || DEFAULT_PAYMENT_GATEWAY_SETTINGS.binancePhone,
    binanceAddress: settings.binanceAddress || DEFAULT_PAYMENT_GATEWAY_SETTINGS.binanceAddress,
    telebirrEnabled: settings.telebirrEnabled,
    telebirrPhone: settings.telebirrPhone || DEFAULT_PAYMENT_GATEWAY_SETTINGS.telebirrPhone,
    telebirrAltPhone: settings.telebirrAltPhone || DEFAULT_PAYMENT_GATEWAY_SETTINGS.telebirrAltPhone,
    cbeEnabled: settings.cbeEnabled,
    cbeAccountNumber: settings.cbeAccountNumber || DEFAULT_PAYMENT_GATEWAY_SETTINGS.cbeAccountNumber,
    cbeAccountName: settings.cbeAccountName || DEFAULT_PAYMENT_GATEWAY_SETTINGS.cbeAccountName,
  };
}

export function resolveEffectiveGateway(
  provider: PaymentProvider,
  paymentSettings?: PaymentGatewaySettings | null,
  serverConfig?: PaymentProvidersConfig | null,
): {
  enabled: boolean;
  configured: boolean;
  currencies: string[];
  depositDetails: GatewayDepositDetails;
  serverInfo?: GatewayConfigStatus;
} {
  const merged = mergePaymentSettings(paymentSettings);
  const serverInfo = serverConfig?.[provider];
  const fallbackCurrencies = provider === 'cbe' || provider === 'telebirr' ? ['ETB'] : ['USD'];
  const currencies = serverInfo?.currencies?.length ? serverInfo.currencies : fallbackCurrencies;

  if (provider === 'paypal') {
    const enabled = paymentSettings ? merged.paypalEnabled : (serverInfo?.configured ?? true);
    return {
      enabled,
      configured: enabled,
      currencies,
      serverInfo,
      depositDetails: {
        primaryLabel: 'PayPal Email',
        primaryValue: merged.paypalEmail,
        note:
          serverInfo?.depositDetails?.note ||
          DEFAULT_GATEWAY_DEPOSIT_DETAILS.paypal.note,
      },
    };
  }

  if (provider === 'binance') {
    const enabled = paymentSettings ? merged.binanceEnabled : (serverInfo?.configured ?? true);
    return {
      enabled,
      configured: enabled,
      currencies,
      serverInfo,
      depositDetails: {
        primaryLabel: 'Phone / Pay',
        primaryValue: merged.binancePhone,
        secondaryLabel: 'Binance ID / Email',
        secondaryValue: merged.binanceAddress,
        note: `Use either ${merged.binancePhone} or ${merged.binanceAddress} for Binance Pay deposits.`,
      },
    };
  }

  if (provider === 'telebirr') {
    const enabled = paymentSettings ? merged.telebirrEnabled : (serverInfo?.configured ?? true);
    return {
      enabled,
      configured: enabled,
      currencies,
      serverInfo,
      depositDetails: {
        primaryLabel: 'Telebirr Wallet',
        primaryValue: merged.telebirrPhone,
        secondaryLabel: merged.telebirrAltPhone ? 'Alt Telebirr' : undefined,
        secondaryValue: merged.telebirrAltPhone || undefined,
        note: merged.telebirrAltPhone
          ? `Send ETB to ${merged.telebirrPhone} or ${merged.telebirrAltPhone} and attach your screenshot.`
          : `Send ETB to ${merged.telebirrPhone} and attach your screenshot.`,
      },
    };
  }

  const enabled = paymentSettings ? merged.cbeEnabled : (serverInfo?.configured ?? true);
  return {
    enabled,
    configured: enabled,
    currencies,
    serverInfo,
    depositDetails: {
      primaryLabel: 'CBE Account',
      primaryValue: merged.cbeAccountNumber,
      holderName: merged.cbeAccountName,
      note:
        serverInfo?.depositDetails?.note ||
        DEFAULT_GATEWAY_DEPOSIT_DETAILS.cbe.note,
    },
  };
}

export function getWorkerPayoutDestination(
  provider: PaymentProvider,
  profile?: UserProfile | null,
): { destination: string; hasSaved: boolean } {
  if (!profile) return { destination: '', hasSaved: false };

  if (provider === 'cbe') {
    const acct = profile.payoutCbeAccount?.trim() || '';
    const holder = profile.payoutCbeHolderName?.trim() || '';
    if (acct) {
      return {
        destination: holder ? `${acct} — ${holder}` : acct,
        hasSaved: true,
      };
    }
    return { destination: '', hasSaved: false };
  }

  if (provider === 'telebirr') {
    const phone = profile.payoutTelebirrPhone?.trim() || '';
    return { destination: phone, hasSaved: Boolean(phone) };
  }

  if (provider === 'paypal') {
    const email = profile.payoutPaypalEmail?.trim() || '';
    return { destination: email, hasSaved: Boolean(email) };
  }

  const binance = profile.payoutBinanceId?.trim() || '';
  return { destination: binance, hasSaved: Boolean(binance) };
}
