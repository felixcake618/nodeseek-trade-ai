# Nodeseek交易助手

在 [NodeSeek](https://www.nodeseek.com/) 交易帖里，一键查看报价、续费、剩余价值、溢折价和过户条件。支持出售、求购、租赁、置换、多商品及打包交易。

**[油叉安装](https://greasyfork.org/zh-CN/scripts/610644)** · **[GitHub 安装](https://raw.githubusercontent.com/felixcake618/nodeseek-trade-ai/main/nodeseek-trade-ai.user.js)** · [数据与隐私](#数据与隐私) · [更新记录](./CHANGELOG.md) · [反馈问题](https://github.com/felixcake618/nodeseek-trade-ai/issues)

![日本 VPS 出售示例，报价 ¥300，剩余价值 ¥321.32，折价 ¥21.32。卡片同时展示年付价格、中介费、线路、IP 风险、解锁平台与过户方式](./docs/example.png)

需要 Tampermonkey 和自己的 **AI API Key**，无需部署后端或单独申请搜索 Key。打开帖子不会调用 AI。点击分析后，脚本会将帖子内容和默认启用的截图、楼主回复等发送给所选服务商。测试连接和分析都可能产生 API 费用。

## 安装与首次使用

1. 安装 [Tampermonkey](https://www.tampermonkey.net/)，按浏览器提示启用用户脚本。
2. 从上方任选一个渠道安装，在篡改猴中确认安装。如果只看到源码，可新建脚本，用[完整源码](./nodeseek-trade-ai.user.js)替换模板后保存。旧版用户请在脚本管理器中更新已有脚本，避免因更名或切换安装渠道而重复安装。
3. 刷新 NodeSeek 页面，打开篡改猴菜单中的 **插件设置**。选择服务商，核对 API 地址和模型，再输入该服务商的 Key。
4. 点击 **测试连接**。自定义网关首次连接时，如篡改猴弹出授权窗口，请核对网关域名，确认可信后选择 **总是允许此域名**。成功后点击 **保存**。测试只发送简短文本，不发送帖子、图片或搜索工具。图片能力需在含图帖子上单独验证。
5. 打开交易帖，点击右侧 **AI分析** 生成卡片。如果没看到按钮，可从篡改猴菜单选择 **解析当前帖子**。计算过程可在 **分析历史与明细** 中查看。

### 选择服务商和模型

| 服务商 | API Base URL | 脚本预设模型 |
| --- | --- | --- |
| [DeepSeek 官方](https://api-docs.deepseek.com/zh-cn/) | `https://api.deepseek.com` | `deepseek-flash` |
| [OpenAI 官方](https://developers.openai.com/api/docs/models/gpt-4.1-mini) | `https://api.openai.com/v1` | `gpt-4.1-mini` |
| [OpenRouter](https://openrouter.ai/docs/quickstart) | `https://openrouter.ai/api/v1` | `openai/gpt-4.1-mini` |
| 自定义网关 | 例如 `https://relay.example.com/v1` | 由网关提供 |

默认选用 DeepSeek。模型可用性和价格以服务商及账号权限为准。纯文本模型请关闭「读取主楼截图」。

自定义网关需兼容 Chat Completions。请使用可信的 HTTPS 地址，可填写以 `/v1` 结尾的地址或完整的 `/chat/completions` 路径。请勿把 Key 写在 URL 中。更换请求地址后需重新填写匹配的 Key。

<details>
<summary>查看默认设置截图</summary>

![首次打开设置时的默认选项](./docs/settings.png)

</details>

### 自定义域名被拒绝时

如果点了「拒绝一次」或错过弹窗，可重新点击 **测试连接**。若曾永久拒绝该域名，请在篡改猴管理面板中打开本脚本的 **设置 → XHR 安全**，撤销对该域名的拒绝后再试。已授权的域名通常不会重复弹窗。

脚本保留常用域名声明，同时使用 [`@connect *`](https://www.tampermonkey.net/documentation.php?q=connect) 让篡改猴可以询问其他域名的访问权限。该声明对整个脚本生效，读取帖子中的外部图片时也会自动弹出域名申请；若错过弹窗或不想授权该图床，可点击提示栏的 **授权重试** 重新申请，或点击 **跳过图片** 仅解析正文与报告。请只授权你信任的域名，无需选择「总是允许全部域名」。

### 可选联网补全

新安装默认关闭。仅当自定义网关同时支持模型工具调用和 `/v1/search/web-search` 接口时开启。脚本分别检查硬件配置和线路信息，缺项时才提供工具。只有 IP 解锁报告的帖子仍可查询线路。模型按需发起查询，可能增加耗时和费用。三个内置服务商直连均跳过该工具。社区机型库、测评报告、汇率和图片读取独立于此开关。

### 机型与线路来源

TQ 按 IPv4、IPv4 大包、IPv6 和 UDP 分段，汇总三网线路分布与延迟范围。双栈 UDP 表分开读取 IPv4 和 IPv6。NQ 按硬件、IP 质量和网络测试分配摘要篇幅，优先保留解锁状态和回程记录。线路默认优先概括 IPv4 常规回程，不跨协议拼接实测证据。

单机出售或出租帖只附一份 NQ 时，脚本在本地读取 Fio 的 Q1 吞吐量。顺序读、写均不超过 60 MB/s 且 4K 随机读、写均不超过 10 MB/s 时，坑点栏标红「钻石盘」。其余顺序读、写均不超过 100 MB/s 的样本标黄「硬盘性能偏低」。两种提示都附顺序读写速度。

这些阈值仅供参考，反映测试当时的表现。遇到 HDD 或存储型套餐、多台机器、多块硬盘、多份 NQ 或测试数据不完整时，脚本跳过本地判定。旧卡片沿用缓存，升级后手动点击「重新分析」可更新结果，可能产生正常的 AI 请求费用。

社区机型库按型号、地区、续费金额与周期、硬件信息筛选，最多提交 4 条记录。分析缓存中的 `catalogStats` 记录厂商过滤、去重后的候选数和最终提交数，未执行查询时为空。没有可靠匹配时留空。型号中的网络名称可作参考，机型库不提供实际延迟、丢包、IP 风险或解锁结论。

| 线路标记 | 含义 |
| --- | --- |
| 实测 | 单机帖的 NQ 或 TQ 报告有匹配的路由记录。「实测仅」列出由同一报告支持的线路标签，其余路径和绕路判断仍需核实。报告反映测试当时的路径，无法证明报告属于在售机器。 |
| 官方 | 根据厂商和产品系列匹配的标称网络，实际路径可能变化。 |
| 卖家称 | 原帖有对应线路说明，缺少独立测评佐证。 |
| 参考 | 截图、机型库、联网资料或无法逐机核验的线路。多机帖和旧缓存不会仅凭报告徽章标为实测。 |

系列词典参考 [DMIT 网络说明](https://www.dmit.io/pages/cloud-instance)、[VMISS 套餐分类](https://app.vmiss.com/store/jp-tokyo-tri?language=chinese)、[HostDare 洛杉矶](https://bill.hostdare.com/announcements/page/3/view/older)及[日本套餐](https://bill.hostdare.com/store/premium-japan-kvm-vps)、[搬瓦工网络说明](https://bandwagonhost.com/cn2gia-vps.php)。词典随脚本更新，不向这些站点额外发起请求。

## 如何阅读卡片

- **报价与余额**　明确的成交价、改价和总价优先。续费、标称残值、实际余额、额外 Push 费用和中介费分别处理。免费赠送和未明盘分别显示。按流量计价时保留原始费率。批发库存与起批数量分开核对，避免把全部库存计入单笔合计。求购预算与目标溢价分开。
- **估算与租赁**　按残值与溢折价推算的金额标为“估算总价”。截图日期、汇率和账期可能造成差异，请核对原帖明盘。含手续费的总支出按扣费后的机器价计算溢价。租金按周期展示，单独出租不推算整机溢价。
- **周期与残值**　到期后新费率不用于本期估值。月付、季付、半年付和年付从到期日分别回推 1、3、6、12 个月，短月取月末，完整预付期单独累计。仅有剩余天数时分别按 30、90、180、365 天估算。明确约定固定天数的套餐按约定天数计算。按量扣费（PAYG）区分余额与可用天数，含续费交付和未付账单单独处理。
- **过户与风险**　「NS邮箱Push」指论坛邮箱转移，与商家官方 Push、邮箱转让和改邮分开显示。普通 Push 只出现在过户栏。若识别到后台与卖家给出的到期日冲突，卡片会列出两个日期，暂停该机残值估算。
- **多机与来源**　同一批机器可单卖或打包时，能逐台匹配的报价会合并展示配置，方便比较单买合计和打包价。卡片结合正文、截图、首页楼主回复，以及帖内 NodeQuality、TcpQuality 和 Check.Place 报告。参考续费不参与确定性残值计算。
- **线路、IP 与解锁**　「线路」展示标准化回程级别与关键标签（仅经报告核验的优化线标蓝，普通直连中性展示）；「IP」按独立语义色展示地址类型（如 `仅IPv6`、`NAT`、`双栈`）、属性（`原生IP`、`家宽`、`广播IP`）与风险评级；「解锁」仅在有实测或明确说明时列出核心平台（如 `NF/GPT/TT/YT` 或 `全解锁`），无证据自动隐藏。旧卡片缺少报告时，点击「重新分析」可重新读取报告并调用 AI。求购帖里的「买家要求」表示期望条件。
- **缓存**　再次打开有缓存的帖子时，卡片默认折叠为一行核心摘要（含交易类型、溢折价、机型与总价）。点击摘要条或右侧箭头即可展开，不会重复调用 AI。楼主新增回复后，如需纳入补充内容，点击刷新图标「重新分析」，这会再次请求 AI，可能产生费用。汇率缓存 12 小时，社区机型库缓存 24 小时。

## 数据与隐私

分析前请检查帖子是否含联系方式、订单号、IP 地址或其他不宜发送的内容。可单独关闭截图、楼主回复、报告和机型库。文字和图片可能保留原始信息。第三方如何存储、处理数据取决于其服务条款。

| 去向 | 发送的数据及用途 |
| --- | --- |
| 选定的 AI 服务商或网关 | API Key 用于认证。分析时发送标题、正文、帖子上下文，以及启用的截图、回复、报告摘要和机型库参考。图片默认本地缩放后发送，外链模式直接发送图片 URL |
| 自定义搜索网关 | 启用且发生调用时，使用同一网关的 Key 提交模型生成的查询词 |
| `nsit-machine-catalog.ruoqianfengshao.workers.dev` | 查询从帖子中提取的厂商、机型等关键词 |
| `nodequality.com`、`nodequality.org`、`tcpquality.org`、`tcpquality.ibsgss.uk`、`report.check.place` | 访问帖内报告链接。读取 NQ 时可能短暂打开后台标签页 |
| `open.er-api.com`、`cdn.jsdelivr.net` | 获取公开汇率 |
| NodeSeek 和图片来源 | 访问主楼图片链接，图片下载请求可能带 NodeSeek 来源信息 |

内置 API 域名为 `api.deepseek.com`、`api.openai.com`、`openrouter.ai`。脚本声明的站点及图片域名包括 `nodeseek.com`、`cdn.nodeseek.com`、`img.nodeseek.com`、`nodeimage.com`、`cdn.nodeimage.com`、`image.dooo.ng`、`s1.imagehub.cc`、`111666.best`、`i.111666.best`、`s2.loli.net`、`i.imgur.com`、`p.sda1.dev`、`postimg.cc`、`files.catbox.moe`、`img.picui.cn`、`tc.z.wiki` 和 `i.ibb.co`。实际请求取决于帖子和设置。

配置、Key、分析历史和缓存由脚本管理器在本地保存。已保存的 Key 不回填到设置框。在设置中点击「清除」后保存可移除 Key。「清除缓存与刷新汇率」清理各项缓存，分析历史可在历史页单独清除。分享问题截图时请隐藏敏感信息。

## 开发与许可

使用近期 Node.js 运行测试，无需安装 npm 依赖。

```sh
node --check nodeseek-trade-ai.user.js
node --test tests/trade-analyzer.test.mjs
```

项目采用 [MIT 许可证](./LICENSE)。如遇解析错误，欢迎在 [Issues](https://github.com/felixcake618/nodeseek-trade-ai/issues) 提供脚本版本、模型名称、脱敏后的原文片段、实际结果和预期结果。请勿提交 Key 或完整请求日志。

AI 可能误读图片、价格和交易条件。请在付款前核对原帖、账单、过户规则和卖家身份。脚本不提供担保，与 NodeSeek 官方无隶属关系。
