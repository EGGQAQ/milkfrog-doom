/**
 * Custom Enemy Replacement & Procedural Feedback System (Web-DOOM HD).
 *
 * Reads `custom-assets/enemies/enemies.json` mapping 4-letter DOOM sprite
 * prefixes (e.g. POSS, SPOS, TROO) to transparent PNGs.
 *
 * Key design features:
 *   - Single-image Billboard Fallback: providing just 1 `idle` PNG applies
 *     cleanly to all 8 rotation angles while preserving aspect ratio and
 *     floor grounding (zero stretching).
 *   - Optional multi-state images (`attack`, `pain`, `death`) supported seamlessly.
 *   - Procedural combat feedback when dedicated frames are absent:
 *       * attack : brief scale pulse + slight brightness flare
 *       * pain   : bright hit-flash + crisp high-frequency shake + impact squash
 *       * death  : progressive flatten & topple roll onto the floor + darkening
 *   - VRAM guard: automatically caps custom PNG height to 512px on load.
 *   - Live toggle: switching `display.custom_enemies` swaps between custom and
 *     vanilla monsters on the very next frame without reloading the level.
 */
class CustomEnemyManager {
    static get MANIFEST_URL() {
        return './custom-assets/enemies/enemies.json';
    }

    static get BASE_DIR() {
        return './custom-assets/enemies/';
    }

    static get MAX_IMAGE_HEIGHT() {
        return 512;
    }

    // Standard DOOM humanoid/imp height in world units (~56 doom px * SCALE)
    static get DEFAULT_WORLD_HEIGHT() {
        return 56 * ((typeof WadConstants !== 'undefined') ? WadConstants.SCALE : (1 / 32));
    }

    constructor() {
        this._configs       = new Map();   // prefix ('POSS') -> {scale, offsetY, states: {idle, attack, pain, death}}
        this._images        = new Map();   // prefix -> {idle: ImageData, attack?: ImageData, pain?: ImageData, death?: ImageData}
        this._levelObjects  = new Map();   // level-scoped prefix:state -> objId
        this._loaded        = false;
        this._loadPromise   = null;
    }

    static getInstance() {
        if (!CustomEnemyManager._instance) {
            CustomEnemyManager._instance = new CustomEnemyManager();
        }
        return CustomEnemyManager._instance;
    }

    /**
     * Preloads enemies.json and all declared PNGs into memory (idempotent).
     */
    load() {
        if (this._loaded) {
            return Promise.resolve();
        }
        if (this._loadPromise !== null) {
            return this._loadPromise;
        }
        if (typeof fetch !== 'function' || typeof Image === 'undefined') {
            this._loaded = true;
            return Promise.resolve();
        }
        this._loadPromise = fetch(CustomEnemyManager.MANIFEST_URL + '?swBypass=1')
            .then((res) => (res.ok ? res.json() : null))
            .then(async (manifest) => {
                if (!manifest || typeof manifest.enemies !== 'object') {
                    return;
                }
                const entries = Object.entries(manifest.enemies);
                await Promise.all(entries.map(async ([rawPrefix, cfg]) => {
                    if (!cfg || typeof cfg !== 'object' || !cfg.idle) {
                        return;
                    }
                    const prefix = rawPrefix.toUpperCase().slice(0, 4);
                    const stateImgs = {};
                    for (const state of ['idle', 'attack', 'pain', 'death']) {
                        const file = cfg[state];
                        if (typeof file === 'string' && file.length > 0) {
                            const data = await HdTexturePipeline.loadPngImageData(
                                CustomEnemyManager.BASE_DIR + file,
                                CustomEnemyManager.MAX_IMAGE_HEIGHT
                            );
                            if (data !== null) {
                                stateImgs[state] = data;
                            }
                        }
                    }
                    if (stateImgs.idle !== undefined) {
                        this._configs.set(prefix, {
                            name:    cfg.name || prefix,
                            scale:   Number(cfg.scale) || 1.0,
                            offsetY: Number(cfg.offsetY) || 0.0
                        });
                        this._images.set(prefix, stateImgs);
                    }
                }));
            })
            .catch((error) => {
                console.warn('CustomEnemyManager - unable to load manifest: ' + error.message);
            })
            .finally(() => {
                this._loaded = true;
            });

        return this._loadPromise;
    }

    /**
     * Clears level-scoped registered Billboard IDs (called on each new level).
     */
    resetLevelCache() {
        this._levelObjects.clear();
        return this;
    }

    isEnabled() {
        return ((typeof doomSettings !== 'undefined') && doomSettings.getDisplayCustomEnemies());
    }

    hasReplacement(frameKey) {
        if (!this.isEnabled() || !frameKey || frameKey.length < 5) {
            return false;
        }
        return this._images.has(frameKey.slice(0, 4).toUpperCase());
    }

