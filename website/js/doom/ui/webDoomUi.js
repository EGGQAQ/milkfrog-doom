/**
 * Web-DOOM HD Modern Tactical UI Coordinator:
 *   1. Chinese Landing Screen (one-click Start Game + AudioContext unlock,
 *      quick difficulty/mode/quality selectors, PC/PE controls guide,
 *      settings & full WAD manager entry).
 *   2. In-game Tactical Top Bar (eye-catching [高清增强 / 经典像素] toggle
 *      with brief toast banner + Pause button).
 *   3. Mobile Portrait Guidance Overlay with emergency "仍要竖屏预览" override.
 */
class WebDoomUi {
    constructor() {
        if (WebDoomUi._instance) {
            return WebDoomUi._instance;
        }
        WebDoomUi._instance = this;

        this._navigator        = null;
        this._landingEl        = null;
        this._topbarEl         = null;
        this._qualityBtnEl     = null;
        this._toastEl          = null;
        this._toastTimer       = null;
        this._portraitGuardEl  = null;
        this._fxLayerEl        = null;
        this._damageFlashEl    = null;
        this._damageTimer      = null;
        this._selectedSkill    = MenuNavigator.DEFAULT_SKILL;
        this._launching        = false;

        this._installPortraitGuard();
        this._installPostFxLayer();
    }

    static getInstance() {
        return new WebDoomUi();
    }

    bindNavigator(navigator) {
        this._navigator = navigator;
        return this;
    }

    /**
     * Shows the modern Chinese landing screen over the preloaded default WAD.
     * Falls back cleanly to the native WAD list if no WAD is stored.
     */
    async showLanding() {
        this.hideInGameBar();
        if (this._navigator === null) {
            return;
        }
        const wads = await this._navigator.getRegistry().getList();
        if (wads.length === 0) {
            this._navigator.showWadList();
            return;
        }
        this._renderLanding(wads[0], wads.length);
    }

    hideLanding() {
        if (this._landingEl !== null) {
            this._landingEl.remove();
            this._landingEl = null;
        }
    }

