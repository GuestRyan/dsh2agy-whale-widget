# 素材来源与许可范围（PROVENANCE）

本项目（**小江挂件** / `dsh2agy-whale-widget`，`V0.3.4.3`，上游基线 `0.4.3`）的**源代码**遵循 MIT 协议（见 [`LICENSE`](LICENSE)），原始上游归属与适配变更详见 [`NOTICE.md`](NOTICE.md)。`assets/` 目录下的**美术与音频素材**（图片、动图、音效与图标）**不在 MIT 协议覆盖范围内**，均按以下声明「原样提供（as-is, no sublicense）」。

## 一、许可范围

| 范围 | 许可 |
| :--- | :--- |
| `lib/*.mjs`、`sidecars/**`、`dist/*.mjs`、`dist/whale-app.html`、`assets/whale-widget-core.js`、配置与文档 | **MIT**（见 [`LICENSE`](LICENSE)，保留 `Copyright (c) 2026 MeteorNOX` 与 `Copyright (c) 2026 GuestRyan`） |
| `assets/icon.png`（插件列表图标） | **自定义 / 第三方用户素材（不适用 MIT）**：基于 `assets/skins/default.png` 缩放生成（256×256 RGBA PNG，已剥离元数据），许可与公开分发范围同 `assets/skins/default.png`。 |
| `assets/media/**` 与 `assets/skins/whale_classic.png` | **不适用 MIT（as-is, no sublicense）**：继承自上游 `MeteorNOX/DeepSeek-Balance-Whale-Widget`（v0.4.3）内置资源（AI 工具生成、设计工具导出或内置音效与动图），仅用于运行本插件，不授予再许可，也不声明为原创作品。 |
| `assets/skins/default.png`（`默认` 皮肤，原 `jwc` 角色）、`assets/skins/yo.png`（`yo` 候选皮肤）及二者五帧差分图 `<角色ID>_<帧>.png` | **自定义 / 第三方用户素材（不适用 MIT）**：`默认` 与 `yo` 支持待机/思考吃大米/确认等待/戳一下/完成呲牙笑五帧联动（帧名 `idle`/`eat`/`wait`/`xd`/`grin`），详见第三节公开分发提示。 |

## 二、逐项来源

| 文件 | 来源与说明 |
| :--- | :--- |
| `assets/whale-widget-core.js` | 移植自上游 `MeteorNOX/DeepSeek-Balance-Whale-Widget`（v0.4.3）`assets/whale-widget.js`（MIT 源码）。 |
| `assets/skins/whale_classic.png` | 上游经典小鲸鱼本体图像（原样提供，已剥离元数据）。 |
| `assets/icon.png` | 基于 `assets/skins/default.png`（`默认` 皮肤，原 `jwc` 角色）以 `LANCZOS` 缩放为 256×256 RGBA PNG 生成，已剥离全部元数据。 |
| `assets/media/rua.gif`、`bubble-petpet.gif`、`bubble-money1.gif` | 上游内置动图与气泡配图（原样提供）。 |
| `assets/media/D1.mp3`、`D2.mp3`、`Ya1.mp3`、`Ya2.mp3` | 上游内置 `音效1` 与 `小黄鸭` 按压/松开音效（原样提供）。 |
| `assets/skins/default.png`、`assets/skins/yo.png`、`assets/skins/roles.json` | 预置 `默认` 皮肤（原 `jwc` 角色图像）、`yo` 候选皮肤及内置皮肤索引表；`默认` 与 `yo` 各含五帧差分图 `<角色ID>_<帧>.png`（待机 `idle`、`eat` 吃大米、`wait` 鼓嘴、`xd` 戳一下、`grin` 呲牙笑，参考 antigravity-observer 行为），缺图或无差分皮肤时无感回退到各角色默认主图。 |

## 三、公开发布前版权提示（重要）

> [!WARNING]
> **关于 `assets/skins/default.png`（`默认` 皮肤，原 `jwc` 角色）的公开分发提示**
>
> `assets/skins/default.png` 为预置自定义角色皮肤图像，不属于上游 MIT 代码，也不在原样内置小鲸鱼素材集合中。**在将本插件或压缩包公开发布到 GitHub、插件市场或任何公共仓库前，请务必确认您对该图像拥有合法著作权或公开再分发授权；如无法确认权利归属，请先将 `assets/skins/whale_classic.png` 恢复为 `assets/skins/default.png` 并更新 `assets/skins/roles.json` 后再公开分发。**

## 四、权利主张（Takedown）

如果您认为 `assets/` 中的任何素材侵犯了您的合法权利，请提交 Issue 或联系仓库维护者，说明**文件名**与**权属依据**，核实后将立即移除或替换。
