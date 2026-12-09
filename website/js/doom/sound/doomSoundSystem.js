/**
 * Game-side orchestrator of the audio. Owns the engine-side pieces (the
 * SoundEngine born once for the page, the sample registry, the effect player,
 * the music player over its OPL synthesizer adapter), fills them from the
 * selected WAD (profile sound table → DMX lumps, GENMIDI bank → WOPL, song
 * lumps on demand), and is the single entry point the menu and game code call
 * to play a sound or change the music.
 *
 * Global `doomSound` (same shape as doomSettings/doomSaveStore): sounds are
 * WAD-lifetime data — any sound can play in any level — so the system lives
 * outside the global `loader` (reset on every level) and survives the levels;
 * only leaving a WAD (back to the WAD list) empties its libraries. The
 * AudioContext itself is a page-lifetime resource and is never recreated.
 */
class DoomSoundSystem {
    // Interface tones are synthesized, not WAD lumps, so the menus click the
    // same in every game; the partials match a measured CC0 click (sound_click.mp3).
    static UI_TONE_PARTIALS = [
        {ratio: 1,     gain: 1},
        {ratio: 1.39,  gain: 1.15, decayMul: 0.8},
        {ratio: 3.58,  gain: 1.15, decayMul: 0.7},
        {ratio: 10.6,  gain: 3.4,  decayMul: 0.55},
        {ratio: 11.05, gain: 2.4,  decayMul: 0.5}
    ];

    static UI_TONES = {
        tick:    {frequency: 620, durationMs: 45, decayMs: 2.8, gain: 0.85, attackMs: 0.5, harmonics: DoomSoundSystem.UI_TONE_PARTIALS},
        confirm: {frequency: 740, durationMs: 60, decayMs: 4,   gain: 1,    attackMs: 0.5, harmonics: DoomSoundSystem.UI_TONE_PARTIALS},
        back:    {frequency: 470, durationMs: 50, decayMs: 3.2, gain: 0.85, attackMs: 0.5, harmonics: DoomSoundSystem.UI_TONE_PARTIALS},
        invalid: {frequency: 220, durationMs: 90, decayMs: 10,  gain: 0.9,  attackMs: 0.5, harmonics: DoomSoundSystem.UI_TONE_PARTIALS}
    };

    // Vendored OPL synthesizer files (AudioWorklet processor + wasm core).
    static LIBADLMIDI_PROCESSOR_URL = '/lib/libadlmidi/libadlmidi.dosbox.slim.processor.js';
    static LIBADLMIDI_WASM_URL      = '/lib/libadlmidi/libadlmidi.dosbox.slim.core.wasm';
    static CUSTOM_BGM_URL           = './custom-assets/audio/custom-bgm.mp3';
    static CUSTOM_SFX_DIR           = './custom-assets/audio/sfx/';
    static CUSTOM_SFX_FILES         = {
        who_full:    'nailong_who_full.mp3',
        who_short:   'nailong_who_short.mp3',
        andi:        'nailong_andi.mp3',
        laugh_1:     'nailong_laugh_1.mp3',
        laugh_2:     'nailong_laugh_2.mp3',
        laugh_pain:  'nailong_laugh_pain.mp3',
        laugh_death: 'nailong_laugh_death.mp3'
    };

