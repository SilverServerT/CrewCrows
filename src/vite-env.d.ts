/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_NAME?: string;
  readonly VITE_VDO_ROOM?: string;
  readonly VITE_VDO_PASSWORD?: string;
  readonly VITE_INVITE_HASHES?: string;
  readonly VITE_CHANNELS?: string;
  readonly VITE_SESSION_DAYS?: string;
  readonly VITE_APP_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
