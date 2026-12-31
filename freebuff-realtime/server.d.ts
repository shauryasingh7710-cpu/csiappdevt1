export function createRealtimeTicket(
  env: unknown,
  options: { room: string; userId: string; origin: string; publish?: boolean; presence?: boolean },
): Promise<{ ticket: string; expiresAt: number; websocketUrl: string }>;

export function publishRealtime(
  env: unknown,
  options: { room: string; event: string; data: unknown },
): Promise<void>;
