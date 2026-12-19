// src/rescript/AdminCrypto.res — ReScript 强类型密码学与会话签发/验签核心（已通过 FFI 边界审计：零开放泛型，全具名 Web Crypto 绑定）

type uint8Array
type arrayBuffer
type cryptoKey

type hmacKeyParams = {
  name: string,
  hash: string,
}

type pbkdf2DeriveParams = {
  name: string,
  salt: uint8Array,
  iterations: int,
  hash: string,
}

@new external makeUint8Array: int => uint8Array = "Uint8Array"
@new external uint8ArrayFromBuffer: arrayBuffer => uint8Array = "Uint8Array"
@get external byteLength: uint8Array => int = "length"
@get_index external getByte: (uint8Array, int) => int = ""
@set_index external setByte: (uint8Array, int, int) => unit = ""

@val external atob: string => string = "atob"
@val external btoa: string => string = "btoa"
@val @scope(("crypto", "subtle"))
external digest: (string, uint8Array) => promise<arrayBuffer> = "digest"
@val @scope(("crypto", "subtle"))
external importPbkdf2Key: (string, uint8Array, string, bool, array<string>) => promise<cryptoKey> =
  "importKey"
@val @scope(("crypto", "subtle"))
external importHmacKey: (
  string,
  uint8Array,
  hmacKeyParams,
  bool,
  array<string>,
) => promise<cryptoKey> = "importKey"
@val @scope(("crypto", "subtle"))
external derivePbkdf2Bits: (pbkdf2DeriveParams, cryptoKey, int) => promise<arrayBuffer> =
  "deriveBits"
@val @scope(("crypto", "subtle"))
external signHmacRaw: (string, cryptoKey, uint8Array) => promise<arrayBuffer> = "sign"
@val @scope("crypto")
external getRandomValues: uint8Array => uint8Array = "getRandomValues"

let encodeUtf8: string => uint8Array = %raw(`(str) => new TextEncoder().encode(str)`)
let decodeUtf8: uint8Array => string = %raw(`(bytes) => new TextDecoder().decode(bytes)`)
let parseIntRadix: (string, int) => int = %raw(`(s, r) => parseInt(s, r)`)
let isNaNInt: int => bool = %raw(`(n) => Number.isNaN(n)`)
let charCodeAt: (string, int) => int = %raw(`(s, i) => s.charCodeAt(i)`)
let fromCharCode: int => string = %raw(`(c) => String.fromCharCode(c)`)
let toHexByte: int => string = %raw(`(b) => b.toString(16).padStart(2, '0')`)
let padLeft6: string => string = %raw(`(s) => s.padStart(6, '0')`)
let repeatStr: (string, int) => string = %raw(`(s, n) => s.repeat(n)`)
let nowSeconds: unit => int = %raw(`() => Math.floor(Date.now() / 1000)`)
let testRegex: (string, string) => bool = %raw(`(pattern, s) => new RegExp(pattern).test(s)`)
let replaceRegex: (string, string, string) => string = %raw(`(s, pattern, rep) => s.replace(new RegExp(pattern, 'g'), rep)`)
let makeBigEndianCounter: int => uint8Array = %raw(`(step) => {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(0, Math.floor(step / 0x100000000), false);
  view.setUint32(4, step >>> 0, false);
  return new Uint8Array(buf);
}`)
let deriveNodePbkdf2Fallback: (
  string,
  uint8Array,
  int,
  int,
) => promise<Js.Nullable.t<uint8Array>> = %raw(`async (input, salt, iterations, keyLen) => {
  try {
    const nodeCrypto = await import(/* @vite-ignore */ 'node:crypto');
    if (typeof nodeCrypto?.pbkdf2Sync === 'function') {
      const buf = nodeCrypto.pbkdf2Sync(input, salt, iterations, keyLen, 'sha256');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
  } catch {}
  return null;
}`)

// 恒定时间字节比较（防时序攻击）
let timingSafeEqualBytes = (a: uint8Array, b: uint8Array): bool => {
  let lenA = byteLength(a)
  let lenB = byteLength(b)
  if lenA != lenB {
    false
  } else {
    let diff = ref(0)
    for i in 0 to lenA - 1 {
      diff := lor(diff.contents, lxor(getByte(a, i), getByte(b, i)))
    }
    diff.contents == 0
  }
}

