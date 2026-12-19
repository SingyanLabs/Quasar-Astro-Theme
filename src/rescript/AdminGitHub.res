// src/rescript/AdminGitHub.res — ReScript 强类型 GitHub Contents API 客户端（不透明 rawJson 解码 + 逐段 URL 编码，零开放泛型）

type rawJson

type githubConfig = {
  token: string,
  repo: string,
  branch: string,
}

type fileMeta = {
  name: string,
  path: string,
  size: int,
  sha: option<string>,
}

type fileData = {
  name: string,
  path: string,
  size: int,
  sha: option<string>,
  content: string,
}

type saveResult = {
  path: string,
  sha: option<string>,
}

type httpResponse = {
  ok: bool,
  status: int,
}

type decodedFileRecord = {
  path: option<string>,
  size: int,
  sha: option<string>,
  content: string,
}

let encodeUriComponent: string => string = %raw(`(s) => encodeURIComponent(s)`)
let testMdExt: string => bool = %raw(`(name) => /\.(md|mdx)$/i.test(String(name || ''))`)
let compareZh: (string, string) => int = %raw(`(a, b) => b.localeCompare(a, 'zh-CN')`)
let failWith: string => 'never = %raw(`(msg) => { throw new Error(msg); }`)
let fetchGitHubRaw: (string, string, string, Js.Nullable.t<string>) => promise<httpResponse> = %raw(`async (url, token, method, body) => {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + token,
    'User-Agent': 'Quasar-Admin/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (body !== null && body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  return fetch(url, {
    method,
    headers,
    ...(body !== null && body !== undefined ? { body } : {}),
  });
}`)
let readJsonSafe: httpResponse => promise<Js.Nullable.t<rawJson>> = %raw(`async (res) => {
  try { return await res.json(); } catch { return null; }
}`)
let readTextSafe: httpResponse => promise<string> = %raw(`async (res) => {
  try { return await res.text(); } catch { return ''; }
}`)
let serializePutBody: (string, string, string, Js.Nullable.t<string>) => string = %raw(`(message, content, branch, sha) => JSON.stringify(
  sha ? { message, content, branch, sha } : { message, content, branch }
)`)
let serializeDeleteBody: (string, string, string) => string = %raw(`(message, sha, branch) => JSON.stringify({ message, sha, branch })`)
let decodeDirItems: rawJson => array<fileMeta> = %raw(`(items) => {
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it === 'object' && it.type === 'file' && typeof it.name === 'string')
    .map((it) => ({
      name: String(it.name),
      path: String(it.path || ''),
      size: Number.isFinite(Number(it.size)) ? Math.max(0, Math.trunc(Number(it.size))) : 0,
      sha: typeof it.sha === 'string' && it.sha.length > 0 ? it.sha : undefined,
    }));
}`)
let decodeFileRecord: rawJson => decodedFileRecord = %raw(`(data) => ({
  path: typeof data?.path === 'string' && data.path.length > 0 ? data.path : undefined,
  size: Number.isFinite(Number(data?.size)) ? Math.max(0, Math.trunc(Number(data.size))) : 0,
  sha: typeof data?.sha === 'string' && data.sha.length > 0 ? data.sha : undefined,
  content: typeof data?.content === 'string' ? data.content : '',
})`)
let decodeCommitSha: rawJson => option<string> = %raw(`(data) => typeof data?.content?.sha === 'string' && data.content.sha.length > 0 ? data.content.sha : undefined`)

// 按 '/' 逐段 encodeURIComponent，避免文件名含 '#' 或 '?' 截断 GitHub Contents URL
let encodeRepoPath = (repoPath: string): string => {
  repoPath
  ->Js.String2.split("/")
  ->Js.Array2.map(seg => encodeUriComponent(seg))
  ->Js.Array2.joinWith("/")
}

let buildContentsUrl = (cfg: githubConfig, repoPath: string, withRef: bool): string => {
  let base = `https://api.github.com/repos/${cfg.repo}/contents/${encodeRepoPath(repoPath)}`
  if withRef {
    `${base}?ref=${encodeUriComponent(cfg.branch)}`
  } else {
    base
  }
}

