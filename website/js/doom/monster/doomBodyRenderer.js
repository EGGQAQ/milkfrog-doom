/**
 * Draws the bodies from their views, the same on every device: which of the
 * eight rotation views shows from the viewed player, how bright the instance
 * is lit, where the glide puts it on screen and how a crouch squashes it. The
 * viewed player's own body is never drawn.
 */
class DoomBodyRenderer {
    /**
     * @param {Set<DoomBodyView>} views       - the level's bodies
     * @param {DoomSectorLight}   sectorLight - sector lights and their live effects
     * @param {int|null}          crushedView - the gib pool object, null when the game has none
     * @param {int|null}          emptyView   - the object of the viewed player's own body, null without player bodies
     */
    constructor(views, sectorLight, crushedView, emptyView) {
        this._views       = views;
        this._sectorLight = sectorLight;
        this._crushedView = crushedView;
        this._emptyView   = emptyView;
        this._shown       = new WeakMap();   // view → what its instance was last given
    }

    /**
     * @param {User} viewer - the body the level is seen from
     */
    draw(viewer) {
        for (const view of this._views) {
            let shown = this._shown.get(view);
            if (shown === undefined) {
                shown = {objId: null, light: null, litSi: null, litBright: false, offset: false, custom: false};
                this._shown.set(view, shown);
            }
            const custom = ((typeof CustomEnemyManager !== 'undefined' && !view.isCrushed() && (view.getPlayerId() === null))
                ? CustomEnemyManager.getInstance().resolveView(view)
                : null);

            if (custom !== null) {
                this._drawCustom(view, shown, custom);
                continue;
            }
            if (shown.custom) {
                shown.custom = false;
                shown.light  = null;
                view.getInstance().setRenderRoll(0);
            }
            this._drawObject(view, shown, viewer);
            this._drawLight(view, shown);
            this._drawOffset(view, shown);
            view.getInstance().setRenderScale(view.getRenderScale());
        }
    }

    _drawCustom(view, shown, custom) {
        const inst = view.getInstance();
        shown.custom = true;
        if (custom.objId !== shown.objId) {
            inst.setObject(custom.objId);
            shown.objId = custom.objId;
        }
        // Ambient sector lighting + distance fog + procedural hit-flash / death darken
        const baseLight = (view.isBright() ? 1 : this._sectorLight.lightOf(view.getSector()));
        const finalLight = Math.min(1.8, Math.max(0.08, baseLight * custom.lightMul + custom.lightBoost));
        if (finalLight !== shown.light) {
            shown.light = finalLight;
            inst.setRenderLight(finalLight);
        }
        // Combine glide offset with procedural hit-recoil shake
        const offset = view.getRenderOffset();
        const ox = ((offset !== null) ? offset[0] : 0) + custom.shakeX;
        const oy = ((offset !== null) ? offset[1] : 0);
        const oz = ((offset !== null) ? offset[2] : 0) + custom.shakeZ;
        if ((offset !== null) || (custom.shakeX !== 0) || (custom.shakeZ !== 0)) {
            inst.setRenderOffset(ox, oy, oz);
            shown.offset = true;
        } else if (shown.offset) {
            inst.clearRenderOffset();
            shown.offset = false;
        }
        inst.setRenderScale(view.getRenderScale() * custom.scaleMul);
        inst.setRenderRoll(custom.roll);
    }

    // A frame with no prebuilt view keeps the object already shown.
    _drawObject(view, shown, viewer) {
        const objId = this._objectOf(view, viewer);
        if ((objId === null) || (objId === shown.objId)) {
            return;
        }
        view.getInstance().setObject(objId);
        shown.objId = objId;
    }

    // A ground corpse keeps its gib pool whatever its state machine says (it
    // keeps running to its terminal frame for the nightmare respawn).
    _objectOf(view, viewer) {
        if ((view.getPlayerId() !== null) && (view.getPlayerId() === viewer.getPlayerId())) {
            return this._emptyView;
        }
        if (view.isCrushed()) {
            return this._crushedView;
        }
        if ((view.getFrames() === null) || (view.getFrameKey() === null)) {
            return null;
        }
        const views = view.getFrames()[view.getFrameKey()];
        if (views === undefined) {
            return null;
        }

        return ((views.length === 1) ? views[0] : views[this._rotationOctant(view, viewer)]);
    }

    // Octant of the view angle: world runs on worldX = doomX / worldZ = +doomY,
    // so atan2(dz, dx) IS the Doom angle. (angleToViewer − facing + 22.5°) / 45
    // is the thing→viewer form of the vanilla viewer→thing +202.5° formula.
    _rotationOctant(view, viewer) {
        const pos           = view.getInstance().getTransform().position;
        const angleToViewer = Math.atan2(viewer.z - pos[2], viewer.x - pos[0]) * 180 / Math.PI;

        return Math.floor(WadGeometry.normalizeAngle(angleToViewer - view.getFacing() + 22.5) / 45);
    }

    /**
     * Light of the sector the body CURRENTLY stands in, times that sector's
     * live effect: a monster leaving a dark room brightens, one entering a
     * strobing room pulses with it. A bright state (zscript Bright — the lost
     * soul burns in the dark) stays fullbright. The views are baked
     * fullbright, the instance carries the sector lighting.
     *
     * Only recomputed on an event that can change the answer: the body changed
     * sector, its state switched fullbright, or its sector runs a light effect.
     */
    _drawLight(view, shown) {
        const si     = view.getSector();
        const bright = view.isBright();
        if ((shown.light !== null) && (shown.litSi === si) && (shown.litBright === bright) && !this._sectorLight.hasLightEffect(si)) {
            return;
        }
        shown.litSi     = si;
        shown.litBright = bright;
        const wanted = ((bright) ? 1 : this._sectorLight.lightOf(si));
        if (wanted !== shown.light) {
            shown.light = wanted;
            view.getInstance().setRenderLight(wanted);
        }
    }

    _drawOffset(view, shown) {
        const offset = view.getRenderOffset();
        if (offset !== null) {
            view.getInstance().setRenderOffset(offset[0], offset[1], offset[2]);
            shown.offset = true;
            return;
        }
        if (shown.offset) {
            view.getInstance().clearRenderOffset();
            shown.offset = false;
        }
    }
}