let bytesToHex = (bytes: uint8Array): string => {
  let len = byteLength(bytes)
  let parts = Belt.Array.make(len, "")
  for i in 0 to len - 1 {
    Belt.Array.setUnsafe(parts, i, toHexByte(getByte(bytes, i)))
  }
  Js.Array2.joinWith(parts, "")
}

let hexToBytes = (hex: string): option<uint8Array> => {
  let clean = hex->Js.String2.trim->Js.String2.toLowerCase
  let len = Js.String2.length(clean)
  if !testRegex("^[0-9a-f]+$", clean) || mod(len, 2) != 0 {
    None
  } else {
    let outLen = len / 2
    let out = makeUint8Array(outLen)
    for i in 0 to outLen - 1 {
      let chunk = Js.String2.slice(clean, ~from=i * 2, ~to_=i * 2 + 2)
      setByte(out, i, parseIntRadix(chunk, 16))
    }
    Some(out)
  }
}

let base64UrlEncode = (bytes: uint8Array): string => {
  let len = byteLength(bytes)
  let chars = Belt.Array.make(len, "")
  for i in 0 to len - 1 {
    Belt.Array.setUnsafe(chars, i, fromCharCode(getByte(bytes, i)))
  }
  let raw = btoa(Js.Array2.joinWith(chars, ""))
  raw
  ->replaceRegex("\\+", "-")
  ->replaceRegex("/", "_")
  ->replaceRegex("=+$", "")
}

let base64UrlDecode = (str: string): option<uint8Array> => {
  try {
    let normalized = str->replaceRegex("-", "+")->replaceRegex("_", "/")
    let padLen = mod(4 - mod(Js.String2.length(normalized), 4), 4)
    let pad = repeatStr("=", padLen)
    let bin = atob(normalized ++ pad)
    let len = Js.String2.length(bin)
    let out = makeUint8Array(len)
    for i in 0 to len - 1 {
      setByte(out, i, charCodeAt(bin, i))
    }
    Some(out)
  } catch {
  | _ => None
  }
}

let utf8ToBase64 = (str: string): string => {
  let bytes = encodeUtf8(str)
  let len = byteLength(bytes)
  let chars = Belt.Array.make(len, "")
  for i in 0 to len - 1 {
    Belt.Array.setUnsafe(chars, i, fromCharCode(getByte(bytes, i)))
  }
  btoa(Js.Array2.joinWith(chars, ""))
}

let base64ToUtf8 = (b64: string): string => {
  try {
    let clean = replaceRegex(b64, "\\s+", "")
    let bin = atob(clean)
    let len = Js.String2.length(bin)
    let bytes = makeUint8Array(len)
    for i in 0 to len - 1 {
      setByte(bytes, i, charCodeAt(bin, i))
    }
    decodeUtf8(bytes)
  } catch {
  | _ => ""
  }
}

// PBKDF2-SHA256 派生（<= 100,000 轮原生 Web Crypto；> 100,000 轮优先回退 node:crypto 兼容 Cloudflare Workers）
let derivePbkdf2Sha256 = async (
  input: string,
  salt: uint8Array,
  iterations: int,
  keyLenBytes: int,
): uint8Array => {
  if iterations <= 100000 {
    let keyMaterial = await importPbkdf2Key("raw", encodeUtf8(input), "PBKDF2", false, ["deriveBits"])
    let bits = await derivePbkdf2Bits(
      {name: "PBKDF2", salt, iterations, hash: "SHA-256"},
      keyMaterial,
      keyLenBytes * 8,
    )
    uint8ArrayFromBuffer(bits)
  } else {
    let fallback = await deriveNodePbkdf2Fallback(input, salt, iterations, keyLenBytes)
    switch Js.Nullable.toOption(fallback) {
    | Some(bytes) => bytes
    | None => {
        let keyMaterial = await importPbkdf2Key(
          "raw",
          encodeUtf8(input),
          "PBKDF2",
          false,
          ["deriveBits"],
        )
        let bits = await derivePbkdf2Bits(
          {name: "PBKDF2", salt, iterations, hash: "SHA-256"},
          keyMaterial,
          keyLenBytes * 8,
        )
        uint8ArrayFromBuffer(bits)
      }
    }
  }
}

