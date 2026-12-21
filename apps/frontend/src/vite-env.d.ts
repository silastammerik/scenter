/// <reference types="vite/client" />

// Constantes injetadas pelo `define` do vite.config.ts.
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_APP_URL?: string;
  /** 'true' no build self-hosted — esconde telas comerciais (ver lib/selfHosted.ts). */
  readonly VITE_SELF_HOSTED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Tipos mínimos do Google Identity Services carregado via script tag. */
interface Window {
  google?: {
    accounts: {
      id: {
        initialize: (config: {
          client_id: string;
          callback: (response: { credential: string }) => void;
          auto_select?: boolean;
          ux_mode?: 'popup' | 'redirect';
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: {
            type?: 'standard' | 'icon';
            theme?: 'outline' | 'filled_blue' | 'filled_black';
            size?: 'large' | 'medium' | 'small';
            text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
            shape?: 'rectangular' | 'pill' | 'circle' | 'square';
            logo_alignment?: 'left' | 'center';
            width?: number;
            locale?: string;
          },
        ) => void;
        prompt: () => void;
        cancel: () => void;
      };
    };
  };
}