    /**
     * Resolves the custom Billboard objId and procedural animation modifiers
     * for a monster body view's current DOOM frameKey (e.g. 'POSSA', 'POSSG', 'POSSH').
     *
     * @param {DoomBodyView} view
     * @returns {{objId: int, scaleMul: number, lightBoost: number, lightMul: number, shakeX: number, shakeZ: number, roll: number}|null}
     */
    resolveView(view) {
        const frameKey = view.getFrameKey();
        if (!this.hasReplacement(frameKey)) {
            return null;
        }
        const prefix = frameKey.slice(0, 4).toUpperCase();
        const letter = frameKey.charCodeAt(4) - 65; // 'A' = 0, 'E' = 4, 'G' = 6, 'H' = 7..
        const imgs   = this._images.get(prefix);
        const cfg    = this._configs.get(prefix);

        // Classify DOOM monster frame letter into semantic combat state
        let state = 'idle';
        let deathStep = 0;
        if (letter >= 7) {
            state     = 'death';
            deathStep = Math.min(letter - 7, 5);
        } else if (letter === 6) {
            state = 'pain';
        } else if (letter === 4 || letter === 5) {
            state = 'attack';
        }

        const chosenState = ((imgs[state] !== undefined) ? state : 'idle');
        const hasDedicatedState = (imgs[state] !== undefined);
        const objId = this._ensureLevelBillboard(prefix, chosenState, imgs[chosenState], cfg, view);
        if (objId === null) {
            return null;
        }

        // Procedural combat feedback when dedicated attack/pain/death frames are omitted
        let scaleMul   = 1.0;
        let lightBoost = 0.0;
        let lightMul   = 1.0;
        let shakeX     = 0.0;
        let shakeZ     = 0.0;
        let roll       = 0.0;

        const nowMs = ((typeof performance !== 'undefined') ? performance.now() : 0);

        if (state === 'attack' && !hasDedicatedState) {
            // Subtle punch-forward lunge pulse + muzzle highlight
            const pulse = (letter === 5) ? 1.06 : 1.02;
            scaleMul   = pulse;
            lightBoost = (letter === 5) ? 0.35 : 0.12;
        } else if (state === 'pain' && !hasDedicatedState) {
            // Crisp hit-flash + horizontal recoil vibration + momentary squash
            const vib = Math.sin(nowMs * 0.09) * 0.085;
            shakeX     = vib;
            shakeZ     = Math.cos(nowMs * 0.09) * 0.04;
            scaleMul   = 0.92;
            lightBoost = 0.85;
        } else if (state === 'death' && !hasDedicatedState) {
            // Progressive collapse & topple onto ground
            const t    = Math.min(1, (deathStep + 1) / 4);
            scaleMul   = 1.0 - t * 0.76;         // flattens down to 0.24 height
            roll       = t * 1.18;               // topples ~68 degrees onto side
            lightMul   = 1.0 - t * 0.42;         // darkens lifeless silhouette
        } else if (state === 'idle') {
            // Subtle breathing/walk bob on frames B/D so even 1-image sprites feel alive!
            scaleMul = ((letter % 2 === 1) ? 1.025 : 0.99);
        }

        return {objId, scaleMul, lightBoost, lightMul, shakeX, shakeZ, roll};
    }

    _ensureLevelBillboard(prefix, state, imageData, cfg, view) {
        const cacheKey = prefix + ':' + state;
        if (this._levelObjects.has(cacheKey)) {
            return this._levelObjects.get(cacheKey);
        }

        // Derive authentic world height from vanilla sprite if available, else standard humanoid height
        let baseHeight = CustomEnemyManager.DEFAULT_WORLD_HEIGHT;
        const frames = view.getFrames();
        if (frames !== null) {
            const firstKey = Object.keys(frames)[0];
            const firstObjId = (firstKey && frames[firstKey]) ? frames[firstKey][0] : null;
            const vanillaObj = ((firstObjId !== null) ? loader.objects().get(firstObjId) : null);
            if (vanillaObj && typeof vanillaObj.getHeight === 'function' && vanillaObj.getHeight() > 0.2) {
                baseHeight = vanillaObj.getHeight();
            }
        }

        const height    = baseHeight * cfg.scale;
        const aspect    = imageData.width / Math.max(1, imageData.height);
        const halfWidth = (height * aspect) / 2;

        const texId = loader.textures().loadFromData(null, imageData);
        const tex   = loader.textures().get(texId);
        if (tex) {
            tex._isCustomHd = true;
        }

        const objId = loader.objects().loadBillboardFromData(null, {
            billboard:     true,
            textures:      [texId],
            halfWidth:     halfWidth,
            height:        height,
            anchorOffsetX: 0,
            anchorOffsetY: cfg.offsetY,
            light:         255
        });

        this._levelObjects.set(cacheKey, objId);
        return objId;
    }
}

CustomEnemyManager._instance = null;
