export type RealtimeStatus = 'connecting' | 'connected' | 'disconnected' | 'unauthorized' | 'closed';

export type RealtimeMessage =
  | { type: 'ready'; room: string; userId: string; connectionId: string; expiresAt: number; expiresInMs: number }
  | { type: 'broadcast'; event: string; data: unknown; userId: string | null; connectionId: string | null }
  | { type: 'presence'; members: Array<{ connectionId: string; userId: string; data: unknown }> }
  | { type: string; [key: string]: unknown };

export function connectRealtime(options: {
  ticketUrl?: string;
  room: string;
  onMessage?: (message: RealtimeMessage) => void;
  onStatus?: (status: RealtimeStatus) => void;
  websocketUrl?: (url: string) => string;
}): {
  broadcast(event: string, data: unknown): boolean;
  presence(data: unknown): boolean;
  close(): void;
};
