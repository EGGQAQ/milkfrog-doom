/**
 * Custom Enemy Replacement & Multi-Frame Retro Animation System (Web-DOOM HD).
 *
 * Reads `custom-assets/enemies/enemies.json` mapping 4-letter DOOM sprite
 * prefixes (e.g. POSS, SPOS, TROO, SARG, BOSS) to transparent PNG frames.
 *
 * Supports both:
 *   1. Full multi-frame sprite animation (`walk: [f1, f2]`, `attack`, `pain`,
 *      `death: [dying, corpse]`) mapped accurately to each monster's vanilla
 *      DOOM state-machine frame letters, preserving true relative sprite heights
 *      so fallen corpses stay low on the floor.
 *   2. Single-image Billboard fallback (`idle` only) with procedural attack,
 *      pain-shake, and collapse/topple feedback.
 *
 * Also enforces a 512px VRAM height cap and supports instant live toggling via
 * `display.custom_enemies` without reloading the level.
 */
class CustomEnemyManager {
    static get MANIFEST_URL() {
        return './custom-assets/enemies/enemies.json';
    }

    static get BASE_DIR() {
        return './custom-assets/enemies/';
    }

    static get CACHE_VER() {
        return '4';
    }

    static get MAX_IMAGE_HEIGHT() {
        return 512;
    }

    // Standard DOOM humanoid/imp height in world units (~56 doom px * SCALE)
    static get DEFAULT_WORLD_HEIGHT() {
        return 56 * ((typeof WadConstants !== 'undefined') ? WadConstants.SCALE : (1 / 32));
    }

    // Monsters whose vanilla attack uses E-F-G (4..6), pain = H (7), death = I+ (>=8)
    static get EXTENDED_ATTACK_PREFIXES() {
        return {TROO: true, SARG: true, BOSS: true, BOS2: true, SSWV: true};
    }