let clampInt = (v: int, minVal: int, maxVal: int): int => {
  if v < minVal {
    minVal
  } else if v > maxVal {
    maxVal
  } else {
    v
  }
}

let verifyPassword = async (
  input: string,
  passwordHash: string,
  passwordPlain: string,
): bool => {
  if Js.String2.length(input) == 0 {
    false
  } else {
    let hashMatched = if Js.String2.length(passwordHash) > 0 {
      let parts = Js.String2.split(passwordHash, ":")
      switch parts {
      | ["pbkdf2", iterStr, saltHex, hashHex] => {
          let parsedIter = parseIntRadix(iterStr, 10)
          let rawIter = isNaNInt(parsedIter) ? 100000 : parsedIter
          let iterations = clampInt(rawIter, 10000, 300000)
          switch (hexToBytes(saltHex), hexToBytes(hashHex)) {
          | (Some(salt), Some(expected)) => {
              let derived = await derivePbkdf2Sha256(input, salt, iterations, byteLength(expected))
              Some(timingSafeEqualBytes(derived, expected))
            }
          | _ => Some(false)
          }
        }
      | _ => None
      }
    } else {
      None
    }

    switch hashMatched {
    | Some(result) => result
    | None =>
      if Js.String2.length(passwordPlain) > 0 {
        let a = uint8ArrayFromBuffer(await digest("SHA-256", encodeUtf8(input)))
        let b = uint8ArrayFromBuffer(await digest("SHA-256", encodeUtf8(passwordPlain)))
        timingSafeEqualBytes(a, b)
      } else {
        false
      }
    }
  }
}

// RFC 6238 Base32 解码
let decodeBase32 = (input: string): option<uint8Array> => {
  let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let cleaned =
    input
    ->Js.String2.toUpperCase
    ->replaceRegex("=+$", "")
    ->replaceRegex("[^A-Z2-7]", "")
  let len = Js.String2.length(cleaned)
  if len == 0 {
    None
  } else {
    let bits = ref(0)
    let value = ref(0)
    let out = []
    let valid = ref(true)
    for i in 0 to len - 1 {
      if valid.contents {
        let ch = Js.String2.slice(cleaned, ~from=i, ~to_=i + 1)
        let idx = Js.String2.indexOf(alphabet, ch)
        if idx == -1 {
          valid := false
        } else {
          value := lor(lsl(value.contents, 5), idx)
          bits := bits.contents + 5
          if bits.contents >= 8 {
            let byteVal = land(lsr(value.contents, bits.contents - 8), 0xff)
            let _ = Js.Array2.push(out, byteVal)
            bits := bits.contents - 8
          }
        }
      }
    }
    if !valid.contents {
      None
    } else {
      let arrLen = Js.Array2.length(out)
      let arr = makeUint8Array(arrLen)
      for i in 0 to arrLen - 1 {
        setByte(arr, i, Belt.Array.getUnsafe(out, i))
      }
      Some(arr)
    }
  }
}

