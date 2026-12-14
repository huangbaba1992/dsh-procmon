# dsh-procmon · 进程监视 0.6.0

从 DSH 左侧栏进入「进程监视」。支持 macOS，无需安装额外依赖。

## 安装

仓库当前为私有仓库，本机需要能访问它的 GitHub 账号（以后若改为公开仓库，可跳过下面的 `gh auth` 两步）。需要可用的 DeepSeek Harness，并且当前会话能使用 `plugin_manager` 工具（标准、PTC、Creator 预设默认启用）。

先在终端配置 Git 凭据，让 pnpm 能克隆私有仓库：

```bash
gh auth login
gh auth setup-git
```

然后在 DSH 里直接说：

> 用 plugin_manager 的 install_bundle 安装 github:huangbaba1992/dsh-procmon

对应的工具参数是：

```json
{ "action": "install_bundle", "target": "github:huangbaba1992/dsh-procmon" }
```

也可以用本机的 `dsh` 命令行（把 `desktop` 换成你的 profile 名）：

```bash
dsh plugin --profile desktop add github:huangbaba1992/dsh-procmon
```

从本地源码目录安装（开发时）：

```bash
git clone https://github.com/huangbaba1992/dsh-procmon.git
```

然后在 DSH 里说：用 plugin_manager 的 install_bundle 安装 `/绝对路径/dsh-procmon`。

安装完成后，如果左侧栏没有出现「进程监视」，重启 DSH 桌面端或刷新页面。

## 用法

1. 在 DSH 左侧栏点「进程监视」。
2. 看顶部的 CPU、内存和 1 分钟平均负载趋势，在进程表中按 CPU 或内存排序，或按名称、用户名、PID 搜索。
3. 用方向键、Home、End 定位进程，按空格或回车选中，在底部查看所选进程详情。
4. 选中用户进程后可以点「结束进程」；确认框展示完整进程路径，默认聚焦「取消」。请先保存目标应用的工作。

### 面板与操作

- 面板默认每 2 秒刷新一次，可调为 5 秒或 10 秒。页面隐藏或暂停时停止自动请求，仍可手动刷新。
- CPU、内存和 1 分钟平均负载各显示最近 30 次不同快照的趋势。横轴按采样次数等距排列，CPU 和内存纵轴为 0–100%，负载按窗口峰值缩放。历史仅保存在当前面板内存中。
- 点击 CPU 或内存列可按占用量排序，再次点击切换升降序。按名称、用户名、PID 搜索，按用户和系统分类。搜索与排序基于完整采样，默认展示前 200 行，可展开全部。root、daemon 和下划线开头的账号归入系统类。
- 用方向键、Home 和 End 定位进程，按空格或回车选中。底部操作栏显示所选进程详情，选中用户进程后可点「结束进程」。请先保存目标应用的工作。确认框展示完整进程路径，默认聚焦取消，按 Esc 可关闭。筛选隐藏目标或进程身份变化时会清除选中。

## 采样与操作

- Host 按需执行 ps、vm_stat、sysctl 和 os.cpus()，相同采样的并发请求共用一个任务，进程表缓存 1.4 秒、系统指标缓存 0.9 秒。子进程超时 3.5 秒，输出上限 8 MiB。面板不写磁盘。
- GET /api/dsh-procmon/state 返回进程快照和系统指标，sampledAt 是进程快照时间。第一次 CPU 占用为累计估值，后续按相邻采样计算。
- 同源 POST /api/dsh-procmon/kill 需要 pid、name 和 startedAt。主进程、PID ≤ 1 和系统进程受保护。按 PID 单独查询并核对名称和启动时间后仅发送 SIGTERM，约 600 毫秒后复查。启动时间精确到秒，查询和发信号之间仍有极短的竞态窗口。
- 升级后请重新启动 DSH 桌面端，使 Host 和 Client 版本一致。

## 验证

在插件目录运行 `npm test`。Host 测试需要本机 ps 权限，结束测试使用临时子进程。Client 测试在回环地址启动临时模拟服务，覆盖筛选、排序、趋势、刷新间隔和确认流程。
