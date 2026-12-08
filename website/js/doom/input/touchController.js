/**
 * Modern PE mobile multi-touch FPS controller (Web-DOOM HD).
 *
 * Ergonomic layout (safe-area aware, zero overlap with central crosshair or HUD):
 *   - Left half  : dynamic virtual joystick (appears under finger touch point,
 *                  360° analog forward/strafe, auto-centers and hides on release)
 *   - Right half : direct touch-drag camera look anywhere on blank area
 *   - Bottom-right golden zone : large floating FIRE button (hold to shoot,
 *                  dragging while firing also micro-aims!), USE/interact,
 *                  WEAPON switch, JUMP
 *   - Top-left / top-right edges : compact RUN toggle & MAP button (pause & HD
 *                  toggle live in the shared tactical top bar)
 *
 * Multi-touch isolation:
 *   Every active touch is tracked independently by Touch.identifier so
 *   "move + drag look + fire" work simultaneously without interference.
 *   Also listens to touchcancel / blur / visibilitychange to prevent stuck inputs.
 */
class TouchController {
    constructor() {
        this._root          = null;
        this._visible       = false;
        this._moveStickEl   = null;
        this._moveKnobEl    = null;
        this._moveHintEl    = null;
        this._lookHintEl    = null;
        this._buttonEls     = {};

        // Standardized analog & digital outputs
        this._moveX         = 0;
        this._moveY         = 0;
        this._lookDeltaX    = 0;
        this._lookDeltaY    = 0;
        this._buttons       = {
            fire:       false,
            action:     false,
            jump:       false,
            crouch:     false,
            run:        true,   // default Sprint ON for crisp mobile DOOM feel
            map:        false,
            weaponNext: false,
            weaponPrev: false,
            pause:      false
        };
        this._allowed       = {
            jump:   true,
            crouch: true,
            map:    true,
            run:    true,
            fire:   true,
            action: true,
            pause:  true
        };

        this._deadZone      = 0.10;
        this._lookSens      = 1.0;
        this._fireSens      = 0.80;
        this._invertY       = false;

        // Touch.identifier -> {kind: 'move'|'look'|'button', ...}
        this._touches       = new Map();
        // Mouse fallback for desktop preview of PE mode
        this._mouseOwned    = null;

        this._onTouchStart  = this._handleTouchStart.bind(this);
        this._onTouchMove   = this._handleTouchMove.bind(this);
        this._onTouchEnd    = this._handleTouchEnd.bind(this);
        this._onMouseDown   = this._handleMouseDown.bind(this);
        this._onMouseMove   = this._handleMouseMove.bind(this);
        this._onMouseUp     = this._handleMouseUp.bind(this);
        this._onReset       = this._resetTransient.bind(this);
        this._onVisibility  = () => {
            if (document.hidden) {
                this._resetTransient();
            }
        };

        window.addEventListener('blur', this._onReset);
        document.addEventListener('visibilitychange', this._onVisibility);
    }