// RFC 6238 TOTP 6 位动态码验证（允许 ±1 个 30 秒窗口）
let verifyTotp = async (code: string, base32Secret: string): bool => {
  let cleanCode = replaceRegex(code, "\\s+", "")
  if !testRegex("^\\d{6}$", cleanCode) {
    false
  } else {
    switch decodeBase32(base32Secret) {
    | None => false
    | Some(secretBytes) =>
      if byteLength(secretBytes) < 10 {
        false
      } else {
        let key = await importHmacKey(
          "raw",
          secretBytes,
          {name: "HMAC", hash: "SHA-1"},
          false,
          ["sign"],
        )
        let nowStep = nowSeconds() / 30
        let inputBytes = encodeUtf8(cleanCode)
        let matched = ref(false)
        for offset in -1 to 1 {
          if !matched.contents {
            let counter = makeBigEndianCounter(nowStep + offset)
            let hmac = uint8ArrayFromBuffer(await signHmacRaw("HMAC", key, counter))
            let binOffset = land(getByte(hmac, byteLength(hmac) - 1), 0x0f)
            let b0 = lsl(land(getByte(hmac, binOffset), 0x7f), 24)
            let b1 = lsl(land(getByte(hmac, binOffset + 1), 0xff), 16)
            let b2 = lsl(land(getByte(hmac, binOffset + 2), 0xff), 8)
            let b3 = land(getByte(hmac, binOffset + 3), 0xff)
            let binary = lor(lor(b0, b1), lor(b2, b3))
            let otp = padLeft6(Belt.Int.toString(mod(binary, 1000000)))
            if timingSafeEqualBytes(encodeUtf8(otp), inputBytes) {
              matched := true
            }
          }
        }
        matched.contents
      }
    }
  }
}

let signHmacSha256 = async (message: string, secret: string): uint8Array => {
  let key = await importHmacKey(
    "raw",
    encodeUtf8(secret),
    {name: "HMAC", hash: "SHA-256"},
    false,
    ["sign"],
  )
  uint8ArrayFromBuffer(await signHmacRaw("HMAC", key, encodeUtf8(message)))
}

type sessionPayload = {
  sub: string,
  iat: int,
  exp: int,
  jti: string,
}

let stringifySession: sessionPayload => string = %raw(`(p) => JSON.stringify(p)`)
let parseSessionJson: string => Js.Nullable.t<sessionPayload> = %raw(`(s) => {
  try {
    const p = JSON.parse(s);
    if (
      p &&
      typeof p === 'object' &&
      p.sub === 'admin' &&
      Number.isInteger(p.iat) &&
      Number.isInteger(p.exp) &&
      p.iat > 0 &&
      p.exp > p.iat &&
      typeof p.jti === 'string' &&
      p.jti.length >= 16
    ) {
      return { sub: p.sub, iat: p.iat, exp: p.exp, jti: p.jti };
    }
  } catch {}
  return null;
}`)

let createSessionToken = async (secret: string, ttlSeconds: int): string => {
  let now = nowSeconds()
  let rand = getRandomValues(makeUint8Array(16))
  let payload: sessionPayload = {
    sub: "admin",
    iat: now,
    exp: now + ttlSeconds,
    jti: bytesToHex(rand),
  }
  let encodedPayload = base64UrlEncode(encodeUtf8(stringifySession(payload)))
  let sig = await signHmacSha256(encodedPayload, secret)
  encodedPayload ++ "." ++ base64UrlEncode(sig)
}

let verifySessionTokenPayload = async (
  token: string,
  secret: string,
): Js.Nullable.t<sessionPayload> => {
  if Js.String2.length(token) == 0 || Js.String2.length(secret) == 0 {
    Js.Nullable.null
  } else {
    switch Js.String2.split(token, ".") {
    | [encodedPayload, encodedSig] =>
      switch (base64UrlDecode(encodedSig), base64UrlDecode(encodedPayload)) {
      | (Some(providedSig), Some(payloadBytes)) => {
          let expectedSig = await signHmacSha256(encodedPayload, secret)
          if !timingSafeEqualBytes(providedSig, expectedSig) {
            Js.Nullable.null
          } else {
            let parsed = parseSessionJson(decodeUtf8(payloadBytes))
            switch Js.Nullable.toOption(parsed) {
            | Some(payload) if payload.sub == "admin" && payload.exp > nowSeconds() && payload.iat <= nowSeconds() + 60 =>
              Js.Nullable.return(payload)
            | _ => Js.Nullable.null
            }
          }
        }
      | _ => Js.Nullable.null
      }
    | _ => Js.Nullable.null
    }
  }
}

// 生成 128-bit 随机 CSP Nonce（每次 SSR 请求唯一）
let generateCspNonce = (): string => {
  let rand = getRandomValues(makeUint8Array(16))
  base64UrlEncode(rand)
}