    /**
     * Mounts the compact top tactical bar (HD/Classic toggle + Pause) over an active level.
     */
    showInGameBar() {
        this.hideInGameBar();
        const bar = document.createElement('div');
        bar.className = 'wdoom-hud-topbar wdoom-hud-interactive';

        const qualityBtn = document.createElement('button');
        qualityBtn.type = 'button';
        qualityBtn.className = 'wdoom-hud-pill wdoom-hud-interactive';
        qualityBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._onToggleQuality();
        });
        qualityBtn.addEventListener('touchend', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this._onToggleQuality();
        });

        const pauseBtn = document.createElement('button');
        pauseBtn.type = 'button';
        pauseBtn.className = 'wdoom-hud-pill wdoom-hud-pill-pause wdoom-hud-interactive';
        pauseBtn.innerHTML = '<span>II</span><span>暂停</span>';
        const triggerPause = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (typeof InputManager !== 'undefined') {
                InputManager.getInstance().requestPause();
            }
        };
        pauseBtn.addEventListener('click', triggerPause);
        pauseBtn.addEventListener('touchend', triggerPause);

        bar.appendChild(qualityBtn);
        bar.appendChild(pauseBtn);
        document.body.appendChild(bar);

        this._topbarEl     = bar;
        this._qualityBtnEl = qualityBtn;
        this.refreshQualityButton();
    }

    hideInGameBar() {
        if (this._topbarEl !== null) {
            this._topbarEl.remove();
            this._topbarEl     = null;
            this._qualityBtnEl = null;
        }
        this.syncPostEffects(false, false);
    }

    setInGameBarVisible(visible) {
        if (this._topbarEl !== null) {
            this._topbarEl.style.display = ((visible) ? 'flex' : 'none');
        }
    }

    refreshQualityButton() {
        if (this._qualityBtnEl === null) {
            return;
        }
        const isHd = doomSettings.isHdQuality();
        this._qualityBtnEl.classList.toggle('is-hd', isHd);
        this._qualityBtnEl.classList.toggle('is-classic', !isHd);
        this._qualityBtnEl.innerHTML = '<span class="wdoom-pill-dot"></span><span>'
            + (isHd ? '高清增强' : '经典画质') + '</span>';
    }

    showToast(text) {
        if (this._toastEl === null) {
            this._toastEl = document.createElement('div');
            this._toastEl.className = 'wdoom-toast';
            document.body.appendChild(this._toastEl);
        }
        this._toastEl.textContent = text;
        this._toastEl.classList.add('is-visible');
        if (this._toastTimer !== null) {
            clearTimeout(this._toastTimer);
        }
        this._toastTimer = setTimeout(() => {
            if (this._toastEl !== null) {
                this._toastEl.classList.remove('is-visible');
            }
        }, 1800);
    }

    syncPostEffects(vignetteOn, crtOn) {
        if (this._fxLayerEl === null) {
            return;
        }
        this._fxLayerEl.classList.toggle('has-vignette', vignetteOn === true);
        this._fxLayerEl.classList.toggle('has-crt', crtOn === true);
    }

    triggerDamageFlash(intensity = 0.65) {
        if (this._damageFlashEl === null) {
            return;
        }
        this._damageFlashEl.style.opacity = String(Math.max(0.25, Math.min(0.85, intensity)));
        if (this._damageTimer !== null) {
            clearTimeout(this._damageTimer);
        }
        this._damageTimer = setTimeout(() => {
            if (this._damageFlashEl !== null) {
                this._damageFlashEl.style.opacity = '0';
            }
        }, 160);
    }

    // --- Internal ---

    _onToggleQuality() {
        const next = doomSettings.toggleQualityMode();
        this.refreshQualityButton();
        this.showToast(next === DoomSettings.QUALITY_HD
            ? '已切换：HD 高清增强（2x超分 · 各向异性 · 动态光影）'
            : '已切换：1993 经典像素画质');
    }

    _renderLanding(primaryWad, wadCount) {
        this.hideLanding();
        this._launching = false;

        const root = document.createElement('div');
        root.className = 'wdoom-landing';

        const card = document.createElement('div');
        card.className = 'wdoom-landing-card';
        root.appendChild(card);

        // Left: Brand + Primary Start CTA + Quick Config + Secondary Nav
        const main = document.createElement('div');
        main.className = 'wdoom-landing-main';

        const currentDevice  = doomSettings.get('controls.device') || DoomSettings.DEVICE_AUTO;
        const currentQuality = doomSettings.getDisplayQualityMode();
        const wadTitle       = WadRegistry.displayLabel(primaryWad);

        main.innerHTML = ''
            + '<div>'
            + '  <div class="wdoom-badge-row">'
            + '    <span class="wdoom-badge">PC / PE 双端适配</span>'
            + '    <span class="wdoom-badge wdoom-badge-alt">WebGL 实时渲染 · 内置免费关卡</span>'
            + '  </div>'
            + '  <h1 class="wdoom-title">WEB-DOOM <span>HD</span></h1>'
            + '  <p class="wdoom-subtitle">网页版 3D 毁灭战士 · 零配置即开即玩，支持电脑键鼠与手机多点触控横屏作战</p>'
            + '</div>'
            + '<div class="wdoom-cta-row">'
            + '  <button type="button" class="wdoom-btn-primary" id="wdoomStartBtn">▶ 开始游戏（第一关 E1M1）</button>'
            + '</div>'
            + '<div class="wdoom-quick-grid">'
            + '  <div class="wdoom-quick-box">'
            + '    <div class="wdoom-quick-label">战斗难度</div>'
            + '    <div class="wdoom-seg" data-group="skill">'
            + '      <button type="button" data-val="2">简单</button>'
            + '      <button type="button" data-val="3">普通</button>'
            + '      <button type="button" data-val="4">困难</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="wdoom-quick-box">'
            + '    <div class="wdoom-quick-label">操作模式</div>'
            + '    <div class="wdoom-seg" data-group="device">'
            + '      <button type="button" data-val="auto">自动</button>'
            + '      <button type="button" data-val="keyboardMouse">PC键鼠</button>'
            + '      <button type="button" data-val="virtualGamepad">手机PE</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="wdoom-quick-box">'
            + '    <div class="wdoom-quick-label">画面风格</div>'
            + '    <div class="wdoom-seg" data-group="quality">'
            + '      <button type="button" data-val="hd">高清增强</button>'
            + '      <button type="button" data-val="classic">经典像素</button>'
            + '    </div>'
            + '  </div>'
            + '</div>'
            + '<div class="wdoom-cta-row">'
            + '  <button type="button" class="wdoom-btn-secondary" id="wdoomOptionsBtn">⚙ 游戏设置</button>'
            + '  <button type="button" class="wdoom-btn-secondary" id="wdoomWadListBtn">📦 WAD 资源 / 读档 / 联机（' + wadCount + '）</button>'
            + '</div>';

        // Right: PC / PE Controls Guide
        const guide = document.createElement('div');
        guide.className = 'wdoom-landing-guide';
        guide.innerHTML = ''
            + '<div class="wdoom-guide-section">'
            + '  <h3><span class="wdoom-guide-dot"></span>PC 桌面端键鼠操作</h3>'
            + '  <div class="wdoom-key-list">'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">WASD</span><span>前后左右移动</span></div>'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">鼠标</span><span>点击画面锁定视角</span></div>'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">左键</span><span>开火射击</span></div>'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">E / 空格</span><span>开门与交互</span></div>'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">1-7 / 滚轮</span><span>切换武器</span></div>'
            + '    <div class="wdoom-key-item"><span class="wdoom-kbd">ESC</span><span>暂停与设置</span></div>'
            + '  </div>'
            + '</div>'
            + '<div class="wdoom-guide-section">'
            + '  <h3><span class="wdoom-guide-dot is-cyan"></span>PE 手机端多点触控</h3>'
            + '  <ul class="wdoom-pe-tips">'
            + '    <li>• <b>左半屏</b>：动态虚拟摇杆，手指落点即圆心 360° 走位</li>'
            + '    <li>• <b>右半屏空白区</b>：直接划屏丝滑转向，支持调节灵敏度</li>'
            + '    <li>• <b>右下角悬浮区</b>：独立开火（按住可微调准星）、开门与切枪键</li>'
            + '  </ul>'
            + '</div>'
            + '<div class="wdoom-landing-footer">'
            + '  <span>内置关卡：' + wadTitle + '</span>'
            + '  <span>音频：自定义阴森循环 BGM</span>'
            + '</div>';

        card.appendChild(main);
        card.appendChild(guide);
        document.body.appendChild(root);
        this._landingEl = root;

        // Wire active states
        this._syncSegGroup(root, 'skill', String(this._selectedSkill));
        this._syncSegGroup(root, 'device', currentDevice);
        this._syncSegGroup(root, 'quality', currentQuality);

        // Segment button handlers
        root.querySelectorAll('.wdoom-seg button').forEach((btn) => {
            btn.addEventListener('click', () => {
                const group = btn.parentElement.dataset.group;
                const val   = btn.dataset.val;
                this._syncSegGroup(root, group, val);
                if (group === 'skill') {
                    this._selectedSkill = parseInt(val, 10);
                } else if (group === 'device') {
                    doomSettings.set('controls.device', val).applyToInputs(new Inputs());
                    try {
                        localStorage.setItem(InputManager.STORAGE_KEY_DEVICE, val);
                    } catch {
                    }
                } else if (group === 'quality') {
                    doomSettings.set('display.quality_mode', val);
                    doomSettings.set('display.texture_smoothing', val === DoomSettings.QUALITY_HD);
                    doomSettings.set('display.distance_shading', val === DoomSettings.QUALITY_HD);
                }
            });
        });

        // Start Game CTA — unlock mobile AudioContext synchronously inside user click!
        const startBtn = root.querySelector('#wdoomStartBtn');
        startBtn.addEventListener('click', async () => {
            if (this._launching) {
                return;
            }
            this._launching = true;
            startBtn.textContent = '正在部署关卡...';
            // Compliant mobile Web Audio unlock inside click gesture
            doomSound.unlockAudio();
            doomSound.playUi('menu/activate');
            this.hideLanding();
            await this._navigator.quickLaunchWad(primaryWad, this._selectedSkill);
        });

        // Options button
        root.querySelector('#wdoomOptionsBtn').addEventListener('click', () => {
            doomSound.unlockAudio();
            doomSound.playUi('menu/choose');
            this.hideLanding();
            this._navigator.openQuickOptions(() => this.showLanding());
        });

        // Full WAD list / saves / multiplayer button
        root.querySelector('#wdoomWadListBtn').addEventListener('click', () => {
            doomSound.unlockAudio();
            doomSound.playUi('menu/choose');
            this.hideLanding();
            this._navigator.showWadList();
        });
    }

    _syncSegGroup(root, group, activeVal) {
        root.querySelectorAll('.wdoom-seg[data-group="' + group + '"] button').forEach((b) => {
            b.classList.toggle('is-active', b.dataset.val === activeVal);
        });
    }

    _installPortraitGuard() {
        if ((typeof document === 'undefined') || !document.body) {
            return;
        }
        if (this._portraitGuardEl !== null) {
            return;
        }
        const guard = document.createElement('div');
        guard.className = 'wdoom-portrait-guard';
        guard.innerHTML = ''
            + '<svg class="wdoom-portrait-icon" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">'
            + '  <rect x="18" y="8" width="28" height="48" rx="5"/>'
            + '  <line x1="28" y1="48" x2="36" y2="48"/>'
            + '</svg>'
            + '<h2>请横屏游玩 Web-DOOM HD</h2>'
            + '<p>横屏模式下可展开宽屏视野与双拇指多点触控摇杆，射击和走位更顺手。</p>'
            + '<button type="button" class="wdoom-portrait-override" id="wdoomPortraitBypassBtn">仍要竖屏预览</button>';
        guard.querySelector('#wdoomPortraitBypassBtn').addEventListener('click', () => {
            document.body.classList.add('wdoom-portrait-bypass');
        });
        document.body.appendChild(guard);
        this._portraitGuardEl = guard;
    }

    _installPostFxLayer() {
        if ((typeof document === 'undefined') || !document.body || (this._fxLayerEl !== null)) {
            return;
        }
        const fx = document.createElement('div');
        fx.className = 'wdoom-postfx-layer';
        const dmg = document.createElement('div');
        dmg.className = 'wdoom-damage-flash';
        fx.appendChild(dmg);
        document.body.appendChild(fx);
        this._fxLayerEl     = fx;
        this._damageFlashEl = dmg;
    }
}

WebDoomUi._instance = null;