    // Logical monster sound event -> custom Nailong SFX pool & spatial limit
    // (preserves weapon fire sounds while replacing monster voices when custom enemies are enabled)
    static CUSTOM_MONSTER_SFX_MAP = {
        'grunt/sight':    {pool: ['who_short', 'who_full', 'laugh_1', 'andi'], limit: 2, pitch: 1.00},
        'shotguy/sight':  {pool: ['who_short', 'who_full', 'laugh_2', 'andi'], limit: 2, pitch: 0.96},
        'chainguy/sight': {pool: ['who_short', 'laugh_2'],                     limit: 2, pitch: 0.93},
        'imp/sight':      {pool: ['who_short', 'laugh_1', 'laugh_2'],          limit: 2, pitch: 1.12},
        'demon/sight':    {pool: ['laugh_2', 'andi', 'who_short'],             limit: 2, pitch: 0.90},
        'baron/sight':    {pool: ['who_full'],                                 limit: 1, pitch: 0.84},

        'grunt/active':   {pool: ['laugh_1', 'laugh_2', 'who_short'],          limit: 2, pitch: 1.00},
        'shotguy/active': {pool: ['laugh_2', 'laugh_1', 'andi'],               limit: 2, pitch: 0.96},
        'imp/active':     {pool: ['laugh_1', 'laugh_2'],                       limit: 2, pitch: 1.12},
        'demon/active':   {pool: ['laugh_2', 'laugh_1'],                       limit: 2, pitch: 0.90},
        'baron/active':   {pool: ['laugh_1', 'who_short'],                     limit: 1, pitch: 0.84},

        'grunt/pain':     {pool: ['laugh_pain', 'andi'],                       limit: 3, pitch: 1.02},
        'shotguy/pain':   {pool: ['laugh_pain', 'andi'],                       limit: 3, pitch: 0.96},
        'imp/pain':       {pool: ['laugh_pain'],                               limit: 3, pitch: 1.14},
        'demon/pain':     {pool: ['laugh_pain', 'andi'],                       limit: 3, pitch: 0.88},
        'baron/pain':     {pool: ['laugh_pain', 'andi'],                       limit: 2, pitch: 0.82},

        'grunt/death':    {pool: ['laugh_death', 'andi'],                      limit: 3, pitch: 1.00},
        'shotguy/death':  {pool: ['laugh_death', 'andi'],                      limit: 3, pitch: 0.95},
        'chainguy/death': {pool: ['laugh_death'],                              limit: 3, pitch: 0.92},
        'imp/death':      {pool: ['laugh_death', 'laugh_pain'],                limit: 3, pitch: 1.10},
        'demon/death':    {pool: ['laugh_death'],                              limit: 3, pitch: 0.88},
        'baron/death':    {pool: ['laugh_death'],                              limit: 2, pitch: 0.80}
    };

    // Logical menu event → tone: navigation and value adjust share the
    // discreet tick, validations the brighter one, back/close the lower one.
    static UI_SOUND_TONES = {
        'menu/cursor':   'tick',
        'menu/change':   'tick',
        'menu/choose':   'confirm',
        'menu/activate': 'confirm',
        'menu/prompt':   'confirm',
        'menu/backup':   'back',
        'menu/dismiss':  'back',
        'menu/clear':    'back',
        'menu/invalid':  'invalid'
    };

    constructor() {
        this._engine             = null;
        this._samples            = null;
        this._effectPlayer       = null;
        this._catalog            = null;
        this._wadId              = null;
        this._listener           = new DoomSoundListener();
        this._pitchRange         = 0;
        this._positionalChannels = [];
        this._uiToneIds          = {};
        this._tracks             = null;
        this._music              = null;
        this._desiredMusic       = null;
        this._profile            = null;
        this._wadFile            = null;
        this._sequences          = null;
        this._customBgmBuffer    = null;
        this._customBgmPromise   = null;
        this._customBgmSource    = null;
        this._customBgmFailed    = false;
        this._customBgmWanted    = false;
        this._customMonsterSfx   = new Map();
        this._customSfxLoading   = false;
    }

    // Idempotent — called on every menu boot (the navigator is recreated):
    // the engine and its context are born once, the volumes re-read every time
    // (the settings are loaded just before in the boot chain).
    boot() {
        if (this._engine === null) {
            this._engine       = new SoundEngine().installUnlockListeners();
            this._samples      = new SoundSampleLoader(this._engine);
            this._effectPlayer = new SoundEffectPlayer(this._engine);
            this._tracks       = new SoundTrackLoader();
            this._music        = new SoundMusicPlayer(this._engine).setSynth(new SoundMusicSynthAdlMidi(
                appBootstrap.buildUrl(DoomSoundSystem.LIBADLMIDI_PROCESSOR_URL),
                appBootstrap.buildUrl(DoomSoundSystem.LIBADLMIDI_WASM_URL)
            ));
            this._engine.onRunning(() => {
                this._syncCustomBgm();
                this._preloadCustomMonsterSfx();
            });
            this._registerUiTones();
            this._preloadCustomMonsterSfx();
        }

        return this.applyVolumes();
    }

