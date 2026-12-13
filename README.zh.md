# dsh-proxy-settings

给 DeepSeek Harness 的下载用一个 HTTP 代理设置。

[English](README.md) | 中文

需要 DeepSeek Harness 0.3.x（`engines.dsh` 为 `^0.3.0-rc.1`），已在 DSH 0.3.0-rc.1 上验证。

## 功能

- **设置 → 网络代理** 页面：开启代理、填入地址（例如 `http://127.0.0.1:7897`）、选择范围、保存 ——
  立即生效，无需重启。
- **插件下载自动走代理**：安装和更新插件由 pnpm、git 子进程完成，它们会继承本插件发布的代理环境。
- **两种范围**：`仅插件下载`（默认）让安装/更新走代理、DSH 自身请求保持直连；`DSH 全部请求` 另外挂载
  DSH 自带的 `@deepseek-ai/dsh-http-proxy` 策略，让插件市场、模型请求和网页请求也走代理。
- **如实的状态**：页面显示实际生效情况 —— 插件下载、DSH 请求、所用引擎，以及代理引擎给出的诊断。
- **测试连接**：检查代理（端口可连接，或经 dispatcher 真正请求 registry）并报告结果与耗时。
- **智能体工具** `proxy_settings`（`get` / `set` / `off` / `test`）让智能体读取和修改同一项设置；
  被委派的子代理不能修改它。
- **Windows 默认安全**：默认范围下每个子进程只看到每个代理变量的一种拼写，因此像 PowerShell
  `Start-Process` 这类会构造大小写不敏感环境字典的脚本仍能正常工作。

## 安装

**通过“发现”（推荐）**：在 DSH 打开 **插件 → 发现 → 添加索引源**，加入

```
https://cdn.jsdelivr.net/gh/ChengjieLi28/dsh-proxy-settings@main/index.json
```

然后安装列出的版本。

**通过 release 压缩包**：从 [Releases](https://github.com/ChengjieLi28/dsh-proxy-settings/releases)
下载 `dsh-proxy-settings-<version>.tgz`，用 `SHA256SUMS.txt` 校验后安装文件：

```sh
dsh plugin --profile <profile> add ./dsh-proxy-settings-<version>.tgz
```

**通过 Git 仓库**：

```sh
dsh plugin --profile <profile> add github:ChengjieLi28/dsh-proxy-settings
```

## 使用

1. 从侧栏打开 **设置**。
2. 选择 **网络代理**。
3. 开启 **使用代理**，填入地址（例如 `http://127.0.0.1:7897`），选择范围，点击 **保存**。

修改立即生效，无需重启。页面底部显示设置保存位置；**测试连接** 会报告代理当前是否可用。

## 范围

| 范围 | 安装/更新插件 | 插件市场、模型请求、网页请求 | 说明 |
|---|---|---|---|
| **仅插件下载**（默认） | 走代理 | 直连 | Windows 上最稳：子进程每个变量只有一种拼写 |
| **DSH 全部请求** | 走代理 | 走代理 | Windows 下子进程会同时收到每个代理变量的两种大小写，像 PowerShell `Start-Process` 这类脚本可能报错 |

本机地址 —— `localhost`、`127.0.0.1`、`::1` 以及整个回环网段 —— 在两种范围下都始终直连。用户填写的
直连列表会与启动环境里的 `NO_PROXY` 合并。

## 智能体工具

`proxy_settings` 把同一项设置开放给智能体：

| 动作 | 作用 |
|---|---|
| `get` | 报告已保存的代理、范围以及当前实际生效情况 |
| `set` | 为某个地址启用代理（可带 `scope`、`noProxy`） |
| `off` | 关闭代理 |
| `test` | 探测代理或经代理访问 registry |

工具输出会对凭据脱敏。修改代理是所有者决定：被委派的子代理不能修改或关闭它。

## 实现方式

安装和更新插件由 pnpm、git 子进程完成，DSH 以“清洗过”的环境启动它们。在 **仅插件下载** 范围下，本插件
在该环境里写入 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY`（单种拼写、合并回环直连）和
`NODE_USE_ENV_PROXY`，于是这些安装器走代理，而 DSH 自身的请求路由保持不变。

在 **DSH 全部请求** 范围下，还会把自带的 `@deepseek-ai/dsh-http-proxy` 策略安装为进程级 dispatcher，
让所有 `fetch()` 调用方 —— 插件市场、插件详情、模型请求、网页请求 —— 也走代理。卸载插件或关闭代理会恢复
之前的路由。

## 限制

- 只支持 `http://` 和 `https://` 代理地址。SOCKS 或 PAC 地址会在状态卡里报告，而不是被静默忽略，因为
  DSH 无法使用它。
- 只填 `host:port` 会按 `http://` 代理处理；保存的地址会经 URL 解析器归一化（末尾会补 `/`）。
- 需要认证的代理把账号密码写在地址里。地址以明文保存在 `network-proxy.json`（POSIX 下 mode `600`；
  Windows 下继承用户配置目录的 ACL），设置页会完整显示，智能体的 `proxy_settings` 工具也能看到（输出已脱敏）。
  DSH 启动的任何程序都能读到环境变量，因此在意的话请使用无需密码的代理入口。
- 做 TLS 中间人解密的代理需要在进程启动前配置证书（`NODE_EXTRA_CA_CERTS`），本插件不设置它。
- 在 **仅插件下载** 范围下 DSH 自身请求保持直连，若直连出口被墙，插件市场可能很慢或打不开；此时请选
  **DSH 全部请求**。
- 设置在生效之前已经启动的子进程会保持它启动时的路由。
- 如果 `network-proxy.json` 无法读取或含有非法地址，代理会保持关闭，状态卡会说明原因；保存有效设置后警告消失。
- DSH 走自己 HTTP 客户端（而非 `fetch`）的请求（使用遥测）仍然直连；DSH 不依赖它。

## 存储

`network-proxy.json`，位于 DSH 主目录（默认 `~/.dsh`）。删除该文件即可恢复为全新、关闭的设置。

## 开发

```sh
node --check plugin.js
node --check client.js
npm run check          # 结构校验：清单、patch、locale、图标、索引
npm run market:index   # 为当前 commit 重写 index.json（发布 workflow 会自动执行）
```

发布 workflow（`.github/workflows/release.yml`）在推送 `v*` 标签时运行：校验标签与 `package.json`
版本一致、执行仓库校验、打包可安装压缩包并生成 `SHA256SUMS.txt`、创建 GitHub Release，然后从发布提交刷新
`index.json` 并清理 jsDelivr 缓存。

## 许可证

MIT
