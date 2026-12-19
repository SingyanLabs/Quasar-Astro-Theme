// TypeScript declarations for compiled ReScript ES modules (.res.mjs)
declare module './AdminCrypto.res.mjs' {
  export interface SessionPayload {
    sub: 'admin';
    iat: number;
    exp: number;
    jti: string;
  }
  export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean;
  export function bytesToHex(bytes: Uint8Array): string;
  export function hexToBytes(hex: string): Uint8Array | undefined;
  export function base64UrlEncode(bytes: Uint8Array): string;
  export function base64UrlDecode(str: string): Uint8Array | undefined;
  export function utf8ToBase64(str: string): string;
  export function base64ToUtf8(b64: string): string;
  export function verifyPassword(input: string, passwordHash: string, passwordPlain: string): Promise<boolean>;
  export function verifyTotp(code: string, base32Secret: string): Promise<boolean>;
  export function createSessionToken(secret: string, ttlSeconds: number): Promise<string>;
  export function verifySessionTokenPayload(token: string, secret: string): Promise<SessionPayload | null>;
  export function generateCspNonce(): string;
}

declare module './AdminGuard.res.mjs' {
  export function isValidCollection(name: string): boolean;
  export function sanitizeFileName(raw: string): string | null;
  export function sanitizeMediaKey(raw: string): string | null;
  export function parseCookie(cookieHeader: string | null, name: string): string | null;
  export function buildSessionCookie(cookieName: string, token: string, request: Request, maxAge: number): string;
  export function getClientIp(request: Request): string;
  export function verifySameOrigin(request: Request): boolean;
  export function buildAdminCspHeader(nonce: string, r2PublicBase: string, googleAuthEnabled: boolean, isHttps: boolean): string;
  export function resolveSessionCookieName(baseName: string, request: Request): string;
  export function isSafeExternalHttpUrl(rawUrl: string): boolean;
}

declare module './AdminGitHub.res.mjs' {
  export interface GitHubConfig {
    token: string;
    repo: string;
    branch: string;
  }
  export interface GitHubFileMeta {
    name: string;
    path: string;
    size: number;
    sha?: string;
  }
  export interface GitHubFileData extends GitHubFileMeta {
    content: string;
  }
  export interface GitHubSaveResult {
    path: string;
    sha?: string;
  }
  export function listCollection(cfg: GitHubConfig, repoPath: string): Promise<GitHubFileMeta[]>;
  export function readFile(cfg: GitHubConfig, repoPath: string, safeName: string): Promise<GitHubFileData>;
  export function saveFile(
    cfg: GitHubConfig,
    repoPath: string,
    content: string,
    sha?: string,
    commitMessage?: string
  ): Promise<GitHubSaveResult>;
  export function deleteFile(cfg: GitHubConfig, repoPath: string, sha?: string): Promise<void>;
}