    unlockAudio() {
        if (this._engine !== null) {
            this._engine.unlock();
        }
        return this;
    }

    // The interface tones come from no WAD, so a reset (which empties the
    // sample registry) has to put them back.
    _registerUiTones() {
        this._uiToneIds = {};
        for (const [code, params] of Object.entries(DoomSoundSystem.UI_TONES)) {
            this._uiToneIds[code] = this._samples.loadFromData('ui/' + code, SoundSynth.tone(params));
        }

        return this;
    }

    // Pushes the two volume settings onto the engine buses — called at boot
    // and after every change from the settings UI (the applyToInputs pattern).
    applyVolumes() {
        if (this._engine === null) {
            return this;
        }
        this._engine.setMusicVolume(doomSettings.getSoundVolumeMusic());
        this._engine.setEffectsVolume(doomSettings.getSoundVolumeEffects());
        this._music.setVolumeGate(doomSettings.getSoundVolumeMusic());
        this._applyDesiredMusic();

        return this;
    }

    /**
     * Fire-and-forget load used by the menu — no modal: the menu sounds become
     * audible as soon as the decoding lands.
     *
     * @param {Promise<WadFile>} wadFile - the WAD the menu reads anyway (title picture, episodes)
     * @param {int}              wadId
     */
    loadInBackground(wadFile, wadId) {
        if ((this._engine === null) || (this._wadId === wadId)) {
            return this;
        }
        wadFile
            .then((file) => this.loadForWad(file, wadId))
            .catch((error) => {
                console.warn('DoomSoundSystem - unable to load the sounds of [' + wadId + ']: ' + error.message);
            });

        return this;
    }

    /**
     * Decodes every sound lump the profile table names — a missing or
     * malformed lump degrades to silence. Reloading the same WAD is a no-op.
     *
     * @param {WadFile} wadFile parsed WAD
     * @param {int}     wadId
     */
    loadForWad(wadFile, wadId) {
        if ((this._engine === null) || (this._wadId === wadId)) {
            return this;
        }
        // Switching WADs empties everything, but a music request made while
        // the load was still in flight (the menu asks before the decode lands)
        // must survive it — it plays at the end of this very call.
        const desiredMusic = this._desiredMusic;
        this.reset();
        this._desiredMusic = desiredMusic;
        this._wadId        = wadId;
        const profile = new GameProfileList().getForWad(wadFile);
        this._catalog = new DoomSoundCatalog(profile.soundDefs());
        for (const lumpName of this._catalog.lumpNames()) {
            const pcm = WadSoundDecoder.decode(wadFile.getLump(lumpName));
            if (pcm !== null) {
                this._samples.loadFromData(lumpName, pcm);
            }
        }
        this._pitchRange = profile.soundPitchRange();
        this._listener.setRolloff(DoomSoundSystem._buildRolloff(profile, wadFile));
        this._wadFile = wadFile;
        this._profile = profile;
        const wopl    = WadGenmidi.toWopl(wadFile.getLump('GENMIDI'));
        this._music.setBank(((wopl !== null) ? wopl.buffer : null));
        // Sound sequences: the WAD's own SNDSEQ lump wins (Hexen), else the
        // profile's transcription (Heretic ambients), else an empty catalog.
        const sndseq    = wadFile.getLump('SNDSEQ');
        this._sequences = new DoomSoundSequences(((sndseq !== null)
            ? WadFile.lumpText(sndseq)
            : profile.soundSequencesText()));
        this._applyDesiredMusic();

        return this;
    }