    constructor() {
        this._configs       = new Map();   // prefix -> {name, scale, offsetY, refPixelHeight}
        this._images        = new Map();   // prefix -> {idle: ImageData, walk: ImageData[], attack: ImageData[], pain: ImageData[], death: ImageData[]}
        this._levelObjects  = new Map();   // level-scoped prefix:slotKey -> objId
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
     * Loads a single filename or an array of filenames into an array of ImageData.
     */
    async _loadFrameList(spec) {
        if (!spec) {
            return [];
        }
        const files = (Array.isArray(spec) ? spec : [spec]).filter((f) => (typeof f === 'string' && f.length > 0));
        if (files.length === 0) {
            return [];
        }
        const loaded = await Promise.all(files.map((file) =>
            HdTexturePipeline.loadPngImageData(
                CustomEnemyManager.BASE_DIR + file + '?swBypass=1&v=' + CustomEnemyManager.CACHE_VER,
                CustomEnemyManager.MAX_IMAGE_HEIGHT
            )
        ));
        return loaded.filter((img) => (img !== null));
    }

    /**
     * Preloads enemies.json and all declared PNG frames into memory (idempotent).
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
        this._loadPromise = fetch(CustomEnemyManager.MANIFEST_URL + '?swBypass=1&v=' + CustomEnemyManager.CACHE_VER)
            .then((res) => (res.ok ? res.json() : null))
            .then(async (manifest) => {
                if (!manifest || typeof manifest.enemies !== 'object') {
                    return;
                }
                const entries = Object.entries(manifest.enemies);
                await Promise.all(entries.map(async ([rawPrefix, cfg]) => {
                    if (!cfg || typeof cfg !== 'object') {
                        return;
                    }
                    const prefix = rawPrefix.toUpperCase().slice(0, 4);
                    const [idleList, walkList, attackList, painList, deathList] = await Promise.all([
                        this._loadFrameList(cfg.idle),
                        this._loadFrameList(cfg.walk),
                        this._loadFrameList(cfg.attack),
                        this._loadFrameList(cfg.pain),
                        this._loadFrameList(cfg.death)
                    ]);

                    const primaryImg = (walkList[0] || idleList[0] || null);
                    if (primaryImg === null) {
                        return;
                    }

                    const stateImgs = {
                        idle:   idleList[0] || primaryImg,
                        walk:   (walkList.length > 0) ? walkList : [primaryImg],
                        attack: attackList,
                        pain:   painList,
                        death:  deathList
                    };

                    this._configs.set(prefix, {
                        name:           cfg.name || prefix,
                        scale:          Number(cfg.scale) || 1.0,
                        offsetY:        Number(cfg.offsetY) || 0.0,
                        refPixelHeight: Math.max(1, primaryImg.height)
                    });
                    this._images.set(prefix, stateImgs);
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
     * Classifies a monster's current DOOM frame letter into semantic combat
     * state, burst flag, and death progression based on vanilla state tables.
     */
    _classifyFrame(prefix, letter) {
        const ext = Boolean(CustomEnemyManager.EXTENDED_ATTACK_PREFIXES[prefix]);
        if (ext) {
            // TROO / SARG / BOSS: A-D walk, E-F windup, G burst, H pain, I-L dying, M+ corpse
            if (letter >= 8) {
                const deathStep = letter - 8;
                const isCorpse  = (prefix === 'BOSS') ? (letter >= 12) : (letter >= 11);
                return {state: 'death', isBurst: false, deathStep, isCorpse};
            }
            if (letter === 7) {
                return {state: 'pain', isBurst: false, deathStep: 0, isCorpse: false};
            }
            if (letter >= 4 && letter <= 6) {
                return {state: 'attack', isBurst: (letter === 6), deathStep: 0, isCorpse: false};
            }
            return {state: 'walk', isBurst: false, deathStep: 0, isCorpse: false};
        }

        // POSS / SPOS / CPOS: A-D walk, E aim, F firing burst, G pain, H-J dying, K/L+ corpse
        if (letter >= 7) {
            const deathStep = letter - 7;
            const isCorpse  = (letter >= 10);
            return {state: 'death', isBurst: false, deathStep, isCorpse};
        }
        if (letter === 6) {
            return {state: 'pain', isBurst: false, deathStep: 0, isCorpse: false};
        }
        if (letter === 4 || letter === 5) {
            return {state: 'attack', isBurst: (letter === 5), deathStep: 0, isCorpse: false};
        }
        return {state: 'walk', isBurst: false, deathStep: 0, isCorpse: false};
    }

    /**
     * Resolves the custom Billboard objId and animation modifiers
     * for a monster body view's current DOOM frameKey (e.g. 'POSSA', 'POSSF', 'POSSL').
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
        const letter = Math.max(0, frameKey.charCodeAt(4) - 65); // 'A' = 0
        const imgs   = this._images.get(prefix);
        const cfg    = this._configs.get(prefix);

        const info = this._classifyFrame(prefix, letter);
        let slotKey = 'idle:0';
        let chosenImg = imgs.idle;
        let hasDedicatedState = false;

        if (info.state === 'walk') {
            const frames = imgs.walk;
            // Alternate cleanly across A/B/C/D for crisp retro 2-frame (or N-frame) walking cycles
            const idx = (frames.length > 1) ? (letter % frames.length) : 0;
            slotKey = 'walk:' + idx;
            chosenImg = frames[idx];
            hasDedicatedState = (frames.length > 1);
        } else if (info.state === 'attack') {
            if (imgs.attack.length > 0) {
                const idx = (imgs.attack.length > 1)
                    ? (info.isBurst ? (imgs.attack.length - 1) : 0)
                    : 0;
                slotKey = 'attack:' + idx;
                chosenImg = imgs.attack[idx];
                hasDedicatedState = true;
            }
        } else if (info.state === 'pain') {
            if (imgs.pain.length > 0) {
                slotKey = 'pain:0';
                chosenImg = imgs.pain[0];
                hasDedicatedState = true;
            }
        } else if (info.state === 'death') {
            if (imgs.death.length > 0) {
                const idx = (imgs.death.length > 1)
                    ? (info.isCorpse ? (imgs.death.length - 1) : Math.min(info.deathStep, imgs.death.length - 2))
                    : 0;
                slotKey = 'death:' + idx;
                chosenImg = imgs.death[idx];
                hasDedicatedState = true;
            }
        }

        const objId = this._ensureLevelBillboard(prefix, slotKey, chosenImg, cfg, view);
        if (objId === null) {
            return null;
        }

        let scaleMul   = 1.0;
        let lightBoost = 0.0;
        let lightMul   = 1.0;
        let shakeX     = 0.0;
        let shakeZ     = 0.0;
        let roll       = 0.0;

        const nowMs = ((typeof performance !== 'undefined') ? performance.now() : 0);

        if (info.state === 'attack') {
            if (hasDedicatedState) {
                // Fullbright muzzle-flash/fireball burst glow just like classic 1993 DOOM
                lightBoost = info.isBurst ? 0.55 : 0.16;
                scaleMul   = info.isBurst ? 1.02 : 1.0;
            } else {
                scaleMul   = info.isBurst ? 1.06 : 1.02;
                lightBoost = info.isBurst ? 0.35 : 0.12;
            }
        } else if (info.state === 'pain') {
            if (hasDedicatedState) {
                // Crisp subtle impact jolt + flash alongside the dedicated pain frame
                shakeX     = Math.sin(nowMs * 0.11) * 0.045;
                lightBoost = 0.45;
            } else {
                shakeX     = Math.sin(nowMs * 0.09) * 0.085;
                shakeZ     = Math.cos(nowMs * 0.09) * 0.04;
                scaleMul   = 0.92;
                lightBoost = 0.85;
            }
        } else if (info.state === 'death') {
            if (hasDedicatedState) {
                // Dedicated dying & flat corpse art: zero artificial squashing or sideways rolling
                lightMul = info.isCorpse ? 0.88 : 0.96;
            } else {
                const t  = Math.min(1, (Math.min(info.deathStep, 5) + 1) / 4);
                scaleMul = 1.0 - t * 0.76;
                roll     = t * 1.18;
                lightMul = 1.0 - t * 0.42;
            }
        } else if (info.state === 'walk' && !hasDedicatedState) {
            scaleMul = ((letter % 2 === 1) ? 1.025 : 0.99);
        }

        return {objId, scaleMul, lightBoost, lightMul, shakeX, shakeZ, roll};
    }

    _ensureLevelBillboard(prefix, slotKey, imageData, cfg, view) {
        const cacheKey = prefix + ':' + slotKey;
        if (this._levelObjects.has(cacheKey)) {
            return this._levelObjects.get(cacheKey);
        }

        // Derive authentic standing height from vanilla sprite if available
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

        // Preserve relative pixel height across all animation frames of the same monster
        // so kneeling/dying frames drop naturally and flat corpses stay low on the floor.
        const relHeight = imageData.height / Math.max(1, cfg.refPixelHeight);
        const height    = baseHeight * cfg.scale * relHeight;
        const aspect    = imageData.width / Math.max(1, imageData.height);
        const halfWidth = (height * aspect) / 2;

        const texId = loader.textures().spawnFromData(null, imageData);
        const tex   = loader.textures().get(texId);
        if (tex) {
            tex._isCustomHd = true;
        }

        const objId = loader.objects().spawnBillboardFromData(null, {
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