    /**
     * Mounts the touch control overlay into the active game container.
     * @param {HTMLElement} container
     */
    mount(container) {
        this._destroyDom();
        this._resetTransient();

        const root = document.createElement('div');
        root.className = 'wdoom-touch-layer';
        root.setAttribute('aria-label', 'Touch Controls');

        // Left dynamic joystick resting hint + active floating base/knob
        const moveHint = document.createElement('div');
        moveHint.className = 'wdoom-stick-hint';
        moveHint.innerHTML = '<span class="wdoom-stick-hint-ring"></span><span class="wdoom-stick-hint-label">移动</span>';
        root.appendChild(moveHint);
        this._moveHintEl = moveHint;

        const stickBase = document.createElement('div');
        stickBase.className = 'wdoom-stick-base';
        const stickKnob = document.createElement('div');
        stickKnob.className = 'wdoom-stick-knob';
        stickBase.appendChild(stickKnob);
        root.appendChild(stickBase);
        this._moveStickEl = stickBase;
        this._moveKnobEl  = stickKnob;

        // Subtle right-side drag-to-look cue (auto-fades once touched)
        const lookHint = document.createElement('div');
        lookHint.className = 'wdoom-look-hint';
        lookHint.innerHTML = '<span>划屏转向</span>';
        root.appendChild(lookHint);
        this._lookHintEl = lookHint;

        // Floating action buttons (bottom-right ergonomic cluster + utility buttons)
        const cluster = document.createElement('div');
        cluster.className = 'wdoom-action-cluster';
        root.appendChild(cluster);

        this._buttonEls = {};
        const defs = [
            {name: 'fire',       parent: cluster, cls: 'wdoom-btn-fire',   label: '开火', icon: TouchController.ICONS.fire},
            {name: 'action',     parent: cluster, cls: 'wdoom-btn-action', label: '开门', icon: TouchController.ICONS.action},
            {name: 'weaponNext', parent: cluster, cls: 'wdoom-btn-weapon', label: '切枪', icon: TouchController.ICONS.weapon},
            {name: 'jump',       parent: cluster, cls: 'wdoom-btn-jump',   label: '跳跃', icon: TouchController.ICONS.jump},
            {name: 'run',        parent: root,    cls: 'wdoom-btn-run',    label: '疾跑', icon: TouchController.ICONS.run, toggle: true},
            {name: 'map',        parent: root,    cls: 'wdoom-btn-map',    label: '地图', icon: TouchController.ICONS.map}
        ];

        for (const def of defs) {
            const btn = document.createElement('div');
            btn.className = 'wdoom-touch-btn ' + def.cls;
            btn.dataset.action = def.name;
            if (def.toggle) {
                btn.dataset.toggle = '1';
            }
            btn.innerHTML = '<span class="wdoom-btn-icon">' + def.icon + '</span>'
                + '<span class="wdoom-btn-text">' + def.label + '</span>';
            def.parent.appendChild(btn);
            this._buttonEls[def.name] = btn;
            this._syncButtonVisual(def.name);
        }

        // Bind multi-touch listeners
        root.addEventListener('touchstart',  this._onTouchStart, {passive: false});
        root.addEventListener('touchmove',   this._onTouchMove,  {passive: false});
        root.addEventListener('touchend',    this._onTouchEnd,   {passive: false});
        root.addEventListener('touchcancel', this._onTouchEnd,   {passive: false});

        // Mouse fallback so desktop users can preview/test PE mode cleanly
        root.addEventListener('mousedown', this._onMouseDown);
        window.addEventListener('mousemove', this._onMouseMove);
        window.addEventListener('mouseup',   this._onMouseUp);
        root.addEventListener('contextmenu', (e) => e.preventDefault());

        container.appendChild(root);
        this._root = root;
        this._applyAllowedVisuals();
        this.setVisible(this._visible);

        return this;
    }

    setVisible(visible) {
        this._visible = (visible === true);
        if (this._root !== null) {
            this._root.style.display = ((this._visible) ? 'block' : 'none');
        }
        if (!this._visible) {
            this._resetTransient();
        }
        return this;
    }

    isVisible() {
        return this._visible;
    }

    setDeadZone(fraction) {
        this._deadZone = Math.max(0, Math.min(0.45, fraction));
        return this;
    }

    setLookSensitivity(factor) {
        this._lookSens = Math.max(0.3, Math.min(3.0, factor));
        return this;
    }

    setFireSensitivity(factor) {
        this._fireSens = Math.max(0.3, Math.min(1.5, factor));
        return this;
    }

    setInvertY(inverted) {
        this._invertY = (inverted === true);
        return this;
    }

    allowControl(control, allowed) {
        if (this._allowed[control] === undefined) {
            return this;
        }
        this._allowed[control] = (allowed === true);
        if (!this._allowed[control]) {
            this._buttons[control] = false;
        }
        this._applyAllowedVisuals();
        return this;
    }

    // --- Standardized reads (consumed by InputManager) ---

    readMoveX() {
        return this._moveX;
    }

    readMoveY() {
        return this._moveY;
    }

    consumeLookDeltaX() {
        const dx = this._lookDeltaX;
        this._lookDeltaX = 0;
        return dx;
    }

    consumeLookDeltaY() {
        const dy = this._lookDeltaY;
        this._lookDeltaY = 0;
        return dy;
    }

    readButton(name) {
        return (this._buttons[name] === true);
    }

    // --- Internal touch handling ---

    _handleTouchStart(event) {
        if (!this._visible) {
            return;
        }
        // Let clicks on top HUD controls (pause / quality switch) pass through
        if (this._isPassthroughTarget(event.target)) {
            return;
        }
        event.preventDefault();
        const rect = this._getRect();
        for (const touch of event.changedTouches) {
            this._assignPointer(touch.identifier, touch.clientX, touch.clientY, touch.target, rect);
        }
    }

    _handleTouchMove(event) {
        if (!this._visible) {
            return;
        }
        let handled = false;
        const rect = this._getRect();
        for (const touch of event.changedTouches) {
            const owned = this._touches.get(touch.identifier);
            if (owned === undefined) {
                continue;
            }
            handled = true;
            this._movePointer(owned, touch.clientX, touch.clientY, rect);
        }
        if (handled) {
            event.preventDefault();
        }
    }

    _handleTouchEnd(event) {
        let handled = false;
        for (const touch of event.changedTouches) {
            const owned = this._touches.get(touch.identifier);
            if (owned === undefined) {
                continue;
            }
            handled = true;
            this._touches.delete(touch.identifier);
            this._releasePointer(owned);
        }
        if (handled) {
            event.preventDefault();
        }
    }

