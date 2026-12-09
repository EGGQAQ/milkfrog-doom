/**
 * Web-DOOM HD Real-Time Texture Enhancement Pipeline:
 *   1. Real-time 2x Edge-Aware Pixel Upscaling (xBR/EPX-inspired diagonal edge
 *      detection + restrained unsharp-mask edge sharpening) — eliminates jagged
 *      aliasing while keeping crisp architectural lines (NOT blurry linear blur).
 *   2. WebGL Anisotropic Filtering (EXT_texture_filter_anisotropic) + Mipmaps
 *      for power-of-two wall/floor textures (capped to 4x on mobile for battery
 *      & thermal safety, up to 16x on desktop).
 *   3. Optional local HD texture override hook (`custom-assets/textures/textures.json`),
 *      falling back seamlessly to WAD originals when absent.
 *   4. Dual classic / HD texture cache so toggling "经典画质 / 高清增强" swaps
 *      instantly in <1ms without reloading the level.
 */
class HdTexturePipeline {
    static get OVERRIDE_MANIFEST_URL() {
        return './custom-assets/textures/textures.json';
    }

    constructor() {
        this._overrides      = new Map();   // UPPERCASE tex name -> ImageData
        this._manifestLoaded = false;
        this._manifestPromise = null;
        this._upscaleCache   = new WeakMap(); // Texture -> {width, height, data: Uint8Array}
    }

    static getInstance() {
        if (!HdTexturePipeline._instance) {
            HdTexturePipeline._instance = new HdTexturePipeline();
        }
        return HdTexturePipeline._instance;
    }

    /**
     * Preloads optional HD texture overrides declared in custom-assets/textures/textures.json.
     * Missing manifest or individual PNGs silently fall back to original WAD textures.
     */
    loadOverrides() {
        if (this._manifestLoaded) {
            return Promise.resolve();
        }
        if (this._manifestPromise !== null) {
            return this._manifestPromise;
        }
        if (typeof fetch !== 'function' || typeof Image === 'undefined') {
            this._manifestLoaded = true;
            return Promise.resolve();
        }
        this._manifestPromise = fetch(HdTexturePipeline.OVERRIDE_MANIFEST_URL + '?swBypass=1')
            .then((res) => (res.ok ? res.json() : null))
            .then(async (manifest) => {
                if (!manifest || typeof manifest.textures !== 'object') {
                    return;
                }
                const entries = Object.entries(manifest.textures);
                await Promise.all(entries.map(async ([name, file]) => {
                    if (typeof file !== 'string' || !file) {
                        return;
                    }
                    const imgData = await HdTexturePipeline.loadPngImageData('./custom-assets/textures/' + file, 512);
                    if (imgData !== null) {
                        this._overrides.set(name.toUpperCase(), imgData);
                    }
                }));
            })
            .catch(() => {
                // Silent fallback to original WAD textures
            })
            .finally(() => {
                this._manifestLoaded = true;
            });

        return this._manifestPromise;
    }

    getOverride(name) {
        if (!name) {
            return null;
        }
        return (this._overrides.get(name.toUpperCase()) ?? null);
    }

    /**
     * Produces a premultiplied-alpha RGBA buffer ready for WebGL upload.
     * In HD mode: applies real-time 2x edge-aware upscaling + micro sharpening
     * (unless the texture is already high-res or flagged as custom HD).
     *
     * @param {Texture} texture
     * @param {boolean} hdMode
     * @returns {{width: number, height: number, data: Uint8Array}}
     */
    prepareForWebGL(texture, hdMode) {
        if (!hdMode || texture._isCustomHd || (texture.width > 256) || (texture.height > 256)) {
            return {
                width:  texture.width,
                height: texture.height,
                data:   HdTexturePipeline.premultiply(texture.data)
            };
        }

        const cached = this._upscaleCache.get(texture);
        if (cached !== undefined) {
            return cached;
        }

        const upscaled = HdTexturePipeline.upscale2xEdgeSharpen(texture.data, texture.width, texture.height);
        const result   = {
            width:  upscaled.width,
            height: upscaled.height,
            data:   HdTexturePipeline.premultiply(upscaled.data)
        };
        this._upscaleCache.set(texture, result);

        return result;
    }

