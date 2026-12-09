# Web-DOOM HD · 奶蛙军团复古高清复刻版

> **大学网页前端实践作业**（非商用、非公开运营）  
> 基于纯前端开源 WebGL 引擎 [`spipu/doom-js`](https://github.com/spipu/doom-js)（MIT License）深度二次开发与前端工程化重构，实现 **PC / 手机 PE 双端自适应交互**、**WebGL 实时高清画质管线与经典/高清一键对比**、**全中文战术 HUD**、**30 帧 1993 复古像素风奶蛙魔改敌人动画**、**自定义阴森无缝循环 BGM 与 3D 空间怪物语音**。

---

## 一、快速试玩

### 1. 在线公网试玩（HTTPS · 电脑 / 手机扫码直玩）
- **在线地址**（腾讯云 EdgeOne 国内直连 HTTPS）：https://temp-h7wyelv0-hyzbjgir.edgeone.run?eo_token=de508ac8b9b8d95d51ee45383129670c&eo_time=1796802741
- **手机扫码试玩**：打开下方二维码图片 `demo-qrcode.png`，支持 4G/5G 流量直接横屏开玩（建议关闭竖屏锁定或横持手机）。

![在线试玩二维码](./demo-qrcode.png)

### 2. 本地一键启动（离线无网也能玩）
项目采用纯前端零构建架构，解压后双击对应系统脚本即可在 3 秒内自动启动本地静态服务并打开浏览器（默认 `http://localhost:8080/`）：

- **Windows**：双击根目录 [`start-win.bat`](./start-win.bat)
- **macOS / Linux**：双击或终端运行根目录 [`start-mac.command`](./start-mac.command)（若 macOS 首次提示权限，在终端执行 `chmod +x start-mac.command` 后再双击）

---

## 二、核心亮点与改造清单

| 模块 | 实现亮点 |
| :--- | :--- |
| **零配置即开即玩** | 内置官方合法免费的 Shareware v1.9 关卡包 `website/wad/doom1.wad`（第一章 E1M1–E1M9），首次访问自动载入 IndexedDB；首页同时保留自定义 `.wad` 文件上传入口，可无缝游玩完整版或开源 Freedoom。 |
| **PC / PE 双端统一输入** | 封装独立 `InputManager` + `TouchController`：PC 支持 `WASD` + Pointer Lock 鼠标瞄准 + `E`/空格交互 + `1–7`/滚轮切枪；PE 端支持 `Touch.identifier` 隔离的多点触控（左动态摇杆 + 右划屏转向 + 右下悬浮开火/交互/切枪/跳跃键）、安全区适配（`env(safe-area-inset-*)`）、防误触锁定与竖屏引导。 |
| **WebGL 高清渲染管线** | 实时 2× 边缘锐化超分（Scale2x/xBR-lite，拒绝发糊线性拉伸）、`EXT_texture_filter_anisotropic` 各向异性过滤、开火枪口暖色动态点光源、Bloom 泛光、暗角、受伤红闪与 CRT 复古扫描线滤镜；游戏内顶部支持 **【高清增强 / 经典画质】一键实时对比**，移动端自动开启 DPR ≤ 1.5× 等性能保护阀。 |
| **30 帧奶蛙魔改敌人系统** | 覆盖第一章全部 5 种核心怪物（`POSS` 呆滞新兵蛙、`SPOS` 狂笑霰弹教官蛙、`TROO` 烈焰哪吒蛙、`SARG` 四足粉红咬人蛙、`BOSS` 狐面妖王蛙），每只均配齐 `walk1 / walk2 / attack / pain / dying / dead` **6 帧复古 1993 像素动画**（共 30 帧），保留真实趴地尸体高度比例，且可在设置中一键切回 1993 原版怪物。 |
| **全中文 UI & 沉浸音频** | 全量 307 条简体中文界面汉化 + 现代战术着陆页；接入自制节拍无缝循环阴森 BGM，以及 7 段 3D 空间定位 + 体型变调 + 防叠音限流的自定义奶蛙笑声与语音音效。 |

---

## 三、自定义扩展指南

- **替换敌人形象**：修改 [`website/custom-assets/enemies/enemies.json`](./website/custom-assets/enemies/enemies.json)，支持“仅放 1 张透明 PNG 自动补全程序化动效”和“完整多帧精灵动画”两种模式，详见 [`website/custom-assets/enemies/README.md`](./website/custom-assets/enemies/README.md)。
- **替换场景贴图**：在 `website/custom-assets/textures/textures.json` 中映射贴图名到自定义 PNG 即可局部覆盖原版材质。
- **替换 BGM / 怪物音效**：直接覆盖 `website/custom-assets/audio/custom-bgm.mp3` 或 `website/custom-assets/audio/sfx/` 下对应音频文件，在设置面板可随时一键切换原版/自定义。

---

## 四、开源致谢与工作边界

- **开源复用部分**：底层 DOOM 仿真循环、WAD 二进制解析、碰撞物理、OPL MIDI 合成器与基础 3D 渲染框架复用自 [`spipu/doom-js`](https://github.com/spipu/doom-js)（遵循 [`LICENSE.md`](./LICENSE.md) MIT 协议）；默认关卡数据使用 id Software 公开免费发行的 DOOM Shareware v1.9 WAD；二次创作敌人形象灵感参考开源社区素材库 `Orliss/nailong`。
- **个人前端重构与共创部分**：双端统一输入抽象层与移动端多点触控控制器、WebGL 实时边缘锐化与动态光影管线、多帧自定义敌人替换与运行时轻量挂载机制（修复战斗中重跑全图碰撞重建卡死）、全量中文化与现代响应式 HUD、阴森无缝循环 BGM 与 3D 空间怪物语音管线、跨平台一键启动脚本与公网静态部署工程化。

---

## 五、目录结构速览

```text
.
├── start-win.bat                  # Windows 一键本地启动脚本
├── start-mac.command              # macOS/Linux 一键本地启动脚本
├── README.md                      # 项目说明文档
├── PRD.md                         # 产品需求文档
├── DESIGN_STYLE.md                # 视觉与交互共创指南
├── 《前端实践作业报告草稿.md》       # 课程前端实践作业报告
├── demo-qrcode.png                # 公网在线试玩二维码
├── docs/screenshots/              # 迭代历程与画质/角色对比实拍图
├── bench/                         # 引擎静态校验套件（node bench/run.js --suite static）
└── website/                       # 纯静态可部署站点根目录
    ├── index.html
    ├── wad/doom1.wad              # 内置官方免费第一章关卡包
    ├── custom-assets/             # 自定义敌人(30帧)、贴图钩子、BGM 与怪物音效
    ├── css/                       # 样式与响应式战术 HUD
    └── js/                        # 引擎源码、双端输入、HD 渲染管线与自定义魔改模块
```
