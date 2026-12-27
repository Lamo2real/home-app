/**
 * What the store's parts for the v1.29 features (prefs, automations, devices, rooms, moods) need of it
 * (CONTRACT.md "v1.29"). Each keeps its own slice of `AppState`; screens call them as `store.prefs`, `store.devices`…
 */
import type { Provider } from '../providers/types';
import type { AppState } from './store';

export type LoadStatus = 'idle' | 'loading' | 'ok' | 'unavailable';

export type Host = {
  provider: Provider;
  get: () => AppState;
  set: (patch: Partial<AppState>) => void;
  /** Something the owner asked for did not happen: the server's plain sentence, with the error sound. */
  failed: (e: unknown) => void;
  refused: (message: string) => void;
  /** Look at the home again: a poll asked for before a write says nothing about it. */
  reread: () => Promise<void>;
};
