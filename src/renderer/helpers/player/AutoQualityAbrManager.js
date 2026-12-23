import shaka from 'shaka-player'

import { chooseAutoVariantsWithDisabled } from './videoCodecPreference'

/**
 * Shaka's ABR, limited to the codecs that Shaka would otherwise keep in the
 * manifest, so automatic quality prefers the same codecs while the resolution
 * menu lists every codec.
 */
export class AutoQualityAbrManager extends shaka.abr.SimpleAbrManager {
  /**
   * @param {string[]} preferredCodecs
   * @param {string[]} fallbackCodecs
   * @param {string[]} preferredDecodingAttributes
   * @param {(videoIds: Set<number>) => void} onVariantsChosen receives the video streams that
   *   automatic quality chooses from, also after a chosen quality limited Shaka to its codec
   * @param {(variants: shaka.extern.Variant[]) => shaka.extern.Variant | null} [chooseStartVariant]
   *   picks the variant that playback starts with, `null` leaves it to Shaka
   * @param {(variants: shaka.extern.Variant[]) => void} [onDisabledVariantsRetried]
   *   receives the disabled variants that are offered again
   */
  constructor(
    preferredCodecs, fallbackCodecs, preferredDecodingAttributes, onVariantsChosen, chooseStartVariant = () => null,
    onDisabledVariantsRetried = () => {}
  ) {
    super()

    /** @private */
    this.chooseStartVariant_ = chooseStartVariant
    /** @private */
    this.onDisabledVariantsRetried_ = onDisabledVariantsRetried
    /**
     * The variants automatic quality chooses from
     * @private
     * @type {shaka.extern.Variant[]}
     */
    this.autoVariants_ = []

    /** @private */
    this.preferredCodecs_ = preferredCodecs
    /** @private */
    this.fallbackCodecs_ = fallbackCodecs
    /** @private */
    this.preferredDecodingAttributes_ = preferredDecodingAttributes
    /** @private */
    this.onVariantsChosen_ = onVariantsChosen
    /**
     * Every variant of the current manifest, including the ones Shaka
     * disables for a while, which it leaves out of `setVariants`
     * @private
     * @type {Set<shaka.extern.Variant>}
     */
    this.knownVariants_ = new Set()
    /**
     * The variants Shaka last passed to `setVariants`, and the disabled ones
     * offered again since
     * @private
     * @type {{ variants: shaka.extern.Variant[], isLowLatency: boolean } | null}
     */
    this.playableVariants_ = null
    /**
     * @private
     * @type {shaka.extern.Restrictions | null}
     */
    this.restrictions_ = null
  }

  /** @override */
  stop() {
    this.knownVariants_.clear()
    this.playableVariants_ = null
    return super.stop()
  }

  /**
   * Shaka passes new restrictions after it updated the variants, so the
   * variants are chosen again for them.
   * @override
   * @param {shaka.extern.AbrConfiguration} config
   */
  configure(config) {
    this.restrictions_ = config.restrictions
    super.configure(config)
    if (this.playableVariants_) {
      const { variants, isLowLatency } = this.playableVariants_
      // Leave out the variants Shaka disabled since
      this.setVariants(variants.filter(variant => !(variant.disabledUntilTime > 0)), isLowLatency)
    }
  }

  /**
   * @override
   * @param {shaka.extern.Variant[]} variants
   * @param {boolean} isLowLatency
   */
  setVariants(variants, isLowLatency) {
    for (const variant of variants) this.knownVariants_.add(variant)
    const restrictions = this.restrictions_
    const autoVariants = chooseAutoVariantsWithDisabled(
      variants, this.knownVariants_, this.preferredCodecs_, this.fallbackCodecs_, this.preferredDecodingAttributes_,
      variant => !restrictions ||
        shaka.util.StreamUtils.meetsRestrictions(variant, restrictions, { width: Infinity, height: Infinity })
    )
    // Shaka leaves disabled variants out of its tracks, which would hide the
    // active quality while one plays, so the variants offered again are enabled
    const retriedVariants = autoVariants.filter(variant => variant.disabledUntilTime > 0)
    for (const variant of retriedVariants) variant.disabledUntilTime = 0
    // Once enabled, a configuration change would no longer find them in the
    // variants Shaka passed
    this.playableVariants_ = { variants: [...variants, ...retriedVariants], isLowLatency }
    if (retriedVariants.length > 0) this.onDisabledVariantsRetried_(retriedVariants)
    const knownVariants = [...this.knownVariants_]
    const knownAutoVariants = chooseAutoVariantsWithDisabled(
      knownVariants, knownVariants, this.preferredCodecs_, this.fallbackCodecs_, this.preferredDecodingAttributes_
    )
    this.onVariantsChosen_(new Set([...autoVariants, ...knownAutoVariants].map(variant => variant.video?.id)))
    this.autoVariants_ = autoVariants
    return super.setVariants(autoVariants, isLowLatency)
  }

  /**
   * Shaka asks for an initial selection only when playback starts. A chosen
   * quality starts with its own variant there, instead of Shaka's estimate
   * being replaced once the first segments of another one were requested.
   * @override
   * @param {boolean} [initialSelection]
   */
  chooseVariant(initialSelection = false) {
    if (initialSelection) {
      const variant = this.chooseStartVariant_(this.autoVariants_)
      if (variant) return variant
    }
    return super.chooseVariant(initialSelection)
  }
}

/**
 * Without `changeType`, Shaka only lets ABR switch between variants in the
 * codec of the first one, so it has to keep choosing the codecs itself. Mirrors
 * Shaka's default device check, which isn't exported.
 * @returns {boolean}
 */
export function supportsSmoothCodecSwitching() {
  const sourceBuffer = window.ManagedSourceBuffer ?? window.SourceBuffer
  return typeof sourceBuffer?.prototype?.changeType === 'function'
}
