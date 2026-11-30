/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly SUPABASE_URL: string;
  readonly SUPABASE_KEY: string;
  /** Server-only secret key. Required for site session writes. Never prefix with PUBLIC_. */
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly VISITOR_TOKEN_SECRET: string;
  readonly CONTACT_EMAIL?: string;
  readonly RESEND_API_KEY?: string;
  readonly CONTACT_FROM?: string;
  /** Organizer key for /navidad/admin (draw and party reveal). Owner and host. Server-only. */
  readonly NAVIDAD_ADMIN_KEY?: string;
  /** Owner-only key for /navidad: the only one that can delete the draw. Server-only. */
  readonly NAVIDAD_OWNER_KEY?: string;
  /** Optional: participant name that opens the /navidad party reveal. Kept out of the repo. */
  readonly NAVIDAD_FIRST_GIVER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
