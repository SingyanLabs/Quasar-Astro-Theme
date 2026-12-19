// src/rescript/AdminGuard.res — ReScript 强类型请求守卫、Cookie 编解码、同源校验、CSP 策略与路径白名单（零开放泛型）

type httpRequest

let decodeUriComponentSafe: string => string = %raw(`(s) => {
  try { return decodeURIComponent(s); } catch { return s; }
}`)
let encodeUriComponent: string => string = %raw(`(s) => encodeURIComponent(s)`)
let testRegex: (string, string) => bool = %raw(`(pattern, s) => new RegExp(pattern, 'i').test(s)`)
let replaceRegex: (string, string, string) => string = %raw(`(s, pattern, rep) => s.replace(new RegExp(pattern, 'g'), rep)`)
let getUrlProtocol: string => string = %raw(`(u) => {
  try { return new URL(u).protocol; } catch { return ''; }
}`)
let getUrlHost: string => option<string> = %raw(`(u) => {
  try { return new URL(u).host; } catch { return undefined; }
}`)
let getHeader: (httpRequest, string) => Js.Nullable.t<string> = %raw(`(req, name) => req?.headers?.get ? req.headers.get(name) : null`)
let getRequestUrl: httpRequest => string = %raw(`(req) => String(req?.url || '')`)

// 严格集合白名单（穷举变体）
type collection =
  | Posts
  | Moments
  | Notes
  | Music
  | Friends
  | Config

let parseCollection = (raw: string): option<collection> => {
  switch raw {
  | "posts" => Some(Posts)
  | "moments" => Some(Moments)
  | "notes" => Some(Notes)
  | "music" => Some(Music)
  | "friends" => Some(Friends)
  | "config" => Some(Config)
  | _ => None
  }
}

let isValidCollection = (name: string): bool => {
  switch parseCollection(name) {
  | Some(_) => true
  | None => false
  }
}

// 严格文件名校验（仅允许 .md / .mdx，拒绝路径穿越与控制字符）
let sanitizeFileName = (raw: string): Js.Nullable.t<string> => {
  let trimmed = Js.String2.trim(raw)
  let len = Js.String2.length(trimmed)
  if (
    len == 0 ||
    len > 140 ||
    Js.String2.includes(trimmed, "..") ||
    Js.String2.includes(trimmed, "/") ||
    Js.String2.includes(trimmed, "\\") ||
    testRegex("[\\x00-\\x1f]", trimmed) ||
    !testRegex("\\.(md|mdx)$", trimmed)
  ) {
    Js.Nullable.null
  } else {
    Js.Nullable.return(trimmed)
  }
}

// 严格媒体对象路径校验
let sanitizeMediaKey = (raw: string): Js.Nullable.t<string> => {
  let clean =
    raw
    ->Js.String2.trim
    ->replaceRegex("^/+", "")
    ->replaceRegex("\\\\", "/")
  let len = Js.String2.length(clean)
  if len == 0 || len > 220 || Js.String2.includes(clean, "..") || testRegex("[\\x00-\\x1f]", clean) {
    Js.Nullable.null
  } else {
    Js.Nullable.return(clean)
  }
}

let parseCookie = (cookieHeader: Js.Nullable.t<string>, name: string): Js.Nullable.t<string> => {
  switch Js.Nullable.toOption(cookieHeader) {
  | None => Js.Nullable.null
  | Some(header) => {
      let pairs = Js.String2.split(header, ";")
      let found = ref(None)
      for i in 0 to Js.Array2.length(pairs) - 1 {
        if Belt.Option.isNone(found.contents) {
          let pair = Belt.Array.getUnsafe(pairs, i)
          let idx = Js.String2.indexOf(pair, "=")
          if idx > 0 {
            let k = pair->Js.String2.slice(~from=0, ~to_=idx)->Js.String2.trim
            if k == name {
              let v = pair->Js.String2.sliceToEnd(~from=idx + 1)->Js.String2.trim
              found := Some(decodeUriComponentSafe(v))
            }
          }
        }
      }
      Js.Nullable.fromOption(found.contents)
    }
  }
}

let buildSessionCookie = (
  cookieName: string,
  token: string,
  request: httpRequest,
  maxAge: int,
): string => {
  let isHttps = getUrlProtocol(getRequestUrl(request)) == "https:"
  let parts = [
    `${cookieName}=${encodeUriComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Belt.Int.toString(maxAge)}`,
  ]
  if isHttps {
    let _ = Js.Array2.push(parts, "Secure")
  }
  Js.Array2.joinWith(parts, "; ")
}

