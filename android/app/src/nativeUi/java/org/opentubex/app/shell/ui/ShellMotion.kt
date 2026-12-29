package org.opentubex.app.shell.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.tween
import org.opentubex.app.design.OtxMotion

/** The motion tokens that the shell uses, with what its sheets and the organizer have of their own. */
object ShellMotion {
    val sheetEasing = OtxMotion.sheetEasing
    val organizerEasing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)

    fun <T> fastSpatial(): FiniteAnimationSpec<T> = OtxMotion.fastSpatial()
    fun <T> defaultSpatial(): FiniteAnimationSpec<T> = OtxMotion.defaultSpatial()
    fun <T> slowSpatial(): FiniteAnimationSpec<T> = OtxMotion.slowSpatial()
    fun <T> fastEffects(): FiniteAnimationSpec<T> = OtxMotion.fastEffects()
    fun <T> defaultEffects(): FiniteAnimationSpec<T> = OtxMotion.defaultEffects()
    fun <T> slowEffects(): FiniteAnimationSpec<T> = OtxMotion.slowEffects()
    fun <T> sheetEnter(): FiniteAnimationSpec<T> = OtxMotion.sheetEnter()
    fun <T> sheetExit(): FiniteAnimationSpec<T> = OtxMotion.sheetExit()
    fun <T> settle(milliseconds: Int): FiniteAnimationSpec<T> = tween(milliseconds, easing = sheetEasing)
}