    /**
     * Real-time 2x Edge-Aware Upscaler + Restrained Unsharp Mask:
     *   - Uses perceptual color similarity across 4-cardinal neighbors (A=top, B=right,
     *     C=left, D=bottom) to smooth diagonal edges cleanly like Scale2x/xBRZ while
     *     preserving sharp architectural lines and hard sprite silhouettes.
     *   - Follows with a light 3x3 edge-preserving sharpen pass so textures look crisp
     *     instead of muddy bilinear blur.
     */
    static upscale2xEdgeSharpen(pixels, w, h) {
        const src = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        const dw  = w * 2;
        const dh  = h * 2;
        const mid = new Uint8Array(dw * dh * 4);

        const idx = (x, y) => {
            const cx = (x < 0) ? 0 : ((x >= w) ? (w - 1) : x);
            const cy = (y < 0) ? 0 : ((y >= h) ? (h - 1) : y);
            return ((cy * w + cx) << 2);
        };

        // Fast weighted RGB + Alpha perceptual distance (squared)
        const similar = (i1, i2) => {
            const da = src[i1 + 3] - src[i2 + 3];
            if (da * da > 4096) {
                return false;
            }
            const dr = src[i1]     - src[i2];
            const dg = src[i1 + 1] - src[i2 + 1];
            const db = src[i1 + 2] - src[i2 + 2];
            return ((dr * dr * 2 + dg * dg * 4 + db * db) < 4200);
        };

        const blend2 = (out, o, i1, i2, w1, w2) => {
            const a1 = src[i1 + 3];
            const a2 = src[i2 + 3];
            if (a1 < 128 && a2 < 128) {
                out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
                return;
            }
            if (a1 < 128) {
                out[o]     = src[i2];
                out[o + 1] = src[i2 + 1];
                out[o + 2] = src[i2 + 2];
                out[o + 3] = a2;
                return;
            }
            if (a2 < 128) {
                out[o]     = src[i1];
                out[o + 1] = src[i1 + 1];
                out[o + 2] = src[i1 + 2];
                out[o + 3] = a1;
                return;
            }
            out[o]     = (src[i1]     * w1 + src[i2]     * w2) >> 8;
            out[o + 1] = (src[i1 + 1] * w1 + src[i2 + 1] * w2) >> 8;
            out[o + 2] = (src[i1 + 2] * w1 + src[i2 + 2] * w2) >> 8;
            out[o + 3] = (a1 * w1 + a2 * w2) >> 8;
        };

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const iP = idx(x, y);
                const iA = idx(x, y - 1);
                const iB = idx(x + 1, y);
                const iC = idx(x - 1, y);
                const iD = idx(x, y + 1);

                const eqAD = similar(iA, iD);
                const eqCB = similar(iC, iB);

                const o00 = ((y * 2) * dw + (x * 2)) << 2;
                const o10 = o00 + 4;
                const o01 = (((y * 2) + 1) * dw + (x * 2)) << 2;
                const o11 = o01 + 4;

                if (!eqAD && !eqCB) {
                    // Top-left subpixel
                    if (similar(iC, iA)) {
                        blend2(mid, o00, iA, iP, 192, 64);
                    } else {
                        blend2(mid, o00, iP, iP, 256, 0);
                    }
                    // Top-right subpixel
                    if (similar(iA, iB)) {
                        blend2(mid, o10, iB, iP, 192, 64);
                    } else {
                        blend2(mid, o10, iP, iP, 256, 0);
                    }
                    // Bottom-left subpixel
                    if (similar(iD, iC)) {
                        blend2(mid, o01, iC, iP, 192, 64);
                    } else {
                        blend2(mid, o01, iP, iP, 256, 0);
                    }
                    // Bottom-right subpixel
                    if (similar(iB, iD)) {
                        blend2(mid, o11, iD, iP, 192, 64);
                    } else {
                        blend2(mid, o11, iP, iP, 256, 0);
                    }
                } else {
                    for (const o of [o00, o10, o01, o11]) {
                        mid[o]     = src[iP];
                        mid[o + 1] = src[iP + 1];
                        mid[o + 2] = src[iP + 2];
                        mid[o + 3] = src[iP + 3];
                    }
                }
            }
        }

        // Restrained edge-sharpening pass (unsharp mask strength ~0.26 on opaque pixels)
        const out = new Uint8Array(mid.length);
        out.set(mid);
        const rowStride = dw << 2;
        for (let y = 1; y < dh - 1; y++) {
            const row = y * rowStride;
            for (let x = 1; x < dw - 1; x++) {
                const o = row + (x << 2);
                const a = mid[o + 3];
                if (a < 250) {
                    continue;
                }
                const l = o - 4;
                const r = o + 4;
                const u = o - rowStride;
                const d = o + rowStride;
                // Do not sharpen across alpha cutouts
                if (mid[l + 3] < 250 || mid[r + 3] < 250 || mid[u + 3] < 250 || mid[d + 3] < 250) {
                    continue;
                }
                for (let c = 0; c < 3; c++) {
                    const center = mid[o + c];
                    const avg    = (mid[l + c] + mid[r + c] + mid[u + c] + mid[d + c]) >> 2;
                    const diff   = center - avg;
                    // Clamp overshoot so edges stay crisp without halo noise
                    const boost  = Math.max(-28, Math.min(28, Math.round(diff * 0.34)));
                    const val    = center + boost;
                    out[o + c]   = (val < 0) ? 0 : ((val > 255) ? 255 : val);
                }
            }
        }

        return {width: dw, height: dh, data: out};
    }

    static premultiply(pixels) {
        const src  = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        const data = new Uint8Array(src.length);
        for (let i = 0; i < src.length; i += 4) {
            const a = src[i + 3];
            if (a === 255) {
                data[i]     = src[i];
                data[i + 1] = src[i + 1];
                data[i + 2] = src[i + 2];
            } else if (a > 0) {
                data[i]     = Math.round(src[i]     * a / 255);
                data[i + 1] = Math.round(src[i + 1] * a / 255);
                data[i + 2] = Math.round(src[i + 2] * a / 255);
            }
            data[i + 3] = a;
        }
        return data;
    }

    static isPowerOfTwo(v) {
        return ((v > 0) && ((v & (v - 1)) === 0));
    }

    /**
     * Resolves WebGL anisotropic filtering extension and safe max anisotropy
     * (4x cap on touch/mobile devices, up to 16x on desktop).
     */
    static getAnisoInfo(gl) {
        const ext = gl.getExtension('EXT_texture_filter_anisotropic')
            || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic')
            || gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
        if (!ext) {
            return null;
        }
        const hwMax    = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1;
        const isMobile = (typeof window !== 'undefined' && window.matchMedia
            && (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0));
        const cap      = isMobile ? 4 : 16;
        return {
            ext:   ext,
            level: Math.max(1, Math.min(hwMax, cap))
        };
    }

    /**
     * Loads a PNG URL into an ImageData, capping height to maxHeight (e.g. 512px)
     * to prevent mobile GPU VRAM exhaustion.
     */
    static loadPngImageData(url, maxHeight = 512) {
        return new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                let w = img.naturalWidth || img.width;
                let h = img.naturalHeight || img.height;
                if (w <= 0 || h <= 0) {
                    resolve(null);
                    return;
                }
                if (h > maxHeight) {
                    const ratio = maxHeight / h;
                    w = Math.max(1, Math.round(w * ratio));
                    h = maxHeight;
                }
                const canvas  = document.createElement('canvas');
                canvas.width  = w;
                canvas.height = h;
                const ctx     = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, w, h);
                resolve(ctx.getImageData(0, 0, w, h));
            };
            img.onerror = () => resolve(null);
            img.src = (url.includes('swBypass=') ? url : (url + (url.includes('?') ? '&' : '?') + 'swBypass=1'));
        });
    }
}

HdTexturePipeline._instance = null;