    /**
     * @returns {DoomSoundSequences|null} the loaded WAD's sequence catalog
     */
    getSequences() {
        return this._sequences;
    }

    // A Raven profile looks its volumes up in the WAD's own SNDCURVE lump (the
    // lump size IS the max distance); without the lump, the profile's declared
    // max keeps a plain Doom-style curve rather than full silence.
    static _buildRolloff(profile, wadFile) {
        const rolloff = {...profile.soundRolloff(), curve: null};
        if (rolloff.type === 'sndcurve') {
            const lump = wadFile.getLump('SNDCURVE');
            if (lump !== null) {
                rolloff.curve = new Uint8Array(lump.buffer, lump.byteOffset, lump.byteLength);
                rolloff.max   = lump.byteLength;
            }
        }

        return rolloff;
    }

    // Leaving a WAD (back to the WAD list) drops everything it fed: samples,
    // catalog, playing channels. The engine and its context survive.
    reset() {
        if (this._engine === null) {
            return this;
        }
        this._effectPlayer.stopAll().setPaused(false);
        this._samples.reset();
        this._registerUiTones();
        this._music.stop().setBank(null);
        this._stopCustomBgm();
        this._tracks.reset();
        this._desiredMusic       = null;
        this._wadFile            = null;
        this._profile            = null;
        this._sequences          = null;
        this._catalog            = null;
        this._wadId              = null;
        this._positionalChannels = [];

        return this;
    }

    /**
     * The level's player becomes the listener — rebound by DoomPresentation on
     * every level (the game is recreated, this system survives). Also lifts
     * the pause freeze a leftover exit modal may have armed.
     *
     * @param {User} user
     */
    bindLevel(user) {
        this._listener.setUser(user);
        if (this._effectPlayer !== null) {
            this._effectPlayer.setPaused(false);
        }

        return this;
    }

    // Level teardown: every game channel stops (ui feedback survives — the
    // menus keep talking), the listener lets its player go.
    unbindLevel() {
        this._listener.clearUser();
        this._positionalChannels = [];
        if (this._effectPlayer !== null) {
            this._effectPlayer.stopAll(false).setPaused(false);
        }

        return this;
    }

    /**
     * Freeze/unfreeze of the game channels (pause menu, end-of-level modals):
     * playing sounds hold their position, non-ui starts are refused, the
     * interface feedback stays audible.
     *
     * @param {boolean} paused
     */
    setPaused(paused) {
        if (this._effectPlayer !== null) {
            this._effectPlayer.setPaused(paused);
        }

        return this;
    }

    /**
     * World sound at a position: gain and pan from the listener, refreshed
     * every frame while it plays (update below) — the listener moves even when
     * the emitter does not.
     *
     * @param {string} name logical name
     * @param {number[]|null} origin world [x, y, z]; null = full volume, centred
     * @param {{attenuation?: number, loop?: boolean, replaceKey?: string}} options
     * @returns {object|null} the channel handle, null when refused or unknown
     */
    playAt(name, origin, options = {}) {
        // One single resolution: a $random group must hand the SAME pick to
        // the sample lookup and to the start rules (key, limit, pitch).
        const entry = this._resolveSample(name);
        if (entry === null) {
            return null;
        }
        const {resolved, sample} = entry;
        const gainBoost   = (resolved.gainBoost ?? 1.0);
        const attenuation = (options.attenuation ?? WadConstants.SOUND_ATTN.norm) * (resolved.attenuationMul ?? 1.0);
        const params      = this._listener.gainAndPanFor(origin, attenuation);
        const handle      = this._effectPlayer.play(sample, {
            gain:       params.gain * gainBoost,
            pan:        params.pan,
            pitch:      (resolved.customPitch ?? DoomSoundListener.pitchFor(resolved.pitch ?? this._pitchRange)),
            loop:       (options.loop === true),
            key:        resolved.lump,
            origin:     origin,
            limit:      resolved.limit,
            limitRange: (resolved.limitRange * WadConstants.SCALE),
            singular:   resolved.singular,
            replaceKey: (options.replaceKey ?? null)
        });
        if ((handle !== null) && (origin !== null) && (attenuation !== 0)) {
            this._positionalChannels.push({
                handle:      handle,
                origin:      origin,
                attenuation: attenuation,
                gainBoost:   gainBoost
            });
        }

        return handle;
    }

