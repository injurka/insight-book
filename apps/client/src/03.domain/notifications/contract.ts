export interface IPushRepository {
  subscribeWeb: (sub: PushSubscription) => Promise<void>
  unsubscribeWeb: (endpoint: string) => Promise<void>
  getVapidPublicKey: () => Promise<string>
  updateSettings: (settings: { targetDeckId: number | 'all', timeStart: string, timeEnd: string, timezone: string, uiLanguage: string, pushCount: number }) => Promise<void>
}
