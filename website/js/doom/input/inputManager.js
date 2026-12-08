/**
 * Unified PC / PE InputManager abstraction layer (Web-DOOM HD).
 *
 * Completely decouples concrete browser hardware events (keyboard, mouse,
 * pointer lock, touch multi-finger gestures, physical gamepad) from game
 * simulation and rendering. Produces a standardized action state snapshot:
 *   { moveForward, strafe, turnDelta: {x, y}, fire, interact, jump, crouch,
 *     run, map, weaponSwitch, pause }
 *
 * Also bridges transparently with the engine's `Inputs` coordinator so the
 * existing deterministic simulation and non-regression bench remain intact.
 */
class InputManager {
    static get STORAGE_KEY_SENSITIVITY() {
        return 'webdoom.lookSensitivity';
    }

    static get STORAGE_KEY_DEVICE() {
        return 'webdoom.deviceMode';
    }

    constructor() {
        if (InputManager._instance) {
            return InputManager._instance;
        }
        InputManager._instance = this;

        this._touchController   = new TouchController();
        this._lookSensitivity   = this._loadStoredSensitivity();
        this._autoDetectedMode  = this._detectInitialMode();
        this._pauseRequested    = false;
        this._listeners         = [];

        this._touchController.setLookSensitivity(this._lookSensitivity);
        this._installAutoSwitchListeners();
    }

    static getInstance() {
        return new InputManager();
    }

    getTouchController() {
        return this._touchController;
    }

    /**
     * Trigger a one-shot pause impulse (e.g. from the tactical top-right HUD button).
     */
    requestPause() {
        this._pauseRequested = true;
        return this;
    }

    consumePauseRequest() {
        const hit = this._pauseRequested;
        this._pauseRequested = false;
        return hit;
    }

    setLookSensitivity(factor) {
        const clamped = Math.max(0.4, Math.min(2.0, Number(factor) || 1.0));
        this._lookSensitivity = clamped;
        this._touchController.setLookSensitivity(clamped);
        try {
            localStorage.setItem(InputManager.STORAGE_KEY_SENSITIVITY, String(clamped));
        } catch {
        }
        return this;
    }

    getLookSensitivity() {
        return this._lookSensitivity;
    }

    /**
     * Auto-detected input mode updated dynamically by first touch / mouse / key event.
     * @returns {'virtualGamepad'|'keyboardMouse'}
     */
    getAutoDetectedMode() {
        return this._autoDetectedMode;
    }

    isTouchDevice() {
        return (window.matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0));
    }

    onModeHintChange(callback) {
        this._listeners.push(callback);
        return this;
    }

    /**
     * Produces a standardized, hardware-agnostic input state object for the current frame.
     * @param {Inputs} inputs
     * @param {number} dt
     */
    getStandardState(inputs, dt) {
        const wheel = inputs.readWeaponWheel();
        const weaponSwitch = ((wheel !== 0)
            ? Math.sign(wheel)
            : (inputs.readButtonWeaponNext() ? 1 : (inputs.readButtonWeaponPrev() ? -1 : 0)));

        return {
            moveForward:  inputs.readJoy1Y(),
            strafe:       inputs.readJoy1X(),
            turnDelta: {
                x: inputs.getLastJoy2DeltaX(),
                y: inputs.getLastJoy2DeltaY()
            },
            fire:         inputs.readButtonFire(),
            interact:     inputs.readButtonAction(),
            jump:         inputs.readButtonJump(),
            crouch:       inputs.readButtonCrouch(),
            run:          inputs.readButtonRun(),
            map:          inputs.readButtonMap(),
            weaponSwitch: weaponSwitch,
            pause:        inputs.readButtonPause()
        };
    }

    // --- Internal ---

    _detectInitialMode() {
        const coarse = ((typeof window !== 'undefined') && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        const touch  = ((typeof navigator !== 'undefined') && (navigator.maxTouchPoints > 0));
        return ((coarse && touch) ? 'virtualGamepad' : 'keyboardMouse');
    }

    _installAutoSwitchListeners() {
        if (typeof window === 'undefined') {
            return;
        }
        window.addEventListener('touchstart', () => {
            this._setAutoMode('virtualGamepad');
        }, {passive: true, capture: true});

        window.addEventListener('keydown', (e) => {
            if (e.code && !e.code.startsWith('Audio') && !e.code.startsWith('Volume')) {
                this._setAutoMode('keyboardMouse');
            }
        }, {passive: true, capture: true});
    }

    _setAutoMode(mode) {
        if (this._autoDetectedMode === mode) {
            return;
        }
        this._autoDetectedMode = mode;
        for (const fn of this._listeners) {
            try {
                fn(mode);
            } catch {
            }
        }
    }

    _loadStoredSensitivity() {
        try {
            const raw = localStorage.getItem(InputManager.STORAGE_KEY_SENSITIVITY);
            if (raw !== null) {
                const val = parseFloat(raw);
                if (!Number.isNaN(val) && val >= 0.4 && val <= 2.0) {
                    return val;
                }
            }
        } catch {
        }
        return 1.0;
    }
}

InputManager._instance = null;