let getClientIp = (request: httpRequest): string => {
  switch Js.Nullable.toOption(getHeader(request, "cf-connecting-ip")) {
  | Some(ip) if Js.String2.length(Js.String2.trim(ip)) > 0 => Js.String2.trim(ip)
  | _ =>
    switch Js.Nullable.toOption(getHeader(request, "x-forwarded-for")) {
    | Some(xff) => {
        let first =
          xff
          ->Js.String2.split(",")
          ->Belt.Array.get(0)
          ->Belt.Option.getWithDefault("")
          ->Js.String2.trim
        Js.String2.length(first) > 0 ? first : "local"
      }
    | None => "local"
    }
  }
}

// 写操作 Origin / Referer 同源校验（防 CSRF）
let verifySameOrigin = (request: httpRequest): bool => {
  switch getUrlHost(getRequestUrl(request)) {
  | None => false
  | Some(reqHost) =>
    switch Js.Nullable.toOption(getHeader(request, "origin")) {
    | Some(origin) =>
      switch getUrlHost(origin) {
      | Some(originHost) => originHost == reqHost
      | None => false
      }
    | None =>
      switch Js.Nullable.toOption(getHeader(request, "referer")) {
      | Some(referer) =>
        switch getUrlHost(referer) {
        | Some(refHost) => refHost == reqHost
        | None => false
        }
      | None => false
      }
    }
  }
}

// 细粒度后台 CSP 策略生成器（按需开放 Google 登录源，线上 HTTPS 启用严格 Nonce 禁用 unsafe-inline）
let buildAdminCspHeader = (
  nonce: string,
  r2PublicBase: string,
  googleAuthEnabled: bool,
  isHttps: bool,
): string => {
  let r2Origin = switch getUrlHost(r2PublicBase) {
  | Some(host) => {
      let proto = getUrlProtocol(r2PublicBase)
      proto != "" && host != "" ? `${proto}//${host}` : ""
    }
  | None => ""
  }

  let scriptSources = ["'self'", `'nonce-${nonce}'`]
  if !isHttps {
    let _ = Js.Array2.push(scriptSources, "'unsafe-inline'")
  }
  if googleAuthEnabled {
    let _ = Js.Array2.push(scriptSources, "https://accounts.google.com/gsi/client")
  }

  let styleSources = ["'self'", "'unsafe-inline'"]
  if googleAuthEnabled {
    let _ = Js.Array2.push(styleSources, "https://accounts.google.com/gsi/style")
  }

  let connectSources = ["'self'", "https://unpkg.com"]
  if r2Origin != "" {
    let _ = Js.Array2.push(connectSources, r2Origin)
  }
  if googleAuthEnabled {
    let _ = Js.Array2.push(connectSources, "https://accounts.google.com/gsi/")
  }

  let frameSources = googleAuthEnabled ? ["https://accounts.google.com/gsi/"] : ["'none'"]

  let directives = [
    "default-src 'self'",
    `script-src ${Js.Array2.joinWith(scriptSources, " ")}`,
    `style-src ${Js.Array2.joinWith(styleSources, " ")}`,
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src ${Js.Array2.joinWith(connectSources, " ")}`,
    `frame-src ${Js.Array2.joinWith(frameSources, " ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  if isHttps {
    let _ = Js.Array2.push(directives, "upgrade-insecure-requests")
  }
  Js.Array2.joinWith(directives, "; ")
}

// 金融级 Cookie 名称解析：HTTPS 强制 __Host- 前缀防子域名投毒，本地 HTTP 回退普通名
let resolveSessionCookieName = (baseName: string, request: httpRequest): string => {
  getUrlProtocol(getRequestUrl(request)) == "https:" ? `__Host-${baseName}` : baseName
}

let getUrlHostnameLower: string => option<string> = %raw(`(u) => {
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.hostname.toLowerCase();
  } catch { return undefined; }
}`)

// SSRF 防护：拦截回环、内网 RFC1918、云元数据 169.254.* 与 IPv6 私有地址
let isSafeExternalHttpUrl = (rawUrl: string): bool => {
  switch getUrlHostnameLower(Js.String2.trim(rawUrl)) {
  | None => false
  | Some(host) =>
    if (
      host == "localhost" ||
      Js.String2.endsWith(host, ".localhost") ||
      Js.String2.endsWith(host, ".local") ||
      Js.String2.endsWith(host, ".internal") ||
      host == "0.0.0.0" ||
      host == "[::]" ||
      host == "[::1]" ||
      testRegex("^127\\.", host) ||
      testRegex("^10\\.", host) ||
      testRegex("^192\\.168\\.", host) ||
      testRegex("^169\\.254\\.", host) ||
      testRegex("^0\\.", host) ||
      testRegex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\.", host) ||
      testRegex("^\\[(fc|fd|fe80)", host)
    ) {
      false
    } else {
      true
    }
  }
}