    /**
     * A sound a player makes: centred on the device of the player who makes
     * it, from that player's body for everyone else, on that player's own
     * channel (a new sound on it replaces the previous one).
     *
     * @param {string}      name    logical name
     * @param {DoomUser}    user    the player making it
     * @param {string|null} channel CHANNEL_* of the player, null = replaces nothing
     * @returns {object|null} the channel handle, null when refused or unknown
     */
    playFromPlayer(name, user, channel) {
        const origin = ((this._listener.isUser(user)) ? null : DoomSoundSystem.playerEarPoint(user));

        return this.playAt(name, origin, {replaceKey: DoomSoundSystem.playerChannelKey(user.getPlayerId(), channel)});
    }

    /**
     * @param {DoomUser} user
     * @returns {number[]} where a player's own sounds come from: its ears
     */
    static playerEarPoint(user) {
        return [user.x, user.getCameraY(), user.z];
    }

    /**
     * The replacement key of a player's channel: a new sound on it replaces the previous one.
     *
     * @param {int|null}    playerId
     * @param {string|null} channel  CHANNEL_*, null = replaces nothing
     * @returns {string|null}
     */
    static playerChannelKey(playerId, channel) {
        return ((channel !== null) ? ('player:' + (playerId ?? '') + ':' + channel) : null);
    }

    // A sound for one player's ears only, centred (a secret found): nobody
    // else hears it.
    playToPlayer(name, user) {
        return ((this._listener.isUser(user)) ? this.playAt(name, null) : null);
    }

    // Per-frame refresh of the playing world channels against the moving
    // listener (S_UpdateSounds) — called by the game loop; the origin arrays
    // are live references, a moving emitter updates them in place.
    update() {
        for (let i = this._positionalChannels.length - 1; i >= 0; i--) {
            const entry = this._positionalChannels[i];
            if (!entry.handle.isPlaying()) {
                this._positionalChannels.splice(i, 1);
                continue;
            }
            const params = this._listener.gainAndPanFor(entry.origin, entry.attenuation);
            entry.handle.setGain(params.gain * (entry.gainBoost ?? 1.0));
            entry.handle.setPan(params.pan);
        }

        return this;
    }

    /**
     * Interface sound: a synthesized tone, never a WAD lump — the menus tick
     * the same whatever the game, even before a WAD is selected. Position-less,
     * at the UZDoom menu volume, on a channel exempt from the game pause.
     * Unknown names stay silent.
     *
     * @param {string} name logical name ('menu/choose')
     */
    playUi(name) {
        if (this._engine === null) {
            return this;
        }
        const tone = (DoomSoundSystem.UI_SOUND_TONES[name] ?? null);
        if (tone !== null) {
            this._effectPlayer.play(this._samples.get(this._uiToneIds[tone]), {gain: WadConstants.MENU_SOUND_VOLUME, ui: true});
        }

        return this;
    }

    // --- Music (OPL synthesis of the WAD's own songs) ---

    playMenuMusic() {
        return this._requestMusic({kind: 'menu'});
    }

    playIntermissionMusic() {
        return this._requestMusic({kind: 'intermission'});
    }

    playFinaleMusic() {
        return this._requestMusic({kind: 'finale'});
    }

    /**
     * @param {string[]} lumps candidate song lumps of the level (WadMapInfo)
     */
    playLevelMusic(lumps) {
        return this._requestMusic({kind: 'level', lumps: lumps});
    }

    stopMusic() {
        this._desiredMusic = null;
        this._stopCustomBgm();
        if (this._music !== null) {
            this._music.stop();
        }

        return this;
    }