    // Mouse preview fallback (only active when touch overlay is explicitly shown on PC)
    _handleMouseDown(event) {
        if (!this._visible || (event.button !== 0) || this._isPassthroughTarget(event.target)) {
            return;
        }
        event.preventDefault();
        const rect = this._getRect();
        this._mouseOwned = this._createPointerOwnership(event.clientX, event.clientY, event.target, rect);
    }

    _handleMouseMove(event) {
        if (this._mouseOwned === null) {
            return;
        }
        this._movePointer(this._mouseOwned, event.clientX, event.clientY, this._getRect());
    }

    _handleMouseUp() {
        if (this._mouseOwned === null) {
            return;
        }
        const owned = this._mouseOwned;
        this._mouseOwned = null;
        this._releasePointer(owned);
    }

    _isPassthroughTarget(target) {
        return ((target instanceof Element) && (target.closest('.wdoom-hud-interactive') !== null));
    }

    _assignPointer(id, clientX, clientY, target, rect) {
        const owned = this._createPointerOwnership(clientX, clientY, target, rect);
        if (owned !== null) {
            this._touches.set(id, owned);
        }
    }

    _createPointerOwnership(clientX, clientY, target, rect) {
        const btnEl = ((target instanceof Element) ? target.closest('.wdoom-touch-btn') : null);
        if (btnEl !== null) {
            const name = btnEl.dataset.action;
            if ((name === undefined) || (this._allowed[name] === false)) {
                return null;
            }
            this._haptic(name === 'fire' ? 14 : 8);
            if (btnEl.dataset.toggle === '1') {
                this._buttons[name] = !this._buttons[name];
                this._syncButtonVisual(name);
                return {kind: 'toggle', button: name};
            }
            this._buttons[name] = true;
            this._syncButtonVisual(name);
            // Holding FIRE also allows micro-aiming by sliding that thumb!
            return {
                kind:   'button',
                button: name,
                lastX:  clientX,
                lastY:  clientY,
                microAim: (name === 'fire')
            };
        }

        const px = clientX - rect.left;
        const py = clientY - rect.top;
        const isLeftHalf = (px < (rect.width * 0.48));

        if (isLeftHalf && !this._hasKind('move')) {
            this._haptic(6);
            this._placeMoveStick(px, py, rect);
            return {kind: 'move', ox: px, oy: py};
        }

        if (!isLeftHalf && !this._hasKind('look')) {
            if (this._lookHintEl !== null) {
                this._lookHintEl.classList.add('is-used');
            }
            return {kind: 'look', lastX: clientX, lastY: clientY};
        }

        return null;
    }

    _movePointer(owned, clientX, clientY, rect) {
        // Out-of-bounds guard: clamp to screen rect so stick never drifts wildly
        const clampedX = Math.max(rect.left, Math.min(rect.left + rect.width, clientX));
        const clampedY = Math.max(rect.top,  Math.min(rect.top  + rect.height, clientY));

        if (owned.kind === 'move') {
            const px = clampedX - rect.left;
            const py = clampedY - rect.top;
            const radius = Math.max(44, Math.min(72, rect.height * 0.16));
            let nx = (px - owned.ox) / radius;
            let ny = (py - owned.oy) / radius;
            const mag = Math.sqrt((nx * nx) + (ny * ny));
            if (mag > 1) {
                nx /= mag;
                ny /= mag;
            }
            this._updateMoveKnob(nx, ny);
            const rescaled = this._applyDeadZone(nx, ny);
            this._moveX = rescaled.x;
            // Screen Y down -> negative forward; push up -> +1 forward
            this._moveY = -rescaled.y;
            return;
        }

        if (owned.kind === 'look') {
            const dx = clientX - owned.lastX;
            const dy = clientY - owned.lastY;
            owned.lastX = clientX;
            owned.lastY = clientY;
            const mult = TouchController.LOOK_PIXEL_GAIN * this._lookSens;
            this._lookDeltaX += dx * mult;
            this._lookDeltaY += dy * mult * (this._invertY ? -1 : 1);
            return;
        }

        if ((owned.kind === 'button') && owned.microAim) {
            const dx = clientX - owned.lastX;
            const dy = clientY - owned.lastY;
            owned.lastX = clientX;
            owned.lastY = clientY;
            const mult = TouchController.LOOK_PIXEL_GAIN * this._lookSens * this._fireSens;
            this._lookDeltaX += dx * mult;
            this._lookDeltaY += dy * mult * (this._invertY ? -1 : 1);
        }
    }

    _releasePointer(owned) {
        if (owned.kind === 'toggle') {
            return;
        }
        if (owned.kind === 'button') {
            this._buttons[owned.button] = false;
            this._syncButtonVisual(owned.button);
            return;
        }
        if (owned.kind === 'move') {
            this._moveX = 0;
            this._moveY = 0;
            this._hideMoveStick();
        }
    }

