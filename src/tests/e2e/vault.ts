/** The extension keeps tokens and the server address in its vault: tests read and write there. */
export interface Vaulted {
  TrackMeSync: {
    createVault: () => {
      get: (keys: string[]) => Promise<Record<string, unknown>>;
      set: (items: Record<string, unknown>) => Promise<void>;
    };
  };
}
export const vaultGet = (keys: string[]) => (self as unknown as Vaulted).TrackMeSync.createVault().get(keys);
export const vaultSet = (items: Record<string, unknown>) => (self as unknown as Vaulted).TrackMeSync.createVault().set(items);