    // The desired music survives an unloaded WAD: asked for while the sounds
    // still decode, it starts when loadForWad lands.
    _requestMusic(desired) {
        this._desiredMusic = desired;
        return this._applyDesiredMusic();
    }

    _applyDesiredMusic() {
        if ((this._music === null) || (this._desiredMusic === null)) {
            this._stopCustomBgm();
            return this;
        }
        if (this._shouldUseCustomBgm()) {
            this._music.stop();
            this._customBgmWanted = true;
            this._syncCustomBgm();
            return this;
        }
        this._stopCustomBgm();
        if (this._wadFile === null) {
            return this;
        }
        const desired = this._desiredMusic;
        const byKind  = {
            menu:         () => this._profile.menuMusicLumps(),
            intermission: () => this._profile.intermissionMusicLumps(),
            finale:       () => this._profile.finaleMusicLumps(),
            level:        () => desired.lumps
        };
        const lumps = byKind[desired.kind]();
        const track = this._resolveTrack(lumps ?? []);
        if (track === null) {
            this._music.stop();
        } else {
            // The title tune plays ONCE (d_main.cpp S_ChangeMusic looping
            // false); every other screen loops its song like the original.
            this._music.play(track, (desired.kind !== 'menu'));
        }

        return this;
    }

    _shouldUseCustomBgm() {
        return (!this._customBgmFailed && (typeof doomSettings !== 'undefined') && doomSettings.getSoundCustomBgm());
    }

    _syncCustomBgm() {
        if (this._engine === null) {
            return;
        }
        const audible = ((typeof doomSettings === 'undefined') || (doomSettings.getSoundVolumeMusic() > 0));
        if (!this._customBgmWanted || !this._shouldUseCustomBgm() || !audible) {
            this._stopCustomBgmNode();
            return;
        }
        if (this._customBgmSource !== null) {
            return;
        }
        this._loadCustomBgm().then((buffer) => {
            if ((buffer === null) || !this._customBgmWanted || !this._shouldUseCustomBgm()) {
                return;
            }
            if ((this._customBgmSource !== null) || !this._engine.isRunning()) {
                return;
            }
            if ((typeof doomSettings !== 'undefined') && (doomSettings.getSoundVolumeMusic() <= 0)) {
                return;
            }
            const source = this._engine.getContext().createBufferSource();
            source.buffer = buffer;
            source.loop   = true;
            source.connect(this._engine.getMusicBus());
            source.onended = () => {
                if (this._customBgmSource === source) {
                    this._customBgmSource = null;
                }
            };
            source.start(0);
            this._customBgmSource = source;
        });
    }

    _loadCustomBgm() {
        if (this._customBgmBuffer !== null) {
            return Promise.resolve(this._customBgmBuffer);
        }
        if (this._customBgmPromise === null) {
            const url = DoomSoundSystem.CUSTOM_BGM_URL + '?swBypass=1&v=2';
            this._customBgmPromise = fetch(url)
                .then((response) => {
                    if (!response.ok) {
                        throw new Error('HTTP ' + response.status);
                    }
                    return response.arrayBuffer();
                })
                .then((bytes) => this._engine.getContext().decodeAudioData(bytes))
                .then((buffer) => {
                    this._customBgmBuffer = buffer;
                    return buffer;
                })
                .catch((error) => {
                    console.warn('DoomSoundSystem - unable to load custom BGM [' + DoomSoundSystem.CUSTOM_BGM_URL + ']: ' + error.message);
                    this._customBgmFailed  = true;
                    this._customBgmPromise = null;
                    this._applyDesiredMusic();
                    return null;
                });
        }
        return this._customBgmPromise;
    }

    _stopCustomBgm() {
        this._customBgmWanted = false;
        this._stopCustomBgmNode();
    }

    _stopCustomBgmNode() {
        if (this._customBgmSource === null) {
            return;
        }
        const source = this._customBgmSource;
        this._customBgmSource = null;
        try {
            source.stop();
        } catch {
        }
        try {
            source.disconnect();
        } catch {
        }
    }