let listCollection = async (cfg: githubConfig, repoPath: string): array<fileMeta> => {
  let url = buildContentsUrl(cfg, repoPath, true)
  let res = await fetchGitHubRaw(url, cfg.token, "GET", Js.Nullable.null)
  if res.status == 404 {
    []
  } else if !res.ok {
    failWith(`GitHub 读取目录失败 (${Belt.Int.toString(res.status)})`)
  } else {
    switch Js.Nullable.toOption(await readJsonSafe(res)) {
    | None => failWith("GitHub 返回了非 JSON 目录响应")
    | Some(raw) => {
        let files = Js.Array2.filter(decodeDirItems(raw), it => testMdExt(it.name))
        let _ = Js.Array2.sortInPlaceWith(files, (a, b) => compareZh(a.name, b.name))
        files
      }
    }
  }
}

let readFile = async (cfg: githubConfig, repoPath: string, safeName: string): fileData => {
  let url = buildContentsUrl(cfg, repoPath, true)
  let res = await fetchGitHubRaw(url, cfg.token, "GET", Js.Nullable.null)
  if !res.ok {
    failWith(`GitHub 读取文件失败 (${Belt.Int.toString(res.status)})`)
  } else {
    switch Js.Nullable.toOption(await readJsonSafe(res)) {
    | None => failWith("GitHub 返回了非 JSON 文件响应")
    | Some(raw) => {
        let fileRec = decodeFileRecord(raw)
        {
          name: safeName,
          path: Belt.Option.getWithDefault(fileRec.path, repoPath),
          size: fileRec.size,
          sha: fileRec.sha,
          content: AdminCrypto.base64ToUtf8(fileRec.content),
        }
      }
    }
  }
}

let lookupExistingSha = async (cfg: githubConfig, repoPath: string): option<string> => {
  let url = buildContentsUrl(cfg, repoPath, true)
  let res = await fetchGitHubRaw(url, cfg.token, "GET", Js.Nullable.null)
  if !res.ok {
    None
  } else {
    switch Js.Nullable.toOption(await readJsonSafe(res)) {
    | None => None
    | Some(raw) => decodeFileRecord(raw).sha
    }
  }
}

let saveFile = async (
  cfg: githubConfig,
  repoPath: string,
  content: string,
  sha: option<string>,
  commitMessage: option<string>,
): saveResult => {
  let targetSha = switch sha {
  | Some(s) if Js.String2.length(s) > 0 => Some(s)
  | _ => await lookupExistingSha(cfg, repoPath)
  }

  let msg = switch commitMessage {
  | Some(m) if Js.String2.length(m) > 0 => m
  | _ => `chore(admin): update ${repoPath}`
  }

  let bodyStr = serializePutBody(
    msg,
    AdminCrypto.utf8ToBase64(content),
    cfg.branch,
    Js.Nullable.fromOption(targetSha),
  )

  let url = buildContentsUrl(cfg, repoPath, false)
  let res = await fetchGitHubRaw(url, cfg.token, "PUT", Js.Nullable.return(bodyStr))
  if !res.ok {
    let errText = await readTextSafe(res)
    let snippet = Js.String2.slice(errText, ~from=0, ~to_=160)
    failWith(`GitHub 提交失败 (${Belt.Int.toString(res.status)}): ${snippet}`)
  } else {
    let commitSha = switch Js.Nullable.toOption(await readJsonSafe(res)) {
    | Some(raw) => decodeCommitSha(raw)
    | None => None
    }
    {
      path: repoPath,
      sha: commitSha,
    }
  }
}

let deleteFile = async (cfg: githubConfig, repoPath: string, sha: option<string>): unit => {
  let targetSha = switch sha {
  | Some(s) if Js.String2.length(s) > 0 => Some(s)
  | _ => await lookupExistingSha(cfg, repoPath)
  }

  switch targetSha {
  | None => failWith("文件不存在或缺少 SHA")
  | Some(s) => {
      let bodyStr = serializeDeleteBody(`chore(admin): delete ${repoPath}`, s, cfg.branch)
      let url = buildContentsUrl(cfg, repoPath, false)
      let res = await fetchGitHubRaw(url, cfg.token, "DELETE", Js.Nullable.return(bodyStr))
      if !res.ok {
        failWith(`GitHub 删除失败 (${Belt.Int.toString(res.status)})`)
      }
    }
  }
}
