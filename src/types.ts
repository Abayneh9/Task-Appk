export type UserRole = 'admin' | 'user';
export type Currency = 'USD' | 'ETB';
export type TaskStatus = 'open' | 'in_progress' | 'in_review' | 'completed' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type MediaKind = 'image' | 'video' | 'audio' | 'zip' | 'file';
export type PaymentProvider = 'paypal' | 'binance' | 'telebirr' | 'cbe';
export type PaymentStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type AppView = 'overview' | 'tasks' | 'chat' | 'payments' | 'team' | 'settings';

export interface FirestoreTimestampLike {
  toDate?: () => Date;
  seconds?: number;
  nanoseconds?: number;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  bio?: string;
  specialty?: string;
  hourlyRate?: number;
  currency?: Currency;
  payoutCbeAccount?: string;
  payoutCbeHolderName?: string;
  payoutTelebirrPhone?: string;
  payoutPaypalEmail?: string;
  payoutBinanceId?: string;
  createdAt?: FirestoreTimestampLike | null;
  updatedAt?: FirestoreTimestampLike | null;
}

export interface DirectoryEntry {
  uid: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  specialty?: string;
  updatedAt?: FirestoreTimestampLike | null;
}

export interface PresenceRecord {
  uid: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  status: 'online' | 'offline';
  activeView?: string;
  lastSeen?: FirestoreTimestampLike | null;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  category: string;
  status: TaskStatus;
  priority: TaskPriority;
  budget: number;
  currency: Currency;
  dueDate?: string;
  createdBy: string;
  createdByName: string;
  assigneeId: string;
  assigneeName: string;
  createdAt?: FirestoreTimestampLike | null;
  updatedAt?: FirestoreTimestampLike | null;
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  uploaderId: string;
  uploaderName: string;
  fileName: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  kind: MediaKind;
  createdAt?: FirestoreTimestampLike | null;
}

export interface Conversation {
  id: string;
  userId: string;
  userName: string;
  userPhotoURL?: string;
  lastMessage: string;
  lastMessageType: 'text' | MediaKind;
  lastSenderId: string;
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessageAt?: FirestoreTimestampLike | null;
  createdAt?: FirestoreTimestampLike | null;
  updatedAt?: FirestoreTimestampLike | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  type: 'text' | MediaKind;
  text: string;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  createdAt?: FirestoreTimestampLike | null;
}

export interface PaymentRecord {
  id: string;
  invoiceNumber: string;
  taskId: string;
  taskTitle: string;
  payerId: string;
  payerName: string;
  amount: number;
  currency: Currency;
  provider: PaymentProvider;
  status: PaymentStatus;
  externalRef?: string;
  checkoutUrl?: string;
  notes?: string;
  createdBy: string;
  createdAt?: FirestoreTimestampLike | null;
  updatedAt?: FirestoreTimestampLike | null;
}

export interface GatewayDepositDetails {
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel?: string;
  secondaryValue?: string;
  holderName?: string;
  note?: string;
}

export interface GatewayConfigStatus {
  configured: boolean;
  missingEnvVars: string[];
  mode: string;
  currencies: string[];
  apiConnected?: boolean;
  depositDetails?: GatewayDepositDetails;
}

export type PaymentProvidersConfig = Record<PaymentProvider, GatewayConfigStatus>;

export interface PaymentGatewaySettings {
  paypalEnabled: boolean;
  paypalEmail: string;
  binanceEnabled: boolean;
  binancePhone: string;
  binanceAddress: string;
  telebirrEnabled: boolean;
  telebirrPhone: string;
  telebirrAltPhone: string;
  cbeEnabled: boolean;
  cbeAccountNumber: string;
  cbeAccountName: string;
  updatedBy?: string;
  updatedAt?: FirestoreTimestampLike | null;
}

export type EntryPortal = 'worker' | 'admin';

export type NotificationType =
  | 'task_assigned'
  | 'task_updated'
  | 'chat_message'
  | 'file_uploaded'
  | 'payment_update';

export interface AppNotification {
  id: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  type: NotificationType;
  title: string;
  body: string;
  targetView: AppView;
  entityId?: string;
  read: boolean;
  createdAt?: FirestoreTimestampLike | null;
}

export interface FcmTokenRecord {
  uid: string;
  token: string;
  platform: 'web' | 'android' | 'ios';
  deviceLabel?: string;
  updatedAt?: FirestoreTimestampLike | null;
}

export type WalletTransactionType = 'deposit' | 'withdrawal' | 'receive';

export interface WalletTransaction {
  id: string;
  referenceNumber: string;
  uid: string;
  userName: string;
  type: WalletTransactionType;
  amount: number;
  currency: Currency;
  provider: PaymentProvider;
  status: PaymentStatus;
  destination: string;
  externalRef?: string;
  checkoutUrl?: string;
  notes?: string;
  proofImageUrl?: string;
  proofFileName?: string;
  proofUploadedAt?: FirestoreTimestampLike | null;
  adminNote?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: FirestoreTimestampLike | null;
  createdBy: string;
  createdAt?: FirestoreTimestampLike | null;
  updatedAt?: FirestoreTimestampLike | null;
}