    // First candidate lump with a recognized music magic wins; its bytes are
    // registered once and replayed from the registry afterwards.
    _resolveTrack(lumpNames) {
        for (const name of lumpNames) {
            const known = this._tracks.idByCode(name);
            if (known !== null) {
                return this._tracks.get(known);
            }
            const lump   = this._wadFile.getLump(name);
            const format = WadSoundDecoder.musicFormat(lump);
            if (format === null) {
                continue;
            }
            const bytes = lump.buffer.slice(lump.byteOffset, lump.byteOffset + lump.byteLength);

            return this._tracks.get(this._tracks.loadFromData(name, {format: format, bytes: bytes}));
        }

        return null;
    }

    _preloadCustomMonsterSfx() {
        if (this._customSfxLoading || (this._engine === null) || (typeof fetch !== 'function')) {
            return;
        }
        const ctx = this._engine.getContext();
        if (!ctx) {
            return;
        }
        this._customSfxLoading = true;
        const entries = Object.entries(DoomSoundSystem.CUSTOM_SFX_FILES);
        entries.forEach(([key, file], index) => {
            const url = DoomSoundSystem.CUSTOM_SFX_DIR + file + '?swBypass=1&v=1';
            fetch(url)
                .then((res) => (res.ok ? res.arrayBuffer() : null))
                .then((bytes) => ((bytes !== null) ? ctx.decodeAudioData(bytes) : null))
                .then((audioBuf) => {
                    if (!audioBuf || (audioBuf.length === 0)) {
                        return;
                    }
                    const sample = new SoundSample(-(index + 100), url, () => {});
                    sample.setContext(ctx).setPcm(audioBuf.sampleRate, audioBuf.getChannelData(0)).finalizeInit();
                    this._customMonsterSfx.set(key, sample);
                })
                .catch((error) => {
                    console.warn('DoomSoundSystem - unable to load custom monster SFX [' + file + ']: ' + error.message);
                });
        });
    }

    _resolveCustomMonsterSample(name) {
        if ((typeof doomSettings === 'undefined') || !doomSettings.getDisplayCustomEnemies()) {
            return null;
        }
        const spec = (DoomSoundSystem.CUSTOM_MONSTER_SFX_MAP[name] ?? null);
        if (spec === null) {
            return null;
        }
        const ready = spec.pool.filter((key) => this._customMonsterSfx.has(key));
        if (ready.length === 0) {
            return null;
        }
        const pickedKey = ready[Math.floor(Math.random() * ready.length)];
        const sample    = this._customMonsterSfx.get(pickedKey);
        const jitter    = 0.96 + (Math.random() * 0.08);
        const isLaugh   = pickedKey.startsWith('laugh_');
        return {
            resolved: {
                lump:           'CUSTOM_NAILONG_' + pickedKey,
                pitch:          null,
                customPitch:    spec.pitch * jitter,
                gainBoost:      (isLaugh ? 2.15 : 1.45),
                attenuationMul: (isLaugh ? 0.62 : 0.72),
                limit:          spec.limit,
                limitRange:     256,
                singular:       false
            },
            sample: sample
        };
    }

    _resolveSample(name) {
        const custom = this._resolveCustomMonsterSample(name);
        if (custom !== null) {
            return custom;
        }
        if (this._catalog === null) {
            return null;
        }
        const resolved = this._catalog.resolve(name);
        if (resolved === null) {
            return null;
        }
        const id = this._samples.idByCode(resolved.lump);
        if (id === null) {
            return null;
        }

        return {resolved: resolved, sample: this._samples.get(id)};
    }
}

// Channels of a player's sounds: a new voice cuts the previous voice, a new
// weapon sound the previous weapon sound (vanilla CHAN_VOICE / CHAN_WEAPON).
DoomSoundSystem.CHANNEL_VOICE  = 'voice';
DoomSoundSystem.CHANNEL_WEAPON = 'weapon';

const doomSound = new DoomSoundSystem();
