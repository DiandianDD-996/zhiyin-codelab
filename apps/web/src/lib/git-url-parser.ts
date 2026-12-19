export interface ParsedGitUrl {
  provider: "github" | "gitee";
  owner: string;
  name: string;
  ref: string;
}

/**
 * 解析常见 GitHub / Gitee 仓库链接或 owner/repo 简写：
 * - https://github.com/alice/todo-app
 * - https://github.com/alice/todo-app.git
 * - https://github.com/alice/todo-app/tree/feat-filter
 * - https://gitee.com/alice/todo-app/commit/abc1234
 * - git@github.com:alice/todo-app.git
 * - alice/todo-app (使用 fallbackProvider)
 */
export function parseGitRepositoryInput(
  raw: string,
  fallbackProvider: "github" | "gitee" = "gitee",
): ParsedGitUrl | null {
  const text = raw.trim();
  if (!text) return null;

  // SSH 形式：git@github.com:owner/repo.git
  const ssh = /^git@(github|gitee)\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(text);
  if (ssh) {
    return {
      provider: ssh[1].toLowerCase() as "github" | "gitee",
      owner: ssh[2],
      name: ssh[3],
      ref: "main",
    };
  }

  // HTTP(S) URL 形式
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      const host = url.hostname.toLowerCase();
      const provider: "github" | "gitee" | null =
        host === "github.com" || host === "www.github.com"
          ? "github"
          : host === "gitee.com" || host === "www.gitee.com"
            ? "gitee"
            : null;
      if (!provider) return null;
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments.length < 2) return null;
      const owner = segments[0];
      const name = segments[1].replace(/\.git$/i, "");
      let ref = "main";
      if ((segments[2] === "tree" || segments[2] === "commit" || segments[2] === "releases") && segments[3]) {
        ref = segments.slice(3).join("/");
      }
      if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(name)) {
        return null;
      }
      return { provider, owner, name, ref };
    } catch {
      return null;
    }
  }

  // 简写 owner/repo[@ref]
  const short = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})(?:@([^\s]{1,120}))?$/.exec(text);
  if (short) {
    return {
      provider: fallbackProvider,
      owner: short[1],
      name: short[2].replace(/\.git$/i, ""),
      ref: short[3] || "main",
    };
  }

  return null;
}
