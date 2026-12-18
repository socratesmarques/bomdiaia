import makeWASocket, {
  BufferJSON, DisconnectReason, initAuthCreds, proto, WAMessageStatus,
  type AuthenticationState, type SignalDataTypeMap, type WASocket,
} from 'baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { eventLog, type Receipt, type Store } from './store.js';
import { WhatsAppRecipientError } from './whatsapp-errors.js';
import { resolveWhatsAppRecipient } from './whatsapp-recipient.js';

const silent = pino({ level: 'silent' });
const credentialName = 'wa/credentials';

export function authState(store: Store, isCurrent = () => true): AuthenticationState {
  const saved = store.read(credentialName);
  return {
    creds: saved ? JSON.parse(saved, BufferJSON.reviver) : initAuthCreds(),
    keys: {
      get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
        const found: Record<string, SignalDataTypeMap[T]> = Object.create(null);
        for (const id of ids) {
          const raw = store.read('wa/' + type + '/' + id);
          if (!raw) continue;
          const parsed = JSON.parse(raw, BufferJSON.reviver);
          found[id] = type === 'app-state-sync-key' ? proto.Message.AppStateSyncKeyData.fromObject(parsed) as unknown as SignalDataTypeMap[T] : parsed;
        }
        return found;
      },
      set(data) {
        if (!isCurrent()) return;
        store.writeBatch(Object.entries(data).flatMap(([type, records]) =>
          Object.entries(records).map(([id, value]): [string, string | null] =>
            ['wa/' + type + '/' + id, value == null ? null : JSON.stringify(value, BufferJSON.replacer)])));
      },
    },
  };
}

export function retryDelay(status: number | undefined, attempt: number) {
  if (status !== undefined && [
    DisconnectReason.loggedOut, DisconnectReason.connectionReplaced, DisconnectReason.forbidden,
    DisconnectReason.multideviceMismatch, 405,
  ].includes(status)) return undefined;
  return status === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6));
}

type LinkStatus = 'idle' | 'connecting' | 'qr' | 'online' | 'retrying' | 'disconnecting' | 'blocked' | 'storage_error' | 'simulation';

export interface WhatsApp {
  status: LinkStatus;
  connect(): void;
  reconnect?(): boolean;
  disconnect?(): Promise<boolean>;
  qrImage(): Promise<string | undefined>;
  prepare(phone: string): Promise<(message: string, id: string) => Promise<void>>;
  stop(): void;
}

export class WhatsAppLink implements WhatsApp {
  private socket?: WASocket;
  private timer?: NodeJS.Timeout;
  private qr?: { value: string; expires: number; image?: Promise<string> };
  private attempt = 0;
  private stopped = false;
  status: LinkStatus = 'idle';

  constructor(private store: Store, private simulation: boolean, private createSocket = makeWASocket) {
    if (simulation) this.status = 'simulation';
  }

  restore() {
    if (this.simulation) return;
    if (this.store.read('wa/blocked')) {
      this.status = 'blocked';
    } else if (this.store.read(credentialName)) {
      this.connect();
    }
  }

