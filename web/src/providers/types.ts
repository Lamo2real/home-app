import type {
  AppScene, CommandResult, HomeLayout, HomeState, LightCommand, MeResponse, SkyResponse,
} from '../../../shared/contract';

/** Everything the app needs from the outside world. Real (Hue via API) and demo share it. */
export interface Provider {
  readonly kind: 'hue' | 'demo';
  me(): Promise<MeResponse>;
  fetchHome(): Promise<HomeState>;
  send(commands: LightCommand[]): Promise<CommandResult[]>;
  recallHueScene(id: string): Promise<void>;
  getLayout(): Promise<HomeLayout | null>;
  saveLayout(layout: HomeLayout): Promise<HomeLayout>;
  listScenes(): Promise<AppScene[]>;
  saveScene(scene: AppScene): Promise<AppScene>;
  deleteScene(id: string): Promise<void>;
  hueAuthorizeUrl(): Promise<string>;
  unlinkHue(): Promise<void>;
  /**
   * The weather over the home right now (CONTRACT v1.4 `GET /api/sky`), for the Live sky. Null
   * when the saved layout has no `site` yet (409 `no_site`). Throws ProviderError otherwise.
   */
  getSky(): Promise<SkyResponse | null>;
}

export class ProviderError extends Error {
  constructor(public code: string, message: string, public status = 0) {
    super(message);
  }
}