    _hasKind(kind) {
        if ((this._mouseOwned !== null) && (this._mouseOwned.kind === kind)) {
            return true;
        }
        for (const owned of this._touches.values()) {
            if (owned.kind === kind) {
                return true;
            }
        }
        return false;
    }

    _applyDeadZone(nx, ny) {
        const mag = Math.min(Math.sqrt((nx * nx) + (ny * ny)), 1);
        if (mag <= this._deadZone) {
            return {x: 0, y: 0};
        }
        const scaled = (mag - this._deadZone) / (1 - this._deadZone);
        const factor = scaled / mag;
        return {x: nx * factor, y: ny * factor};
    }

    _placeMoveStick(px, py, rect) {
        if (this._moveStickEl === null) {
            return;
        }
        const radius = Math.max(44, Math.min(72, rect.height * 0.16));
        const size   = radius * 2;
        this._moveStickEl.style.width   = size + 'px';
        this._moveStickEl.style.height  = size + 'px';
        this._moveStickEl.style.left    = px + 'px';
        this._moveStickEl.style.top     = py + 'px';
        this._moveStickEl.classList.add('is-active');
        this._updateMoveKnob(0, 0);
        if (this._moveHintEl !== null) {
            this._moveHintEl.classList.add('is-hidden');
        }
    }

    _updateMoveKnob(nx, ny) {
        if (this._moveKnobEl === null) {
            return;
        }
        const pctX = -50 + nx * 100;
        const pctY = -50 + ny * 100;
        this._moveKnobEl.style.transform = 'translate(' + pctX + '%, ' + pctY + '%)';
    }

    _hideMoveStick() {
        if (this._moveStickEl !== null) {
            this._moveStickEl.classList.remove('is-active');
        }
        this._updateMoveKnob(0, 0);
        if (this._moveHintEl !== null) {
            this._moveHintEl.classList.remove('is-hidden');
        }
    }

    _syncButtonVisual(name) {
        const el = this._buttonEls[name];
        if (el === undefined) {
            return;
        }
        el.classList.toggle('is-pressed', this._buttons[name] === true);
    }

    _applyAllowedVisuals() {
        for (const [name, el] of Object.entries(this._buttonEls)) {
            const allowed = (this._allowed[name] !== false);
            el.style.display = ((allowed) ? '' : 'none');
        }
    }

    _resetTransient() {
        this._touches.clear();
        this._mouseOwned = null;
        this._moveX      = 0;
        this._moveY      = 0;
        this._lookDeltaX = 0;
        this._lookDeltaY = 0;
        for (const name of Object.keys(this._buttons)) {
            if (name === 'run') {
                continue;
            }
            this._buttons[name] = false;
            this._syncButtonVisual(name);
        }
        this._hideMoveStick();
    }

    _getRect() {
        if (this._root === null) {
            return {left: 0, top: 0, width: window.innerWidth, height: window.innerHeight};
        }
        return this._root.getBoundingClientRect();
    }

    _haptic(ms) {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
                navigator.vibrate(ms);
            } catch {
            }
        }
    }

    _destroyDom() {
        if (this._root !== null) {
            this._root.removeEventListener('touchstart',  this._onTouchStart);
            this._root.removeEventListener('touchmove',   this._onTouchMove);
            this._root.removeEventListener('touchend',    this._onTouchEnd);
            this._root.removeEventListener('touchcancel', this._onTouchEnd);
            this._root.removeEventListener('mousedown',   this._onMouseDown);
            window.removeEventListener('mousemove', this._onMouseMove);
            window.removeEventListener('mouseup',   this._onMouseUp);
            this._root.remove();
            this._root = null;
        }
        this._moveStickEl = null;
        this._moveKnobEl  = null;
        this._moveHintEl  = null;
        this._lookHintEl  = null;
        this._buttonEls   = {};
    }
}

// Direct swipe sensitivity multiplier (CSS pixels -> engine look pixel-equivalents)
TouchController.LOOK_PIXEL_GAIN = 2.4;

TouchController.ICONS = {
    fire:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/></svg>',
    action: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 20V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15"/><path d="M3 20h16"/><circle cx="13.5" cy="12" r="1.2" fill="currentColor" stroke="none"/></svg>',
    weapon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h14l-3.5-3.5M20 15H6l3.5 3.5"/></svg>',
    jump:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    run:    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 6l6.5 6L5 18h3.6L15 12 8.6 6H5zm6.5 0L18 12l-6.5 6h3.6L21.5 12 15.1 6h-3.6z"/></svg>',
    map:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3.5 6.5L9 4.5l6 2 5.5-2v13L15 19.5l-6-2-5.5 2v-13z"/><path d="M9 4.5v13M15 6.5v13"/></svg>'
};