  connect() {
    if (this.stopped || this.simulation || this.socket || this.timer) return;
    this.status = 'connecting';
    let state: AuthenticationState;
    let current: WASocket | undefined;
    try {
      this.store.write('wa/blocked', null);
      state = authState(this.store, () => current === this.socket && !this.stopped);
    } catch {
      this.storageFailure();
      return;
    }
    const restoring = Boolean(state.creds.me || state.creds.registered);
    let showedQr = false;
    try {
      current = this.createSocket({
        auth: state, logger: silent, markOnlineOnConnect: false, syncFullHistory: false,
        shouldSyncHistoryMessage: () => false, defaultQueryTimeoutMs: 15_000,
        connectTimeoutMs: 15_000, qrTimeout: 25_000, getMessage: async () => undefined,
      });
      this.socket = current;
    } catch {
      eventLog(this.store, 'warn', 'wa_connect_failed');
      this.retry();
      return;
    }
    current.ev.on('creds.update', () => {
      if (this.socket !== current || this.stopped) return;
      try {
        this.store.write(credentialName, JSON.stringify(state.creds, BufferJSON.replacer));
      } catch {
        this.storageFailure();
      }
    });
    current.ev.on('messages.update', updates => {
      if (this.socket !== current || this.stopped) return;
      for (const { key, update } of updates) {
        if (!key.fromMe || !key.id || update.status == null) continue;
        const status: Receipt | undefined = update.status >= WAMessageStatus.READ ? 'read'
          : update.status === WAMessageStatus.DELIVERY_ACK ? 'delivered'
          : update.status === WAMessageStatus.SERVER_ACK ? 'sent'
          : update.status === WAMessageStatus.ERROR ? 'failed' : undefined;
        try {
          if (status && this.store.receipt(key.id, status)) {
            if (this.store.latestWhatsAppTest(key.id))
              eventLog(this.store, status === 'failed' ? 'error' : 'info', 'wa_test_' + status);
            else if (status === 'failed') eventLog(this.store, 'error', 'delivery_failed');
          }
        } catch {
          eventLog(this.store, 'error', 'receipt_storage_failed');
        }
      }
    });
    current.ev.on('connection.update', ({ connection, qr, lastDisconnect }) => {
      if (this.socket !== current || this.stopped) return;
      if (qr) {
        this.qr = { value: qr, expires: Date.now() + 25_000 };
        this.status = 'qr';
        if (!showedQr) eventLog(this.store, 'info', 'wa_qr_ready');
        showedQr = true;
      }
      if (connection === 'open') {
        this.attempt = 0;
        this.qr = undefined;
        this.status = 'online';
        eventLog(this.store, 'info', 'wa_online');
        if (restoring && !showedQr) eventLog(this.store, 'info', 'wa_session_recovered');
      }
      if (connection !== 'close') return;
      this.socket = undefined;
      this.qr = undefined;
      if (this.status === 'disconnecting') return;
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      try {
        if (code === DisconnectReason.loggedOut) {
          this.store.clearWhatsApp();
          this.status = 'idle';
          eventLog(this.store, 'warn', 'wa_logged_out', code);
        } else if (retryDelay(code, this.attempt) === undefined) {
          this.store.write('wa/blocked', String(code));
          this.status = 'blocked';
          eventLog(this.store, 'error', 'wa_blocked', code);
        } else {
          if (code !== DisconnectReason.restartRequired) eventLog(this.store, 'warn', 'wa_reconnecting', code);
          this.retry(code);
        }
      } catch {
        this.storageFailure();
      }
    });
  }

  private retry(code?: number) {
    this.status = 'retrying';
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.connect();
    }, retryDelay(code, this.attempt++) ?? 60_000);
    this.timer.unref();
  }

  private storageFailure() {
    this.status = 'storage_error';
    this.closeSocket();
    eventLog(this.store, 'error', 'wa_storage_failed');
  }

  async qrImage() {
    const qr = this.qr;
    if (!qr || qr.expires <= Date.now()) return;
    qr.image ??= QRCode.toDataURL(qr.value, { width: 272, margin: 3 });
    const image = await qr.image;
    if (this.qr === qr && qr.expires > Date.now()) return image;
  }

  reconnect() {
    if (this.stopped || this.status !== 'online' || !this.store.read(credentialName)) return false;
    this.closeSocket();
    this.retry(DisconnectReason.restartRequired);
    eventLog(this.store, 'info', 'wa_session_recovery_started');
    return true;
  }

  async disconnect() {
    const socket = this.socket;
    if (this.stopped || this.status !== 'online' || !socket) return false;
    this.status = 'disconnecting';
    try {
      await socket.logout();
    } catch {
      this.status = this.socket === socket ? 'online' : 'blocked';
      if (this.status === 'blocked') this.store.write('wa/blocked', 'logout_failed');
      eventLog(this.store, 'warn', 'wa_disconnect_failed');
      throw new Error('wa_disconnect_failed');
    }
    this.closeSocket();
    try {
      this.store.clearWhatsApp();
    } catch {
      this.storageFailure();
      throw new Error('wa_storage_failed');
    }
    this.status = 'idle';
    eventLog(this.store, 'info', 'wa_disconnected');
    return true;
  }

  async prepare(phone: string) {
    const socket = this.socket;
    if (!socket || this.status !== 'online') throw new WhatsAppRecipientError('wa_offline');
    const individualJid = await resolveWhatsAppRecipient(socket, phone);
    if (socket !== this.socket || this.status !== 'online') throw new WhatsAppRecipientError('wa_offline');
    return async (text: string, id: string) => {
      if (socket !== this.socket || this.status !== 'online') throw new Error('wa_offline');
      const result = await socket.sendMessage(individualJid, { text }, { messageId: id });
      if (result?.key.id !== id) throw new Error('wa_send_unconfirmed');
    };
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.closeSocket();
  }

  private closeSocket() {
    const socket = this.socket;
    this.socket = undefined;
    this.qr = undefined;
    socket?.end(undefined);
  }
}
