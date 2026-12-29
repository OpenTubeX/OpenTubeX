package org.opentubex.app.player.controls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput

/**
 * Controls on the video. While they fade out, touches go to the video below them, as a tap there wants them back, and
 * should not seek or press a button that is nearly gone.
 */
@Composable
internal fun FadingControls(isShown: Boolean, modifier: Modifier, enter: EnterTransition, exit: ExitTransition, content: @Composable () -> Unit) =
    AnimatedVisibility(isShown, modifier, enter = enter, exit = exit) {
        Box {
            content()
            if (transition.targetState == EnterExitState.PostExit) Box(
                Modifier.matchParentSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
            )
        }
    }
